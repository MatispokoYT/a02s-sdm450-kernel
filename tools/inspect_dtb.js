#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const FDT_MAGIC = 0xd00dfeed;
const DT_TABLE_MAGIC = 0xd7b7ab1e;
const TOKENS = { BEGIN_NODE: 1, END_NODE: 2, PROP: 3, NOP: 4, END: 9 };

function align4(n) {
  return (n + 3) & ~3;
}

function findBlobs(buffer) {
  const blobs = [];

  // Android dtbo.img containers have a small big-endian table followed by
  // individually aligned FDT entries. FDT offsets in this table are absolute.
  if (buffer.length >= 32 && buffer.readUInt32BE(0) === DT_TABLE_MAGIC) {
    const totalSize = buffer.readUInt32BE(4);
    const headerSize = buffer.readUInt32BE(8);
    const entrySize = buffer.readUInt32BE(12);
    const entryCount = buffer.readUInt32BE(16);
    const entriesOffset = buffer.readUInt32BE(20);
    const version = buffer.readUInt32BE(28);
    if (totalSize > buffer.length || headerSize < 32 || entrySize < 32 || entriesOffset + entrySize * entryCount > totalSize) {
      throw new Error('Invalid Android DT table header');
    }
    for (let index = 0; index < entryCount; index++) {
      const entry = entriesOffset + index * entrySize;
      const dtSize = buffer.readUInt32BE(entry);
      const dtOffset = buffer.readUInt32BE(entry + 4);
      if (dtSize < 40 || dtOffset + dtSize > totalSize || buffer.readUInt32BE(dtOffset) !== FDT_MAGIC) continue;
      blobs.push({
        offset: dtOffset,
        totalSize: dtSize,
        structOffset: buffer.readUInt32BE(dtOffset + 8),
        stringsOffset: buffer.readUInt32BE(dtOffset + 12),
        stringsSize: buffer.readUInt32BE(dtOffset + 32),
        structSize: buffer.readUInt32BE(dtOffset + 36),
        version: buffer.readUInt32BE(dtOffset + 20),
        tableIndex: index,
        tableId: buffer.readUInt32BE(entry + 8),
        tableRevision: buffer.readUInt32BE(entry + 12)
      });
    }
    return blobs;
  }

  for (let offset = 0; offset + 40 <= buffer.length; offset++) {
    if (buffer.readUInt32BE(offset) !== FDT_MAGIC) continue;

    const totalSize = buffer.readUInt32BE(offset + 4);
    const structOffset = buffer.readUInt32BE(offset + 8);
    const stringsOffset = buffer.readUInt32BE(offset + 12);
    const version = buffer.readUInt32BE(offset + 20);
    const stringsSize = buffer.readUInt32BE(offset + 32);
    const structSize = buffer.readUInt32BE(offset + 36);

    if (totalSize < 40 || offset + totalSize > buffer.length || version < 16 || version > 17) continue;
    if (structOffset + structSize > totalSize || stringsOffset + stringsSize > totalSize) continue;

    blobs.push({ offset, totalSize, structOffset, stringsOffset, stringsSize, structSize, version });
    offset += totalSize - 1;
  }
  return blobs;
}

function cString(buffer, offset, end = buffer.length) {
  if (offset < 0 || offset >= end) throw new Error(`String offset ${offset} is out of bounds`);
  let stop = offset;
  while (stop < end && buffer[stop] !== 0) stop++;
  if (stop === end) throw new Error(`Unterminated string at offset ${offset}`);
  return buffer.toString('utf8', offset, stop);
}

function decodeValue(name, value) {
  if (value.length === 0) return true;

  if (value[value.length - 1] === 0) {
    const strings = value.toString('utf8').split('\0').filter(Boolean);
    if (strings.length && strings.every(s => /^[\x20-\x7e]*$/.test(s))) {
      return strings.length === 1 ? strings[0] : strings;
    }
  }

  if (value.length % 4 === 0) {
    const cells = [];
    for (let i = 0; i < value.length; i += 4) cells.push(`0x${value.readUInt32BE(i).toString(16)}`);
    return cells.length === 1 ? cells[0] : cells;
  }

  return `0x${value.toString('hex')}`;
}

function parseBlob(image, blob) {
  const start = blob.offset;
  const structStart = start + blob.structOffset;
  const structEnd = structStart + blob.structSize;
  const stringsStart = start + blob.stringsOffset;
  const stringsEnd = stringsStart + blob.stringsSize;
  const nodes = [];
  const stack = [];
  let cursor = structStart;
  let ended = false;

  while (cursor + 4 <= structEnd) {
    const token = image.readUInt32BE(cursor);
    cursor += 4;

    if (token === TOKENS.BEGIN_NODE) {
      const name = cString(image, cursor, structEnd);
      cursor = structStart + align4(cursor - structStart + Buffer.byteLength(name, 'utf8') + 1);
      const parent = stack.length ? stack[stack.length - 1] : null;
      const node = { name, path: parent ? `${parent.path === '/' ? '' : parent.path}/${name}` : '/', properties: {}, children: [] };
      if (parent) parent.children.push(node);
      nodes.push(node);
      stack.push(node);
    } else if (token === TOKENS.END_NODE) {
      if (!stack.length) throw new Error('Unbalanced END_NODE token');
      stack.pop();
    } else if (token === TOKENS.PROP) {
      if (!stack.length || cursor + 8 > structEnd) throw new Error('Malformed PROP token');
      const length = image.readUInt32BE(cursor);
      const nameOffset = image.readUInt32BE(cursor + 4);
      cursor += 8;
      if (cursor + length > structEnd || nameOffset >= blob.stringsSize) throw new Error('Property is out of bounds');
      const name = cString(image, stringsStart + nameOffset, stringsEnd);
      const value = image.subarray(cursor, cursor + length);
      stack[stack.length - 1].properties[name] = decodeValue(name, value);
      cursor = structStart + align4(cursor - structStart + length);
    } else if (token === TOKENS.NOP) {
      continue;
    } else if (token === TOKENS.END) {
      ended = true;
      break;
    } else {
      throw new Error(`Unknown FDT token ${token} at 0x${(cursor - 4).toString(16)}`);
    }
  }

  if (!ended || stack.length) throw new Error('Incomplete FDT structure');
  return nodes;
}

function dtsString(value) {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r')}"`;
}

function renderProperty(name, value, indent) {
  const prefix = `${'\t'.repeat(indent)}${name}`;
  if (value === true) return `${prefix};`;
  if (Array.isArray(value)) {
    if (value.every(item => typeof item === 'string' && !/^0x[0-9a-f]+$/i.test(item))) {
      return `${prefix} = ${value.map(dtsString).join(', ')};`;
    }
    return `${prefix} = <${value.join(' ')}>;`;
  }
  if (typeof value === 'string' && !/^0x[0-9a-f]+$/i.test(value)) return `${prefix} = ${dtsString(value)};`;
  if (typeof value === 'string') {
    const hex = value.slice(2);
    if (hex.length % 8 !== 0 && hex.length % 2 === 0) return `${prefix} = [${hex.match(/.{2}/g).join(' ')}];`;
  }
  return `${prefix} = <${value}>;`;
}

function renderNode(node, indent = 0) {
  const pad = '\t'.repeat(indent);
  const lines = [`${pad}${node.name ? `${node.name} {` : '/ {'}`];
  for (const [name, value] of Object.entries(node.properties)) lines.push(renderProperty(name, value, indent + 1));
  for (const child of node.children) lines.push(renderNode(child, indent + 1));
  lines.push(`${pad}};`);
  return lines.join('\n');
}

function main() {
  const args = process.argv.slice(2);
  let extractDir = null;
  let dtsDir = null;
  let details = false;
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--extract-dir') {
      if (!args[i + 1]) throw new Error('--extract-dir requires a directory');
      extractDir = args[++i];
    } else if (args[i] === '--dts-dir') {
      if (!args[i + 1]) throw new Error('--dts-dir requires a directory');
      dtsDir = args[++i];
    } else if (args[i] === '--details') {
      details = true;
    } else if (args[i] === '--help' || args[i] === '-h') {
      console.log('Usage: node tools/inspect_dtb.js [--details] [--extract-dir DIR] [--dts-dir DIR] IMAGE');
      return;
    } else {
      positional.push(args[i]);
    }
  }
  if (positional.length !== 1) throw new Error('Provide exactly one DTB image path (use --help for usage)');

  const imagePath = path.resolve(positional[0]);
  const image = fs.readFileSync(imagePath);
  const blobs = findBlobs(image);
  if (!blobs.length) throw new Error(`No valid Flattened Device Tree blobs found in ${imagePath}`);

  console.log(`Image: ${imagePath}`);
  console.log(`Image size: ${image.length} bytes; valid DTBs: ${blobs.length}`);
  if (extractDir) fs.mkdirSync(extractDir, { recursive: true });
  if (dtsDir) fs.mkdirSync(dtsDir, { recursive: true });

  blobs.forEach((blob, index) => {
    const nodes = parseBlob(image, blob);
    const root = nodes[0];
    const summary = {
      index,
      ...(blob.tableIndex === undefined ? {} : { tableIndex: blob.tableIndex, tableId: blob.tableId, tableRevision: blob.tableRevision }),
      offset: blob.offset,
      size: blob.totalSize,
      version: blob.version,
      model: root.properties.model || null,
      compatible: root.properties.compatible || null,
      nodes: nodes.length,
      memory: nodes.filter(n => /^\/memory(@|$)/.test(n.path)).map(n => ({ path: n.path, ...n.properties })),
      chosen: nodes.find(n => n.path === '/chosen')?.properties || null,
      boardNodes: nodes.filter(n => (/touch|panel|display|sdhc|usb-notifier|ssusb|qusb|spmi@|pmi632@|pm8953@|gpio-keys|fingerprint|battery|camera-sensor|mdss_dsi|mdss_mdp|wcnss-wlan|^\/memory|^\/chosen/i.test(n.path) || n.path.includes('/__overlay__')) && (n.properties.compatible || n.properties.status || n.properties['qcom,board-id'])).slice(0, 48)
        .map(n => ({ path: n.path, compatible: n.properties.compatible || null, status: n.properties.status || 'okay' }))
    };
    if (!details) delete summary.boardNodes;
    console.log(`\nDTB ${index}: ${JSON.stringify(summary, null, details ? 2 : 0)}`);
    if (extractDir) {
      const entryIndex = blob.tableIndex === undefined ? index : blob.tableIndex;
      const out = path.join(extractDir, `a02q-${entryIndex}.dtb`);
      fs.writeFileSync(out, image.subarray(blob.offset, blob.offset + blob.totalSize));
      console.log(`Extracted: ${out}`);
    }
    if (dtsDir) {
      const entryIndex = blob.tableIndex === undefined ? index : blob.tableIndex;
      const out = path.join(dtsDir, `dtb-${entryIndex}.dts`);
      fs.writeFileSync(out, `/dts-v1/;\n\n${renderNode(root)}\n`);
      console.log(`DTS source: ${out}`);
    }
  });
}

try {
  main();
} catch (error) {
  console.error(`inspect_dtb: ${error.message}`);
  process.exitCode = 1;
}

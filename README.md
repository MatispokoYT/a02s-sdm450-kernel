# Samsung Galaxy A02s (a02q) — MSM8953 / SDM450 Kernel Port

This repository is the starting point for a Linux 4.19 kernel port for the
Samsung Galaxy A02s family (codename `a02q`, Qualcomm Snapdragon 450 / MSM8953).
The target device for this work is **SM-A025G**. Device trees and vendor
metadata can vary between A02s models and regions, so verify the exact model
before using any device-specific output.

## Project status

**Work in progress — no bootable A02s kernel is available yet.** This source
tree has Qualcomm MSM8953 and SDM450 support, and a GitHub Actions workflow is
provided to build a generic baseline. It does not yet contain verified A02Q
board DTS/DTBO data. Do not treat the baseline CI artifact as a phone image.

The checked-in Android device-tree prebuilts were inspected: the DTB bundle
contains an SDM450 + PMI632 tree, but its ten DTBO entries identify as generic
Samsung SDM450 QRD variants rather than `a02q`. Those QRD overlays are not
assumed to describe this phone. See [`PORTING_CI.md`](PORTING_CI.md) for the
baseline build; the findings and remaining work are summarized below.

## Projects and source trees used

| Project | Role | Revision used in the porting workspace |
| --- | --- | --- |
| [imren0x/msm-4.19](https://github.com/imren0x/msm-4.19) | Target Linux 4.19 Qualcomm kernel base; this repository | Branch `mi8953/latest`, `e0c533e33` |
| [ifoodplayer/android_kernel_samsung_sdm450](https://github.com/ifoodplayer/android_kernel_samsung_sdm450) | Samsung 4.9 reference kernel and A02Q configuration/driver reference | Branch `lineage-20`, `cae495d1c` |
| [ifoodplayer/android_device_samsung_a02q](https://github.com/ifoodplayer/android_device_samsung_a02q) | Android device metadata, boot arguments, partition information, and DTB/DTBO prebuilts | `c18e250` |

The Android device tree identifies the `a02q` family and provides an
`a02q_open_defconfig` for its 4.9 kernel. Its product metadata names an
SM-A025F variant; this port targets SM-A025G, so model-specific differences
still need confirmation.

Supporting tools and actions used by this project:

- [`tools/inspect_dtb.js`](tools/inspect_dtb.js) — Node.js utility used
  to inspect concatenated DTBs and Android DTBO tables and generate readable
  DTS-style reference dumps.
- GitHub Actions: [`actions/checkout`](https://github.com/actions/checkout)
  and [`actions/upload-artifact`](https://github.com/actions/upload-artifact)
  are used by the baseline workflow.

## Baseline build with GitHub Actions

The workflow runs automatically on pushes to `main` and can also be run
manually from
[`MSM8953 / SDM450 kernel baseline`](.github/workflows/msm8953-baseline.yml).
It uses `vendor/msm8953-perf_defconfig`, Clang 12, and builds `Image.gz` plus
the generic MSM8953/SDM450 DTBs.

To run it, push this branch to a GitHub repository where you can run Actions,
then choose **Actions → MSM8953 / SDM450 kernel baseline → Run workflow**. The
workflow uploads the image, DTBs, resolved `.config`, build information, and
checksums as an artifact retained for 14 days. See [`PORTING_CI.md`](PORTING_CI.md)
for details.

## Next porting work

1. Obtain a verified SM-A025G/A02Q stock DTB or the matching source DTS.
2. Confirm the board-specific PMIC, display, touchscreen, storage, USB, GPIO,
   and reserved-memory setup against the 4.19 bindings.
3. Add the verified board DTS/DTBO and a device-specific 4.19 configuration.
4. Build and validate the device-specific outputs before any device testing.

The existing Linux kernel documentation remains available in [`README`](README)
and `Documentation/`.

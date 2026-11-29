# GitHub Actions baseline build

The workflow at `.github/workflows/msm8953-baseline.yml` builds the existing
`vendor/msm8953-perf_defconfig` with Clang 12, then builds `Image.gz` and the
Qualcomm MSM8953/SDM450 device trees. It is intentionally a baseline CI build;
it does not produce a bootable Galaxy A02s image because this source tree still
needs verified A02Q board DTS/DTBO support.

## Run it

1. Push this branch to a GitHub repository where you can run Actions.
2. Open **Actions → MSM8953 / SDM450 kernel baseline → Run workflow**.
3. Download the `msm8953-sdm450-baseline-<revision>` artifact from the run.

The artifact contains `Image.gz`, generic Qualcomm DTBs, the resolved kernel
`.config`, build metadata, and SHA-256 checksums. Artifacts are retained for 14
days. Do not flash this baseline to the phone as an A02s build.

If compilation fails, the workflow also uploads `kernel-build.log` as a
seven-day diagnostic artifact.

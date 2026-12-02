## 1. Commands

- [x] 1.1 `split` with `--types`, `--metadata`, `--timeout`, `--[no-]wait`, `--json`; status updates on stderr.
- [x] 1.2 `--extract` and `--output-dir` with `cropSegment()` from `docutray/split`; `otro` skipped; exit 1 when a conversion fails.
- [x] 1.3 `split status <split-id>`.

## 2. Tests and docs

- [x] 2.1 Command tests (file, URL, no-wait, FAILED, timeout, output-dir, extract, TTY table, status) and help snapshot.
- [x] 2.2 `docs/commands/split.md`, README, guide, CHANGELOG.
- [ ] 2.3 Raise the `docutray` dependency to the SDK release with split once it is published.

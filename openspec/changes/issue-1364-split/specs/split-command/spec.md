## ADDED Requirements

### Requirement: split command
`docutray split <source> --types <codes>` SHALL start a split of a local file or URL with the given candidates through the Node SDK, wait for it unless `--no-wait` is given, write status updates to stderr and the result to stdout (a table in a TTY, JSON otherwise).

#### Scenario: Failed split
- **WHEN** the split ends `FAILED`
- **THEN** the command SHALL print the split error on stderr and exit with code 1

#### Scenario: Extract
- **WHEN** `--extract` is given and the split succeeds
- **THEN** every segment that is not `otro` SHALL be cropped on the client and converted with its document type, and its output SHALL carry `crop` and `conversion`; the command SHALL exit 1 if any conversion does not end `SUCCESS`

#### Scenario: Output directory
- **WHEN** `--output-dir <dir>` is given
- **THEN** the crop of every segment that is not `otro` SHALL be written to `<dir>/segment-<index>-<code>.<ext>`

#### Scenario: Incompatible flags
- **WHEN** `--extract` or `--output-dir` is combined with `--no-wait`
- **THEN** the command SHALL fail before starting a split

### Requirement: split status command
`docutray split status <split-id>` SHALL print the status of a split and, on `SUCCESS`, its segments.

#### Scenario: Pending split in a TTY
- **WHEN** the split is still `PROCESSING`
- **THEN** the command SHALL print its id, status, candidates and timestamps as key-value lines

# Kairos

Kairos records SPY same-day options during regular US equity trading hours. It calculates 13 Greeks and logs 14 experimental signals to investigate whether changes in options exposure precede SPY movement. It also records quiet periods for comparison.

**Research status** — The signals are unvalidated. Hedge scenarios depend on assumed inventory. Kairos has no order placement, brokerage account or position management features.

## Quick start on Windows

Use Node.js 24 (tested on 24.16.0). The recorder uses built-in Node modules. Only the optional [MCP server](docs/mcp.md) requires npm packages.

**1. Run the offline checks** from the project root in PowerShell. These use synthetic data and need no credentials.

```powershell
node --test tests/auth.test.mjs tests/recorder.test.mjs
```

**2. Configure production market data.** You need a Tradier brokerage account with access to real-time US stocks and options. Copy the template once, then edit the local file to set `TRADIER_API_KEY`.

```powershell
if (!(Test-Path .env)) { Copy-Item .env.example .env }
notepad .env
```

You can instead set `TRADIER_API_KEY` in the process environment or put `KAIROS_CREDENTIAL_FILE` in the local .env pointing to an absolute path to another dotenv file containing that key. Process credentials take precedence. Keep keys and recorded data private.

**3. Start recording.** Use [Start.cmd](Start.cmd) or run the command below. Leave the recorder terminal open during capture.

```powershell
node record.mjs
```

Only one Tradier market stream may run on an account. Stop competing recorders first. To use periodic snapshots without opening a stream, run `node record.mjs --rest`. This mode lacks transaction-based evidence. See [Tradier streaming limits](https://docs.tradier.com/docs/streaming-data).

## Daily operation

| Action | How |
|---|---|
| Watch capture | Open [Status.cmd](Status.cmd) for freshness, contract coverage, active hypotheses and recent events. |
| Review results | Open [Results.cmd](Results.cmd) for 30-, 60- and 180-second outcomes across recorded sessions. |
| Schedule automatically | Run `.\schedule.ps1` once from the final project location. It registers **Kairos SPY Research Recorder** for 08:25 **local machine time** on weekdays. This default assumes US Central time. Adjust the trigger in Task Scheduler for other zones. |
| Stop or move | Disable the task and stop the recorder before relocating files. Update the task's script path and working directory and any MCP client paths before re-enabling it. |

The scheduled user must be signed in and the computer online. The recorder checks the Tradier calendar, waits until one minute before the open to prepare, and samples from open to equity close. On closed days and after the close it exits. A named pipe prevents duplicate local recorders.

The core samples quotes about once per second across up to 31 strikes (62 contracts). On stream failure the recorder falls back to REST approximately every two seconds and retries streaming. Check for `WS` or `REST` in Status. Analytics require at least 30 seconds of usable observations. Sparse or stale quotes can keep them unavailable.

The same stream also archives individual SPY option trades across 0–7 calendar days to expiry by default. Discovery starts about two minutes before the open. The combined subscription is capped at 1,800 symbols including SPY. Completed gzip parts live in `%LOCALAPPDATA%\KairosSPY\prints`, separate from SQLite. See [archive format, health and safeguards](docs/prints.md). For core-only streaming, set `$env:KAIROS_PRINTS='0'` in PowerShell before running `node record.mjs`.

## Data and interpretation

The recorder stores snapshots and aggregated trades in `%LOCALAPPDATA%\KairosSPY\kairos.db` using SQLite WAL. The database grows across sessions. There is no automatic deletion. A periodic disk check stops capture below 2 GB free. Stop all readers and the recorder before file-level backups, preserve SQLite sidecars and follow your provider's data license.

- [Research methods](docs/research.md) describes the model, scenario assumptions, signal rules, timing and limits of the outcome report.
- [Read-only MCP integration](docs/mcp.md) explains the eight optional tools, exact-frame replay and freshness checks.
- [Example credentials configuration](.env.example) contains no key. Local files, captures and installed dependencies are excluded from Git. Review files separately before sharing a folder or ZIP.

## Development

| Path | Purpose |
|---|---|
| `record.mjs` | Recorder entry point used by Windows Task Scheduler |
| `src/` | Feed, authentication, pricing, signals, tape, storage and console views |
| `tests/` | Offline configuration, numerical, recording and outcome tests |
| `scripts/check.mjs` | Live diagnostic. Run `node scripts/check.mjs YYYY-MM-DD` with a listed SPY expiration only when no other stream is running. |
| `linda/` | Standalone read-only MCP server (the folder name is historical; it is a generic MCP server), package lock, sample configuration and integration test |
| `docs/` | Research and integration notes |

For all checks, install the optional MCP dependencies and run the combined suite.

```powershell
npm ci --prefix linda --ignore-scripts
node --test
```

Run `node scripts/prints-bench.mjs` for a separate two-minute synthetic comparison with no broker connection.

## License

MIT. See [LICENSE](LICENSE). The license covers this code only, not Tradier market data. Follow your data provider's terms.

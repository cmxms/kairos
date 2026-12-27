# Read-only MCP server

The optional server in `linda/` reads sampled SPY frames from the recorder's SQLite database. It uses stdio and needs no broker credentials. Start it through an MCP client under the Windows user who owns the database. It does not start a second market stream.

## Setup

From the repository root, install and test the server with Node 24 and npm.

```powershell
npm ci --prefix linda --ignore-scripts
node --test linda/test.mjs
```

Copy the **entry** in [mcp.example.json](../linda/mcp.example.json) into the client's server registry. Replace the script path with its absolute path. Use the absolute path to node.exe if the client lacks Node on PATH. To read a different existing database, pass an absolute path in the server's `KAIROS_DB` environment variable. Keep local settings in the client or an ignored `*.local.json` file.

For a smoke test against the default local database, run `node linda/test.mjs --local`. The server can start before the first session. Expect `database_missing` until the recorder creates its database and `no_frames` until the first sample.

## Reading a sample

1. Call `kairos_data_health` with `{}`. Check `available`, `analytics_ready`, `age_ms` and `source`.
2. Call `kairos_market_snapshot` and save its `frame_ms`.
3. Pass that number as `at_ms` to `kairos_option_chain` and use a returned symbol plus the same `at_ms` for `kairos_contract_greeks`. The server labels pinned samples historical, even if they are recent.

| Tool | Returns and inputs |
|---|---|
| kairos_data_health | Latest frame state, coverage and log time. No inputs. |
| kairos_market_snapshot | Spot, quote, ATM IV, displayed size imbalance and estimated flow. |
| kairos_option_chain | Nearest contracts first. Optional right (call or put), min_strike, max_strike and limit (default 12, maximum 100). |
| kairos_contract_greeks | Required symbol from the chain. Returns quote, IV, Greeks, eligibility and delta shocks. |
| kairos_hedge_scenarios | Conditional hedge changes under three inventory assumptions. Spot shock suffix 025 means 25 cents. |
| kairos_active_signals | Current candidates and newly emitted events after cooldown. |
| kairos_signal_history | Newest emissions first. Optional from_ms inclusive, before_ms exclusive and limit (default 20, maximum 100 distinct timestamps). Page with next_before_ms until empty. |
| kairos_exposure_changes | Common-contract changes over roughly 30 seconds and modeled hedge attribution. |

Except for health and history, all tools support optional `at_ms` for an exact frame in Unix milliseconds. Omit it for the latest frame. Results include structured content and equivalent JSON text. Honor tool errors and `available=false`. Current reads reject stale frames over four seconds old, invalid spot, clock skew and closed sessions. Scenario, active signal and exposure tools also require ready analytics. Missing or excluded inputs should remain unknown. REST snapshots lack streaming tape statistics.

Direction codes are +1 for up, −1 for down and 0 for movement size only. Signals are experimental. [Research methods](research.md) covers assumptions, units and scoring.

# SPY option print archive • format 1

The recorder requests a single combined quote and timesale subscription. The stock and core 0DTE options have priority. The archive receives the option timesales from this stream, including core contracts. It excludes SPY stock and all quotes. Only core symbols enter the existing quote cache and Tape. REST fallback has no individual timesales.

## Converter contract

Read only files matching the following pattern under the recording Windows user's local app data directory.

```text
%LOCALAPPDATA%\KairosSPY\prints\YYYY-MM-DD\part-<unix_ms>-<uuid>.jsonl.gz
```

- The directory is the US Eastern session date. The filename timestamp is the worker's part creation time in UTC epoch milliseconds. UUIDs avoid collisions across restarts. Sort events using the required time field rather than relying on filename order.
- Each file is **concatenated gzip members** containing UTF-8 JSON Lines. Consume through end of file. Readers that stop after the first gzip member silently lose records. Python gzip.open and Node gunzipSync handle concatenated members. Each line is a single JSON object followed by LF.
- Write to the same name plus .tmp. Close, sync and rename after 60 seconds from the first batch or before exceeding 8 MiB uncompressed, and on normal shutdown. Ignore .tmp even after a crash. A final file may appear up to roughly a minute after receipt. Use finalized filenames as idempotency keys and rescan the directory after restart.
- Preserve duplicates, cancels, corrections, nulls, missing fields, vendor types and extensions. The original JSON object text is retained with one field appended before the closing brace. The recorder assumes the provider does not send a field called ts_recv. No normalization, identity inference or summing. Frame delimiters and whitespace outside the JSON object are not part of the record.

| Field | Meaning |
|---|---|
| ts_recv | Added integer, local system UTC epoch milliseconds at dispatch, before JSON decoding of that line. Includes transport and event-loop delay. |
| type, symbol | Vendor timesale event and SPY option symbol. |
| date | Provider event time, normally Unix milliseconds encoded as a string. Keep source precision. |
| exch | Exchange code. |
| last, bid, ask | Reported execution price and bid/ask in dollars per share. May be strings. |
| size | Option contracts as reported. Do not multiply by 100 during ingestion. |
| flag, condition | Opaque sale flag and condition when present. Preserve any other condition fields. |
| seq | Vendor sequence as supplied. Global uniqueness is unverified. |
| cancel, correction, session | Provider markers and session, including false values. |

Only ts_recv is generated locally. Vendor fields may be absent. Do not invent a price, timestamp, condition or identity. A short Python reader for one finalized part follows.

```python
import gzip
import json

def events(path):
    if not str(path).endswith(".jsonl.gz"):
        raise ValueError("Expected a finalized archive part")
    with gzip.open(path, "rt", encoding="utf-8") as source:
        for line in source:
            yield json.loads(line)
```

## Coverage and operations

The combined cap is **1,800 symbols including SPY**. Discover listed expirations for the session through seven calendar days later, inclusive. Collect standard SPY contracts with multiplier 100 within 10% of reference spot. Reuse the core chain and fetch the other chains serially. Background requests stop at a shared budget below 35 before the next call. The original core guard at 10 remains in place. The additional catalogs are cached for this run. Recenter at the core's $5 move and rank the union of previously subscribed and newly eligible contracts by distance from spot, then symbol, preserving core membership. A restart rebuilds the set. Non-core expirations added intraday may be missed.

The scheduled warm-up begins discovery two minutes before the open. A late launch may send core plus available same-day contracts while discovery finishes, then the full union. Each subscription message replaces the prior one. No second stream. Missing chains, refused subscriptions, a lost socket or missing core freshness can cause incomplete coverage. No backfill. A quiet contract does not confirm that a subscription succeeded.

The writer runs in a worker with a bounded mailbox of 16 outstanding batches, each up to 512 lines or about 192 Ki UTF-16 code units plus one final record. Reject lines over 65,536 code units. Flush every 100 ms. Overload drops new records and counts them. Writer errors, reserve below 5 GB, rejected broad subscriptions and excessive lag disable the add-on for the rest of this process. If connected, send core-only on the same socket. After socket loss the ordinary core reconnect path takes over. The watchdog measures extra delay over a 100 ms interval. One 250 ms delay or three consecutive 100 ms delays trigger fallback, reserving most of the one-second sampling budget. These provisional limits cannot prevent the first stall or eliminate shared network costs.

Set the process environment variable KAIROS_PRINTS=0 **before** starting record.mjs for core-only capture. The local credentials file is not a general settings loader. For a scheduled run set this variable in the task's execution environment. The existing --rest option bypasses all streaming.

## Health accounting

The existing health table carries operational messages only. Inspect it read-only.

```sql
SELECT t, detail FROM health WHERE detail LIKE 'Prints %' ORDER BY rowid DESC LIMIT 50;
```

Minute and normal session-end summaries are cumulative. received counts accepted-universe option events offered to the queue. written counts records in finalized parts acknowledged by the worker. During capture, the difference includes pending data. At shutdown dropped includes any unconfirmed writes after failure or drain timeout. parts counts finalized parts. contracts_requested_peak excludes SPY. contracts_observed counts distinct option symbols with any observed matching event across the run. Neither proves entitlement or complete delivery. extra_quotes counts discarded quote events. Peak rates are approximate per-second counts. gaps counts reported incidents, not their duration or missing upstream events. Queue saturation is flagged on first loss and the dropped counter continues. A crash can prevent a final summary. Missing parts or a gap must be treated as unknown coverage, never a zero-volume interval.

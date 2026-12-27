# Recording and research methods

SPY regular equity session only, close from Tradier calendar. Up to 31 listed 0DTE strikes with standard calls and puts. Recenter after $5 displacement. Quotes sampled about once per second. WebSocket quote and timesale stream with REST quotes about every two seconds on failure, stream retry after a minute. REST has no tape statistics. Only sampled states and per-symbol trade aggregates are stored, not a full tick replay. Model v1 uses the regular equity close as an approximate pricing endpoint, constant 4% annual financing (KAIROS_RATE override), no dividend and European Black-Scholes. American exercise, the final minutes and quote skew require additional validation. OI is first observed on chain fetch and can be stale. No actual dealer book is observable.

SQLite frames contain UTC milliseconds, day, source, spot, quality state, JSON features and a gzip JSON raw blob with SPY quote, rows, trade aggregates, model version and endpoint. Rows carry option metadata, quotes and side timestamps, IV in decimals and Greeks before multiplier. Price derivatives per $1, volatility derivatives per percentage point, theta per elapsed day, charm/color/veta per elapsed minute, rho per rate point. Shock array holds changes in delta for spot +0.10, -0.10, +0.25, -0.25, +0.50, -0.50, +1, -1, IV +1 and -1 point, then 60 and 300 seconds elapsed separately. Invalid inputs are flagged. A failed IV never becomes zero.

Signals require 30s history, six common positive-OI contracts, near-money puts and calls at each accepted sample, and 80% common gamma weight relative to eligible contracts at both ends. This is not market coverage. Quotes older than 5s and spreads above 15% of midpoint are excluded. Hypothetical short 10% OI book for scale only. Long book negates adjustments. A long-call/short-put scenario is recorded separately. Local decomposition splits observed delta change into gamma, vanna, charm and residual. IV, price and time vary jointly. Exposure changes may be mechanical consequences of spot or noise.

## Predeclared exploratory tests

See [signals.mjs](../src/signals.mjs) for exact thresholds. All candidate states persist each frame. Alerts repeat no faster than 60 seconds per type and direction. No threshold was fit on historical returns.

- quiet_gamma_build tests future movement size after gamma rises over 15% with at most 10 cents net travel in 30s.
- sensitivity_skew, up_convexity and down_convexity test whether the more sensitive side leads. quiet_alignment adds displayed SPY size imbalance. Size imbalance is not signed flow.
- short_book_time and short_book_iv test hypothetical hedge direction under elapsed time and changing IV. gamma_time_shift and gamma_vol_shift test movement size using color and zomma. sensitivity_fade tests reversal after falling gamma during movement.
- quote_stall tests reversal against persistent displayed imbalance. possible_absorption compares signed SPY volume and price response over consecutive intervals. option_divergence tests the option side. delta_gamma_build tests whether growing delta flow and gamma precede movement while SPY remains quiet.
- Trade side is an approximation at the print bid/ask, using prior sampled delta. Unknown conditions, complex legs, repeats and corrections can contaminate these exploratory features. Flagged volume is counted separately. No dealer identification.

## Evaluation

Results.cmd calculates all recorded 30/60/180s outcomes on demand. Primary exploratory horizon 60s. Directional hit means SPY midpoint moved over 2 cents in the hypothesized direction. Flat observations count as misses. Directionless events use absolute move. Max/min are mean excursions from the initial midpoint. First ±25 cents uses sampled prices, with neither possible. Intervals crossing missing SPY or gaps over 3.5s are skipped. Baseline samples ready frames once per minute, including alert periods. Events overlap. These are descriptive results, not independent trials, option returns or proof of an edge.

Before drawing conclusions, compare against matched time of day, price-only and flow-only controls, group by day, separate held-out sessions, check sample selection and test inventory sign reversal. Freeze rule versions before forward comparison. Opening-day checks should inspect stale rates, contract coverage, per-source gaps, timesale fields and excluded reasons.

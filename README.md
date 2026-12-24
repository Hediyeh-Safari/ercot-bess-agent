# ERCOT BESS agent

Ask in plain language what a battery would have earned in ERCOT. The agent picks the right
backtest, runs it on real market prices and explains the result with its limits.

> *"What would a 100 MW, 2-hour battery at HB_WEST have earned in 2026, and how much of that came
> from a few big days?"*

**[Open the page](https://hediyeh-safari.github.io/ercot-bess-agent/)**, pick a battery and click a
question. Nothing to install.

![Demo](docs/demo.gif)

Revenue is calculated by tested tools, not by the language model.

## Two ways to ask

| | Ready questions | AI chat |
|---|---|---|
| How | Click one of 50 questions in 8 topics | Type in your own words |
| Limit | None | 3 per visitor, more with an access code from [Hediyeh](https://github.com/Hediyeh-Safari) |
| Uses AI | No | Yes |

The chat opens once its server is set up: [docs/OPEN_THE_CHAT.md](docs/OPEN_THE_CHAT.md).

## What it can do

| Tool | Answers |
|---|---|
| `data_status` | Which hubs and dates are available? |
| `market_summary` | How high, low and spread out were prices? |
| `compare_strategies` | What would the battery earn, and how close is that to the maximum? |
| `revenue_drivers` | Which months and days made the money? |
| `compare_contract` | Merchant, fixed toll, or floor with revenue share, on terms you give |
| `plan_next_day` | Best schedule on the newest published day-ahead prices |

## Results

100 MW / 200 MWh, 85% round-trip efficiency, $10/MWh wear. Average of five ERCOT hubs, energy
only, in $/kW-month after wear:

| Strategy | 2024 | 2025 | 2026 to 19 Dec |
|---|---|---|---|
| Perfect foresight (upper limit) | 5.14 | 3.89 | 3.33 |
| Day-ahead plan that reacts to real-time spikes | 3.80 | 2.58 | 1.68 |
| Fixed day-ahead plan, settled in real time | 3.57 | 2.53 | 1.67 |
| Sold day-ahead, planned on the last 7 days | 3.62 | 2.40 | 1.53 |

- Revenue after wear fell by more than half from 2024 to 2026.
- The best 5% of days made 49% of the revenue in 2024 and 32% in 2026.
- Reacting to every real-time price move earned **less** than a fixed plan in 2024 and 2025. Only
  gaps above $200/MWh were worth following, and in 2026 even that added almost nothing.

The one tuned setting (the $200 band) was chosen on 2024 and 2025. 2026 was not used to choose it.
All hubs and years are in [`docs/results.csv`](docs/results.csv).

## Run it yourself

```
pip install -e ".[dev]"
bess-agent download
pytest
```

**In Claude Desktop** (no API key): Settings > Developer > Edit Config, add this and restart.

```json
{"mcpServers": {"ercot-bess": {"command": "bess-agent-mcp"}}}
```

If the command is not found, use the full path that `where bess-agent-mcp` prints.

**In a terminal**, with an Anthropic API key in `ANTHROPIC_API_KEY`:

```
pip install -e ".[api]"
bess-agent ask "Compare HB_WEST and HB_HOUSTON for a 4-hour battery in 2026"
```

**Without any AI:** `bess-agent run market_summary '{"hub": "HB_WEST", "start": "2026-01-01", "end": "2026-06-30"}'`

## How it is checked

- The upper limit matches an independent linear program within 0.1% on a week of real prices.
- [`scripts/check_against_ercot.py`](scripts/check_against_ercot.py) compares the prices with two other
  ERCOT reports. On 23 December 2026 all 4,740 compared prices were identical.
- All 50 page answers are tested for every hub, year and battery length.
- Tests change future prices and confirm that earlier decisions stay the same.
- Energy balance, power and storage limits hold for every strategy.
- The chat server is tested against a stand-in for the model: three questions pass, the fourth is
  refused, and a failed answer is not counted.

## Limits

- Energy only. Ancillary service prices are shown on the page, but not combined with energy.
- Hub prices, not the price at a real project's node.
- The battery is always available and does not move the market, so results are optimistic.
- Efficiency and wear cost are assumptions you can change.
- Backtests are not forecasts, and the agent does not place orders.

## Data and method

Settlement point prices from ERCOT public reports 13060 and 13061, downloaded by `bess-agent
download`. The page reads results prepared by
[`scripts/build_site_data.py`](scripts/build_site_data.py). Dispatch is a dynamic program over stored energy in 15-minute steps
([`engine.py`](src/bessagent/engine.py)).

## License

MIT

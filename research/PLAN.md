# Perp replay plan (committed before any result was read)

Markets: BTC, ETH, xyz:SPCX (SpaceX), xyz:ANT (Anthropic) perps on Hyperliquid. Long and short.
Question: which simple rule makes money after costs, and is it better than chance and than holding?

## Data
- BTC and ETH: Binance spot 1 h candles, 2020-01-01 to now.
- Stocks: Hyperliquid 1 h candles (at most 5000 bars). SPCX has about 7 months, ANT about 2 months: too short to choose a rule on. They are a transfer check only, next to every other xyz stock with 4000+ bars.

## Accounting
- The position is set at the close of bar t and earns the return of bar t+1.
- Size: 20% annual volatility target from the last 30 days (at least 5 days), leverage capped at 2.
- Cost on every change of position: 0.065% of notional for crypto (0.045% taker + 0.02% slippage), 0.11% for stocks (assumed higher HIP-3 fee).
- Longs pay 10% a year funding, shorts receive nothing.
- Resize only when the target differs from the held size by more than 20% of the full size, or when the sign changes.

## Rules (7)
| id | rule |
|---|---|
| R1 fast breakout | long on a new 6 h high, short on a new 6 h low, exit on the opposite 3 h extreme |
| R2 day breakout | 24 h entry, 12 h exit |
| R3 week breakout | 120 h entry, 60 h exit |
| R4 month breakout | 480 h entry, 240 h exit |
| R5 blended trend | mean of the signs of the 1, 3, 7, 14 and 28 day returns, updated every 4 h |
| R6 blended trend, long only | R5 with negatives set to 0 |
| R7 dip in uptrend | long when price is 2.5 standard deviations below its 24 h mean and above its 30 day mean; exit at the 24 h mean or after 24 h |

## Judging
- Dev: 2020-2024. Holdout: 2025-01-01 to now, read once, only for the two best dev rules (mean net Sharpe of BTC and ETH) and for holding.
- Chance: 500 circular shifts of the same position series (same turnover, wrong timing). p = share of shifts with an equal or better Sharpe.
- Pass: holdout net Sharpe above 0.5 on the BTC+ETH average, p below 0.05, and a smaller drawdown than holding.

## Second round, written before any result was seen (2026-12-22)

Rules tried before this round: 23 (R1 to R7 and 16 level variants). This round adds 4 funding variants and 3 lock-up windows, so 30.

### F: extreme funding
Reason: when funding is extreme, one side is crowded and pays to stay. A small move forces it out.
- Data: Hyperliquid hourly funding for BTC and ETH from May 2023, hourly candles from data/perp.
- Signal at the close of an hour: the average funding of the last 24 h, ranked against its own previous 90 days. Rank above 95 = short. Rank below 5 = long.
- Entry at the next open. Exit after 24 h or after 72 h. No overlapping trades in one market. Costs 0.065% per side, real funding paid or received.
- Variants: 2 sides x 2 holding times = 4.

### U: lock-up releases
Reason: early holders may sell for the first time, and everybody knows the date.
- Sample: US-listed IPOs that raised at least $1 billion from 2012 to mid 2026, first major lock-up release of each, dates with a source. Chosen by that size rule, not by what the price did. Direct listings and SPACs are out.
- Day 0 is the first trading day on which the shares can be sold. Abnormal return = stock minus QQQ, on daily closes.
- Windows: before (close of day -11 to close of day -2), event (close of day -2 to close of day +1), after (close of day +1 to close of day +11). The main window is the event window, as in Field and Hanka.
- A short trade costs 0.22% plus the funding of the day.

### Pass mark
t above 3 (or above the luck bar for the number of rules tried, if higher), a positive net result in both halves of the period, and for F also in both markets. At least 60 trades for F. U has too few events to pass on its own: it can only give Fable a measured average with its spread.

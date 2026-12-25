# Results, 2026-12-22

Plan: PLAN.md (written before any result). Net of costs, 20% volatility target, BTC and ETH averaged.

| rule | dev 2020-2024 Sharpe | year | max drawdown | p (chance) |
|---|---|---|---|---|
| R1 6 h breakout | -2.04 | -30.7% | 85.0% | 0.738 |
| R2 24 h breakout | -0.31 | -6.5% | 48.2% | 0.312 |
| R3 week breakout | 1.15 | 20.2% | 18.9% | 0.002 |
| R4 month breakout | 0.99 | 17.4% | 22.1% | 0.014 |
| R5 blended trend | 0.79 | 11.2% | 22.5% | 0.004 |
| R6 blended trend, long only | 1.54 | 16.9% | 13.6% | 0.000 |
| R7 dip in uptrend | -0.46 | -2.7% | 15.5% | 0.822 |
| hold | 1.08 | 22.0% | 37.9% | - |

| holdout 2025-01 to 2026-12 (read once) | Sharpe | year | max drawdown | p |
|---|---|---|---|---|
| R6 | -0.54 | -4.8% | 18.7% | 0.164 |
| R3 | 0.16 | 1.3% | 17.6% | 0.264 |
| hold | -0.77 | -16.1% | 40.9% | - |

**No rule passed** (needed Sharpe above 0.5 and p below 0.05). R3 roughly kept its capital while holding lost, with less than half the drawdown. That is protection, not a proven edge.

- Stocks, 85 xyz perps, about 6 months: R3 -2.4% a year, R6 -13.1%, hold -16.0%. SPCX: R3 -5% in total. ANT: about one month of usable bars and 3 trades, says nothing.
- Fast trading lost the most: R1 made about 3,100 trades per market and fees took the account down.
- The holdout is used up. New ideas can only be judged on data from now on (forward paper trading).

## Extreme funding and lock-up releases (December 2026)

Plan: PLAN.md (written before any result). Code: funding.mjs, unlocks.mjs. Net of costs and funding.

| funding rule, BTC and ETH, from 2023 | trades | win | net per trade | t |
|---|---|---|---|---|
| short above the 95th percentile, 24 h | 211 | 44% | -0.53% | -1.91 |
| short above the 95th percentile, 72 h | 111 | 43% | -0.97% | -1.94 |
| long below the 5th percentile, 24 h | 228 | 50% | -0.02% | -0.25 |
| long below the 5th percentile, 72 h | 137 | 50% | +0.08% | 0.09 |

**No funding rule passed.** The losing short is not evidence for a long: that would be a new rule read from the answer sheet.

| 45 lock-up releases, stock minus QQQ | mean | median | down | t | older half | newer half |
|---|---|---|---|---|---|---|
| before, day -11 to -2 | -4.75% | -5.34% | 30 of 45 | -3.42 | -3.62% | -5.82% |
| event, day -2 to +1 (main) | -2.17% | -1.44% | 26 of 45 | -1.56 | +1.31% | -5.49% |
| after, day +1 to +11 | +0.75% | -1.16% | 25 of 45 | 0.53 | -2.43% | +3.80% |

- **The main window failed.** It is not significant and has a different sign in each half.
- The window before the release meets the number in the plan, but it is not trusted as a trading rule. The 35 dates stated by a source average -6.97%, the 10 calculated dates about +3%. Releases after which a stock fell get written about and are easier to find. Some early releases were also announced only days before, or were triggered by a price rise.
- ALLY was skipped because its price history starts before the IPO date. SPCX is one of the 45 cases.
- Use: the head trader sees the averages with these limits as a base rate, not as a signal.

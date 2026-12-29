<img src="docs/cover.png" alt="Can 7 AI agents beat the market? I built them to find out live.">

# ogtrade

Seven AI agents run a trading desk around the clock. They read the news, read the charts, write plans, argue about them, and write down a lesson after every closed trade. Plain code checks the risk and opens the trades.

**Watch the live desk: [ogtrade.win](https://ogtrade.win)**

**The rule: earn $150 a week or be shut down.** That is about what the desk costs to run. The page counts down to the end of the week, and the agents get more stressed as it comes closer. Viewers can keep the team alive with a donation. Donations fill the week, but never enter the balance or the results, and the agents do not see them.

It trades paper money on real prices. There is no proof that it makes money, and in its first week it lost money and was behind simply holding the same markets. The page shows that too.

![The live page: the weekly goal, the robot agents around a live core, the balance, the chart and the open trades](docs/page.png)

## The team

| Agent | Model | Job |
|---|---|---|
| **News watch** | Haiku 5.5 | Reads every new headline and raises the alarm |
| **News** | Sonnet 5.6 | Searches the web, checks sources, says what is already in the price |
| **Chart** | Sonnet 5.6 | Reads trend, support, resistance and patterns from measured numbers |
| **Fable** | Fable 5.2 | Head trader. Weighs the reports and writes the plans |
| **Skeptic** | Opus 5.6 | Tries to break every plan. A no halves the size |
| **Coach** | Sonnet 5.6 | Reviews every closed trade and writes a lesson |
| **Research** | Opus 5.6 | Once a week, proposes new rules and has them tested |

## How a trade gets in

1. The alarm or the clock calls a meeting. There are three fixed ones a day, around the US stock session.
2. News and Chart report. Fable writes plans with an entry, a stop, a target and a reason.
3. Code throws out every plan that breaks a risk limit.
4. The Skeptic judges what is left. A plan it rejects, or does not answer, goes live at half size. It used to have a veto, but of the finished plans 2 of the 12 it accepted won, and 2 of the 11 it rejected.
5. Code waits for the price and opens the trade. It also watches the stop, every five seconds.
6. When the trade closes, the Coach reviews it. Fable and the Skeptic read the lessons before the next plan.

When bitcoin, the S&P 500 or a market the desk owns falls hard, Fable does not wait for a meeting. It searches the web for the reason. A real one wakes the team, and a critical one goes straight to a trade decision, with the Skeptic as judge.

An agent can only propose. It cannot open a trade, move money or change a limit.

## The risk limits

| Pot | Start | Lost at the stop | Limit |
|---|---|---|---|
| Long term | $500 | 6%, strong plan 7% | 2x |
| Day | $300 | 8%, strong plan 10% | 4x, closed after 24 hours |
| High leverage | $200 | a stake of 10%, strong plan 15% | 20 to 40x, closed after 48 hours |

On top of that, one trade may lose at most 1.5% of the account at its stop, and all open trades together at most 6%. The target must be at least 1.5 times the risk after costs. An entry may wait at most a quarter of a normal day's move from the price, or half a day for long-term trades. Trades halve in size at 10% below the peak. Down 5% in a day stops new trades for that day. Down 20% from the peak closes everything.

## Install

You need:

- [Node.js](https://nodejs.org) 22 or newer
- [Claude Code](https://claude.com/claude-code), installed and signed in, with access to the models above

There are no packages to install and no API keys to enter.

```
git clone https://github.com/Ogyper/ogtrade.git
cd ogtrade
npm start
```

Open http://localhost:4477. Prices and the news watch start at once, and your desk begins with its own $1,000 and an empty record. The team holds its first meeting right away, then meets at the fixed times and when big news breaks.

**It uses your Claude plan.** Three fixed meetings on a trading day and more when news breaks or Fable asks for one, at most one an hour and with no daily limit. Several agents work in each, and the news watch runs all day long. A busy day used about $76 of tokens at list price. Stop it with Ctrl+C. The record is kept in `data/`.

| Command | What it does |
|---|---|
| `npm start` | Runs the desk and its page |
| `npm run report` | Prints the day: trades, reasons, results |
| `npm run site` | A second, watch-only page that is safe to put behind a web server |
| `node trader/gifts.mjs` | Optional. Reads donations to your own wallets. Set `GIFT_SOL` or `GIFT_EVM` to a public address. Without it the page has no donation box |
| `npm test` | Runs the tests |

To run it on a server, see [deploy](deploy/README.md).

## Where things are

| File | What is in it |
|---|---|
| `trader/agents.mjs` | The agents: models, instructions and answer formats |
| `trader/desk.mjs` | The paper account and every risk limit |
| `trader/bot.mjs` | The loop: prices, alarms, meetings |
| `trader/chart.mjs` | Swings, zones, patterns |
| `trader/feeds.mjs`, `trader/odds.mjs`, `trader/calendar.mjs` | News sources, betting odds and events |
| `trader/sectors.mjs` | Which stocks and coins belong together |
| `trader/room.html` | The page, in English and Turkish |
| `trader/public.mjs` | The watch-only site |
| `trader/gifts.mjs` | The donation reader: balances on Solana, Ethereum, Base and HyperEVM, and the donors' names and notes |
| `trader/fake-world.mjs` | A made-up exchange and made-up agents, so that the tests can run the whole desk for free |
| `research/` | The rule tests |

## What the tests said

38 trading rules were tested with costs included: breakouts, trends, dips, support and resistance, funding, fair value gaps and liquidity sweeps. None earned a place, and neither did the Research agent's first idea on the live desk. The details are in [research/RESULTS.md](research/RESULTS.md) and [research/findings.json](research/findings.json). That is why the desk uses a chart level to place an entry or a stop, never as the only reason to trade.

## Safety

The code has no wallet, no exchange login and nothing that can send a real order. More in [SECURITY.md](SECURITY.md).

This is an experiment and not financial advice. Crypto and leveraged trading can lose all of your money. If you change the code to trade real money, that is your own decision and your own risk.

## License

[MIT](LICENSE)

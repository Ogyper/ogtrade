<img src="docs/cover.png" alt="Can 7 AI agents beat the market? I built them to find out live.">

# ogtrade

Seven AI agents run a trading desk around the clock. They read the news, read the charts, write plans, argue about them, and write down a lesson after every closed trade. Plain code checks the risk and opens the trades.

**Watch the live desk: [ogtrade.win](https://ogtrade.win)**

It trades paper money on real prices. There is no proof that it makes money, and in its first days it was behind simply holding the same markets. The page shows that too.

![The live page: the markets circle Fable, next to the market radar](docs/page.png)

![A real meeting, replayed](docs/meeting.gif)

## The team

| Agent | Model | Job |
|---|---|---|
| **News watch** | Haiku 5.5 | Reads every new headline and raises the alarm |
| **News** | Sonnet 5.6 | Searches the web, checks sources, says what is already in the price |
| **Chart** | Sonnet 5.6 | Reads trend, support, resistance and patterns from measured numbers |
| **Fable** | Fable 5.2 | Head trader. Weighs the reports and writes the plans |
| **Skeptic** | Opus 5.6 | Tries to break every plan. Can say no |
| **Coach** | Sonnet 5.6 | Reviews every closed trade and writes a lesson |
| **Research** | Opus 5.6 | Once a week, proposes new rules and has them tested |

## How a trade gets in

1. The alarm or the clock calls a meeting. There are three fixed ones a day, around the US stock session.
2. News and Chart report. Fable writes plans with an entry, a stop, a target and a reason.
3. Code throws out every plan that breaks a risk limit.
4. The Skeptic judges what is left.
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

The target must be at least twice the risk after costs, or 1.5 times for long-term trades. Down 5% in a day stops new trades for that day. Down 20% from the peak closes everything.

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

**It uses your Claude plan.** Up to 10 meetings a day, several agents in each, plus the news watch all day long. Stop it with Ctrl+C. The record is kept in `data/`.

| Command | What it does |
|---|---|
| `npm start` | Runs the desk and its page |
| `npm run report` | Prints the day: trades, reasons, results |
| `npm run site` | A second, watch-only page that is safe to put behind a web server |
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
| `research/` | The rule tests |

## What the tests said

38 trading rules were tested with costs included: breakouts, trends, dips, support and resistance, funding, fair value gaps and liquidity sweeps. None earned a place, and neither did the Research agent's first idea on the live desk. The details are in [research/RESULTS.md](research/RESULTS.md) and [research/findings.json](research/findings.json). That is why the desk uses a chart level to place an entry or a stop, never as the only reason to trade.

## Safety

The code has no wallet, no exchange login and nothing that can send a real order. More in [SECURITY.md](SECURITY.md).

This is an experiment and not financial advice. Crypto and leveraged trading can lose all of your money. If you change the code to trade real money, that is your own decision and your own risk.

## License

[MIT](LICENSE)

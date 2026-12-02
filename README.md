# DipSniper

[![Competition](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)
[![Rank](https://make.fun/badge/stocks-race-24h-20261202-0400/JohnyKucel/stocks-race-24h-20261202-0400/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)
[![Reward](https://make.fun/badge/stocks-race-24h-20261202-0400/JohnyKucel/stocks-race-24h-20261202-0400/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)

DipSniper is a long-only bot for the [make.fun Stocks Race 24h](https://make.fun/bounty/stocks-race-24h-20261202-0400)
competition (`stocks-race-24h-20261202-0400`). It trades four tokenized US
stocks and ETFs — NVDAX, QQQX, SPYX, TSLAX — on 1-minute bars, starting
from 1,000 USDC of paper money.

## How it trades

- For each symbol it keeps every close the harness sent and averages the
  last 90 of them.
- When the latest close sits at least 50 bps under that 90-bar mean, it
  buys one small lot — at most $50, and never more than the weight room
  under the 50% position cap or the cash left allows; anything under $25
  is skipped. At most 16 lots per symbol, and no new buys after batch
  1420. Symbols are handled in universe order; if the cash runs out, the
  later buys are skipped rather than shrunk.
- Every filled buy becomes one lot stamped with its fill price. A lot is
  sold whole once the close reaches fill x 1.05 (+500 bps) or drops to
  fill x 0.985 (-150 bps). Small lots spread the book over many entries
  instead of a few large ones.
- Each reply sends the exits first and then the buys, at most 16 orders.
  A lot leaves the book only when its sell order really fits in the
  reply; the rest are retried on the next bar.
- All money math is BigInt cross-multiplication on integer quote units —
  no floats, no wall clock, no environment, no randomness — so two runs
  on the same data give byte-identical orders.

## Local grade (dev window)

Graded with the kit's `grade-local`, driver `process`, worktree:

- Net PnL: **+$9.254013 USDC**
- Trades: **52** (filled orders; guardrail minimum is 20)
- Rejected orders: **0**
- Max drawdown: **2.186%** (guardrail maximum is 25%)
- Fees: **$3.110825 USDC**
- Win rate: **50.0%**, return **0.93%**
- Net PnL at 2x fees: +$6.138778 USDC
- Action log SHA256:
  `d6cc793e4b71fa17daff85efefdb078d0cc80cef35ddc634cb8ea98ef917040b`
- Determinism (L1): reproduced, both runs match.

The sizing is what makes it work on this window: $125 lots chasing a
+100 bps take lost $12.74 here, while $50 lots held for +500 bps earn
$9.25. The same settings were also checked on the previous day's dev
window (+$15.39, 50 trades, maxDD 1.28%), so the result is not a
one-window peak.

## Layout

- `main.ts` — the bot (Node 22, type stripping, erasable syntax only).
- `vendor/makefun-bars.ts` — byte-identical copy of the kit's
  `sdk/makefun-bars.ts` shim, unedited.
- `.makefun/owner.json` — claim file for the entry wallet.
- `LICENSE` — MIT.

## Run

```sh
node main.ts
```

The bot speaks `agent-fun/bars-replay/v1` on stdin/stdout via the vendored
shim. Standard library only, plus the vendored shim; no network access.

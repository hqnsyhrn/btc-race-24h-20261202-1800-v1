# Ladder 20% Seimbang (K1) — btc-race-24h-20261202-1800

[![make.fun](https://img.shields.io/badge/make.fun-btc--race--24h--20261202--1800-blue)](https://make.fun/bounty/btc-race-24h-20261202-1800)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Node 22](https://img.shields.io/badge/Node-22-green.svg)](https://nodejs.org/)

A bot that trades Coinbase Wrapped BTC (cbBTC) against USDC, minute by
minute, with $1,000 of paper money, for the
[btc-race-24h-20261202-1800](https://make.fun/bounty/btc-race-24h-20261202-1800)
bounty on make.fun. Nothing is traded for real.

## Strategy: Ladder 20% Seimbang

Buy a small slice at once, add another small slice every time the price
dips a little, and sell everything on the first small bounce from the
average price paid. No big targets, no holding through a dump: in a flat,
choppy market the money is made by turning many small bounces.

- **First bar:** buy $200 (20% of $1,000) at once.
- **While holding:** if the close falls 0.5% below the last buy's fill
  price, buy $200 more. At most 5 slices ($1,000), so a straight dump can
  never over-invest.
- **While holding:** if the close rises 0.5% above the volume-weighted
  average fill price of everything held, sell the whole position.
- **After a sell:** wait flat until the close falls 0.5% below the sell's
  fill price, then start a new round with another $200 buy.
- Long only, one asset (CBBTC), at most one order per bar. Fully
  deterministic: same data, same orders, every run.

A round trip pays roughly 26 bps in fee, slippage and price impact, so a
+0.5% bounce leaves about +0.24% net per full round.

## Files

- `main.ts` — the bot (Node 22, standard library only).
- `vendor/makefun-bars.ts` — byte-identical copy of the kit's
  `sdk/makefun-bars.ts` shim (speak the bars-replay protocol).
- `LICENSE` — MIT.

## Grade locally

```sh
node cli/makefun.mjs grade-local --kit <kit-dir> --bot . --driver process
```

## License

MIT. See [LICENSE](LICENSE).

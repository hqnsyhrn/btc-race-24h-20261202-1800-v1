// Ladder 20% Seimbang (K1) — btc-race-24h-20261202-1800.
//
// The idea, in one paragraph: buy a small slice at once, add another small
// slice every time the price dips a little, and sell everything on the first
// small bounce from the average price we paid. No big targets, no holding
// through a dump: in a flat, choppy market the money is made by turning many
// small bounces, not by waiting for one big pump that may never come.
//
// Rules (all integer math, no clock, no randomness, fully deterministic):
//   - First tradable bar: buy $200 (20% of the $1,000) at once.
//   - While holding: if the close falls 0.5% below the last buy's fill price
//     and fewer than 5 slices are held and cash covers $200, buy $200 more.
//     At most 5 slices ($1,000), so a straight dump can never over-invest.
//   - While holding: if the close rises 0.5% above the volume-weighted
//     average fill price of everything held, sell the whole position.
//   - After a sell: wait flat until the close falls 0.5% below the sell's
//     fill price, then start a new round with another $200 buy.
//   - Long only, one asset (CBBTC), at most one order per bar.
//
// The average price comes from the fills the harness reports, so it is the
// true cost basis (fill prices already carry slippage and impact). A round
// trip pays roughly 26 bps in fee, slippage and impact, so a +0.5% bounce
// leaves about +0.24% net per full round.

import { runBars, type BarsState, type Batch, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
// $200 per slice, in 6-decimal quote units (1 USDC = 1,000,000 units).
const SLICE = 200_000_000n;
const MAX_SLICES = 5;
// Take profit: close >= average fill price * 10050 / 10000 (+0.5%).
const TP_NUM = 10_050n;
const TP_DEN = 10_000n;
// Dip add: close <= last buy fill price * 9950 / 10000 (-0.5%).
const DIP_NUM = 9_950n;
const DIP_DEN = 10_000n;
// Slippage guard, measured from the latest close: 2% headroom is far above
// the modelled 2 bps slippage + ~7 bps impact on a $200 slice, and far
// above any one-minute move seen in the dev window.
const MAX_SLIPPAGE_BPS = 200;

// Scales of the universe, read from hello (needed only for the fallback
// average-price computation from the position's cost).
let priceScale = 0;
let qtyScale = 0;
let quoteScale = 0;

// Round bookkeeping, rebuilt only from the fills the harness reports:
//   totalQty / totalCost — volume-weighted average fill price of the
//   position now held (totalCost is the sum of qty * fill price).
//   lastBuyPrice — fill price of the most recent buy (dip reference).
//   lastSellPrice — fill price of the most recent sell (re-entry reference).
//   slices — slices bought in the current round (0..5).
//   opened — the opening $200 buy has been decided at least once.
let totalQty = 0n;
let totalCost = 0n;
let lastBuyPrice: bigint | null = null;
let lastSellPrice: bigint | null = null;
let slices = 0;
let opened = false;

function foldFills(batch: Batch): void {
  for (const fill of batch.fills) {
    if (fill.symbol !== SYMBOL || fill.status !== 'filled') continue;
    const qty = BigInt(fill.qty);
    const price = BigInt(fill.price);
    if (fill.side === 'buy') {
      totalQty += qty;
      totalCost += qty * price;
      lastBuyPrice = price;
      slices += 1;
      // The opening round counts as opened only once a buy actually
      // fills: if the opening order is ever rejected, the bot retries
      // on the next bar instead of sitting flat for the whole window.
      opened = true;
    } else {
      totalQty = 0n;
      totalCost = 0n;
      lastSellPrice = price;
      slices = 0;
    }
  }
}

// Average fill price of the position held, in price-scale units. Falls back
// to the position's reported cost when the fill bookkeeping is empty.
function averagePrice(state: BarsState): bigint | null {
  if (totalQty > 0n) return totalCost / totalQty;
  const pos = state.positions.get(SYMBOL);
  if (pos === undefined || pos.qty === 0n) return null;
  const qty = BigInt(pos.qty);
  const cost = BigInt(pos.cost_quote_units);
  const scale = 10n ** BigInt(qtyScale + priceScale);
  const quote = 10n ** BigInt(quoteScale);
  if (qty === 0n || quote === 0n) return null;
  return (cost * scale) / (qty * quote);
}

function buySlice(): BuyInput {
  return { side: 'buy', symbol: SYMBOL, notional_quote_units: SLICE, max_slippage_bps: MAX_SLIPPAGE_BPS };
}

function sellAll(qty: bigint): SellInput {
  return { side: 'sell', symbol: SYMBOL, qty, max_slippage_bps: MAX_SLIPPAGE_BPS };
}

await runBars({
  onHello(state) {
    const symbol = state.symbols.get(SYMBOL);
    if (symbol !== undefined) {
      priceScale = symbol.price_scale;
      qtyScale = symbol.qty_scale;
    }
    quoteScale = state.hello.capital.quote_scale;
  },

  onBatch(state, batch) {
    // Warm-up bars cannot be traded on: any order decided on one is
    // rejected, so stay silent until the scored window starts.
    if (state.warmingUp) return [];
    foldFills(batch);
    const close = state.close(SYMBOL);
    if (close === null) return [];
    const held = state.positions.get(SYMBOL);
    const heldQty = held === undefined ? 0n : BigInt(held.qty);

    if (heldQty > 0n) {
      // Holding: sell on a small bounce from the average price first,
      // otherwise add a slice on a small dip from the last buy.
      const avg = averagePrice(state);
      if (avg !== null && avg > 0n && close * TP_DEN >= avg * TP_NUM) {
        return [sellAll(heldQty)];
      }
      if (
        lastBuyPrice !== null &&
        close * DIP_DEN <= lastBuyPrice * DIP_NUM &&
        slices < MAX_SLICES &&
        state.cash >= SLICE
      ) {
        return [buySlice()];
      }
      return [];
    }

    // Flat. Opening round: buy the first $200 slice at once. `opened`
    // flips only when a buy fill is seen (see foldFills), so a rejected
    // opening order is retried on the next bar instead of lost.
    if (!opened) {
      if (state.cash >= SLICE) return [buySlice()];
      return [];
    }
    // Flat after a sell: start a new round only once the price has dipped
    // 0.5% below where the last round sold.
    if (
      lastSellPrice !== null &&
      close * DIP_DEN <= lastSellPrice * DIP_NUM &&
      state.cash >= SLICE
    ) {
      return [buySlice()];
    }
    return [];
  },
});

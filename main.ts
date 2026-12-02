import { runBars, type BarsState, type Batch, type OrderInput } from './vendor/makefun-bars.ts';

// DipSniper: a long-only dip buyer for 1-minute xStocks bars.
// It buys small lots when a symbol trades below its 90-bar mean and lets
// each lot go at +500 bps or -150 bps from its fill. Every money comparison
// is BigInt cross-multiplication on integer quote units (1 USDC = 1e6),
// so no floating point ever touches a decision.

const UNIVERSE = ['NVDAX', 'QQQX', 'SPYX', 'TSLAX'] as const;
type Ticker = (typeof UNIVERSE)[number];

// --- retuned on the 2026-12-02 dev window, confirmed out-of-sample ---
const MEAN_BARS = 90; // closes averaged for the mean
const DIP_BPS = 50; // buy once close sits this far under the mean
const WIN_BPS = 500; // exit a lot up this far from its fill
const LOSE_BPS = 150; // exit a lot down this far from its fill
const LOT_MAX = 50_000_000n; // $50: the biggest single buy
const LOT_MIN = 25_000_000n; // $25: anything smaller is skipped
const LOTS_MAX = 16; // open lots allowed per symbol
const BUY_UNTIL_SEQ = 1420; // no new lots in the last stretch
const SLIP_MAX_BPS = 1000; // vs the latest close
const ORDERS_MAX = 16;

const TEN_K = 10000n;

interface HeldLot {
  qty: bigint;
  fill: bigint;
}

// Closes actually received, per symbol.
const closesBySymbol = new Map<Ticker, bigint[]>();
// Open lots per symbol, oldest first.
const lotsBySymbol = new Map<Ticker, HeldLot[]>();
// Lots with a sell order out, so a rejected sell can come home again.
const selling = new Map<string, { symbol: Ticker; lot: HeldLot }>();

function meanSum(symbol: Ticker): bigint | null {
  const closes = closesBySymbol.get(symbol);
  if (closes === undefined || closes.length < MEAN_BARS) return null;
  let total = 0n;
  for (let i = closes.length - MEAN_BARS; i < closes.length; i++) {
    total += closes[i] as bigint;
  }
  return total;
}

function onBatch(state: BarsState, batch: Batch): OrderInput[] {
  for (const bar of batch.bars) {
    if (!(UNIVERSE as readonly string[]).includes(bar.symbol)) continue;
    const symbol = bar.symbol as Ticker;
    const closes = closesBySymbol.get(symbol);
    if (closes === undefined) closesBySymbol.set(symbol, [BigInt(bar.c)]);
    else closes.push(BigInt(bar.c));
  }

  for (const fill of batch.fills) {
    const symbol = fill.symbol as Ticker;
    if (fill.side === 'buy' && fill.status === 'filled') {
      const lot: HeldLot = { qty: BigInt(fill.qty), fill: BigInt(fill.price) };
      const held = lotsBySymbol.get(symbol);
      if (held === undefined) lotsBySymbol.set(symbol, [lot]);
      else held.push(lot);
    } else if (fill.side === 'sell' && fill.status === 'filled') {
      selling.delete(fill.client_id);
    } else if (fill.side === 'sell' && fill.status === 'rejected') {
      const gone = selling.get(fill.client_id);
      if (gone !== undefined) {
        selling.delete(fill.client_id);
        const held = lotsBySymbol.get(gone.symbol);
        if (held === undefined) lotsBySymbol.set(gone.symbol, [gone.lot]);
        else held.push(gone.lot);
      }
    }
  }

  const orders: OrderInput[] = [];

  // Send the exits first. A lot leaves the book only when its sell order
  // really fits in this reply; the rest wait for the next bar.
  for (const symbol of UNIVERSE) {
    const close = state.close(symbol);
    if (close === null) continue;
    const held = lotsBySymbol.get(symbol);
    if (held === undefined) continue;
    let n = 0;
    let i = 0;
    while (i < held.length) {
      if (orders.length >= ORDERS_MAX) break;
      const lot = held[i] as HeldLot;
      const won = close * TEN_K >= lot.fill * (TEN_K + BigInt(WIN_BPS));
      const lost = close * TEN_K <= lot.fill * (TEN_K - BigInt(LOSE_BPS));
      if (won || lost) {
        const clientId = `s${batch.seq}-${symbol}-${n}`;
        n += 1;
        held.splice(i, 1);
        selling.set(clientId, { symbol, lot });
        orders.push({
          side: 'sell',
          symbol,
          qty: lot.qty,
          max_slippage_bps: SLIP_MAX_BPS,
          client_id: clientId,
        });
      } else {
        i += 1;
      }
    }
    if (orders.length >= ORDERS_MAX) break;
  }

  // Then the entries: one small lot per symbol per batch, on a dip.
  if (!state.warmingUp && batch.seq <= BUY_UNTIL_SEQ) {
    let cashLeft = state.cash;
    for (const symbol of UNIVERSE) {
      if (orders.length >= ORDERS_MAX) break;
      // Lots with a sell out already left the map at decision time, so
      // what is listed here is open; buys ordered this reply count too.
      const open =
        (lotsBySymbol.get(symbol) ?? []).length +
        orders.filter((o) => o.side === 'buy' && o.symbol === symbol).length;
      if (open >= LOTS_MAX) continue;
      const close = state.close(symbol);
      if (close === null) continue;
      const sum = meanSum(symbol);
      if (sum === null) continue;
      // Buy when close <= mean * (1 - DIP_BPS/10000), in integers:
      // close * MEAN_BARS * 10000 <= sum * (10000 - DIP_BPS).
      if (close * BigInt(MEAN_BARS) * TEN_K > sum * (TEN_K - BigInt(DIP_BPS))) {
        continue;
      }
      let size = LOT_MAX;
      const room = state.weightRoom(symbol);
      if (room < size) size = room;
      if (cashLeft < size) size = cashLeft;
      if (size < LOT_MIN) continue;
      cashLeft -= size;
      orders.push({
        side: 'buy',
        symbol,
        notional_quote_units: size,
        max_slippage_bps: SLIP_MAX_BPS,
        client_id: `b${batch.seq}-${symbol}`,
      });
    }
  }

  return orders.slice(0, ORDERS_MAX);
}

await runBars({ onBatch });

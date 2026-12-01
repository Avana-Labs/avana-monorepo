// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The rounds the wallets play. The burst does every action on every market once: a supply and a withdrawal on every
// Lend reserve, a pledge, borrow and repay on every listed market that is not a LoopHook market, one loop per LoopHook
// market, three trades on every LoopHook pool and a stake in every Umbrella stake token. A light round does a few
// randomised actions: trades on every LoopHook pool, Lend supplies and withdrawals, more borrowing or repaying on an
// account already open (now and then a new one), and now and then a loop or a stake.

import type { Actor } from "./chain.ts";
import type { Actions } from "./actions.ts";
import type { Kind } from "./config.ts";

const pick = <T>(xs: readonly T[]): T => xs[Math.floor(Math.random() * xs.length)]!;

export interface RoundOptions {
  readonly kinds: readonly Kind[];
  readonly usd: number;
  /** Most actions of a light round besides the pool trades (the long-running mode's per-tick count). */
  readonly actions: number;
}

/** Markets the tool can pledge on: Uniswap v3, Slipstream and Uniswap v4, with a debt reserve. */
function borrowable(a: Actions) {
  return a.d.markets.filter((m) => m.debt && ["uniswap-v3", "slipstream", "uniswap-v4"].includes(m.integration.kind));
}

export async function burst(a: Actions, wallets: readonly Actor[], o: RoundOptions): Promise<void> {
  const w = (i: number) => wallets[i % wallets.length]!;
  const has = (k: Kind) => o.kinds.includes(k);
  if (has("lend")) {
    for (const [i, r] of a.d.lendReserves.entries()) {
      await a.attempt("lend", { wallet: w(i).address, spoke: r.spoke, reserveId: r.reserveId }, () => a.lend(w(i), r, o.usd));
    }
  }
  if (has("borrow")) {
    for (const [i, m] of borrowable(a).filter((m) => !a.loopPoolOf(m)).entries()) {
      await a.attempt("borrow", { wallet: w(i).address, market: m.name, kind: m.kind }, () => a.openBorrow(w(i), m, o.usd));
    }
  }
  if (has("loop")) {
    for (const [i, m] of a.d.markets.filter((m) => a.loopPoolOf(m)).entries()) {
      await a.attempt("loop", { wallet: w(i + 1).address, market: m.name, kind: m.kind }, () => a.loop(w(i + 1), m, o.usd));
    }
  }
  if (has("swap")) {
    for (let r = 0; r < 3; r++) {
      for (const [i, p] of a.d.loopPools.entries()) {
        await a.attempt("swap", { wallet: w(i + r).address, pool: p.name }, () => a.tradeLoopPool(w(i + r), p, r));
      }
    }
  }
  if (has("umbrella")) {
    for (const [i, s] of a.d.stakeTokens.entries()) {
      await a.attempt("umbrella", { wallet: w(i).address, stakeToken: s }, () => a.stake(w(i), s, o.usd / 2));
    }
  }
}

export async function lightRound(a: Actions, wallets: readonly Actor[], round: number, o: RoundOptions): Promise<void> {
  const has = (k: Kind) => o.kinds.includes(k);
  const usd = o.usd * (0.3 + Math.random() * 0.7);
  if (has("swap")) {
    for (const p of a.d.loopPools) {
      const w = pick(wallets);
      await a.attempt("swap", { wallet: w.address, pool: p.name }, () => a.tradeLoopPool(w, p, round));
    }
  }
  const menu: (() => Promise<unknown>)[] = [];
  if (has("lend") && a.d.lendReserves.length) {
    menu.push(() => {
      const [w, r] = [pick(wallets), pick(a.d.lendReserves)];
      return a.attempt("lend", { wallet: w.address, spoke: r.spoke, reserveId: r.reserveId }, () => a.lend(w, r, usd, Math.random() < 0.5 ? 0 : Math.random()));
    });
  }
  const pledgeable = borrowable(a).filter((m) => !a.loopPoolOf(m));
  if (has("borrow") && (pledgeable.length || a.accounts.length)) {
    menu.push(() => {
      const open = a.accounts;
      if (pledgeable.length && (open.length === 0 || round % 4 === 0)) {
        const m = pick(pledgeable);
        const w = pick(wallets);
        return a.attempt("borrow", { wallet: w.address, market: m.name, kind: m.kind }, () => a.openBorrow(w, m, usd));
      }
      const acct = pick(open);
      return a.attempt("borrow-or-repay", { wallet: acct.wallet.address, market: acct.market.name }, async () => {
        const debt = await a.debtOf(acct);
        if (debt > 0n && Math.random() < 0.5) return { repaid: await a.repay(acct, debt / 3n) };
        return { borrowed: await a.borrow(acct, usd / 4) };
      });
    });
  }
  if (has("loop") && round % 3 === 0) {
    const loops = a.d.markets.filter((m) => a.loopPoolOf(m));
    if (loops.length) {
      menu.push(() => {
        const [w, m] = [pick(wallets), pick(loops)];
        return a.attempt("loop", { wallet: w.address, market: m.name, kind: m.kind }, () => a.loop(w, m, usd));
      });
    }
  }
  if (has("umbrella") && round % 4 === 1 && a.d.stakeTokens.length) {
    menu.push(() => {
      const [w, s] = [pick(wallets), pick(a.d.stakeTokens)];
      return a.attempt("umbrella", { wallet: w.address, stakeToken: s }, () => a.stake(w, s, usd / 2));
    });
  }
  for (let i = 0; i < o.actions && menu.length; i++) await menu[i % menu.length]!();
}

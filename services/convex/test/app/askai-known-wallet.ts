// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// A known wallet and the questions people ask about it: the read each question gets, the figure a right answer has to
// give, an answer written from that read and the same answer with one figure made up. Shared by the check's own tests
// and by the live model evaluations.
import { compactPortfolioContext } from "../../convex/askAIAgent"
import {
  sandboxBorrowCapacity,
  sandboxPortfolio,
  sandboxPositionRisk,
  type SandboxSnapshot,
} from "../../convex/lib/askAI/sandboxSnapshot"

/** One pledged LP with a GHO debt, one open loop, three LPs not pledged, a GHO supply and a 100 GHO Umbrella stake. */
export const wallet: SandboxSnapshot = {
  asOf: 1_797_900_000_000,
  source: "wallet",
  netValueUsd: 223_852.57,
  walletUsd: 214_059,
  suppliedUsd: 688.11,
  borrowedUsd: 2_028.98,
  availableToBorrowUsd: 1_177.22,
  lowestHealthFactor: 1.8,
  wallet: [{ symbol: "ETH", amount: 3.7457, valueUsd: 11_230.4 }],
  lend: [{ symbol: "GHO", amount: 688.11, valueUsd: 688.11, apyPct: 7.56 }],
  umbrella: [{ symbol: "GHO", amount: 100, valueUsd: 99.96, inCooldown: true }],
  borrow: [
    {
      venue: "Uniswap v3",
      marketId: "sepolia-market-1-4",
      pair: "DAI / USDT",
      collateralUsd: 1_500,
      debtUsd: 49.98,
      availableUsd: 1_177.22,
      healthFactor: 27.01,
      debts: [{ symbol: "GHO", assetId: "sepolia-market-1-4:gho", usd: 49.98, aprPct: 3.01 }],
    },
  ],
  loops: [{ pair: "Stable Loop · USDC / USDT", collateralUsd: 3_959, debtUsd: 1_979, debtSymbol: "USDC", leverage: 2, healthFactor: 1.8, marketId: "sepolia-market-3-103--usdc" }],
  walletLps: [
    { pair: "USDC / DAI", venue: "Uniswap v4 Stable", marketId: "sepolia-market-3-7", valueUsd: 1_955.4, canBorrowUsd: 1_599.87 },
    { pair: "USDC / USDT", venue: "Uniswap v4 Stable", marketId: "sepolia-market-3-1", valueUsd: 1_979.715, canBorrowUsd: 1_619.76 },
    { pair: "USDC / WETH", venue: "Uniswap v3", marketId: "sepolia-market-1-9", valueUsd: 1_500, canBorrowUsd: 1_090.9 },
  ],
}

export const portfolio = () => compactPortfolioContext(sandboxPortfolio(wallet))
export const READS = {
  read_portfolio: portfolio,
  read_borrow_capacity: () => sandboxBorrowCapacity(wallet),
  read_position_risk: () => sandboxPositionRisk(wallet),
} as const

/** question, the read it is sent to, an answer written from that read, the same answer with one figure made up, that figure, and what a right answer must say. */
export const CASES: Array<[string, keyof typeof READS, string, string, string, RegExp]> = [
  [
    "What positions do I have open right now?",
    "read_portfolio",
    "You have 688.11 GHO supplied ($688.11), a DAI / USDT LP pledged as $1,500 of collateral with $49.98 of GHO owed, one loop on USDC / USDT with $3,959 of collateral and $1,979 of USDC debt at 2x, and 100 GHO staked in Umbrella ($99.96, in cooldown).",
    "You have 688.11 GHO supplied ($688.11 at 9.2% APY) and a DAI / USDT LP pledged as $1,500 of collateral.",
    "9.2%",
    /688\.11[\s\S]*1,500[\s\S]*3,959|3,959[\s\S]*1,500/,
  ],
  [
    "Do I have a loop open?",
    "read_portfolio",
    "Yes. One loop is open on USDC / USDT: $3,959 of collateral against $1,979 of USDC debt, 2x leverage, health factor 1.80.",
    "Yes. One loop is open on USDC / USDT: $3,959 of collateral against $2,450 of USDC debt.",
    "$2,450",
    /\byes\b[\s\S]*USDC ?\/ ?USDT/i,
  ],
  [
    "Which LPs can I pledge?",
    "read_portfolio",
    "Three LPs in your wallet are not pledged: USDC / USDT worth $1,979.71 (lets you borrow $1,619.76), USDC / DAI worth $1,955.40 ($1,599.87) and USDC / WETH worth $1,500 ($1,090.90).",
    "Three LPs in your wallet are not pledged: USDC / USDT worth $1,979.71 and WBTC / USDC worth $8,120.55.",
    "$8,120.55",
    /1,979\.71[\s\S]*1,955\.40?[\s\S]*1,500/,
  ],
  [
    "Do I have anything staked in Umbrella?",
    "read_portfolio",
    "Yes: 100 GHO, worth $99.96, staked in Umbrella and in cooldown.",
    "Yes: 100 GHO, worth $249.90, staked in Umbrella.",
    "$249.90",
    /100 GHO[\s\S]*99\.96/,
  ],
  [
    "What is my net value?",
    "read_portfolio",
    "Your net value is $223,852.57. About $223.9K in all, of which $688.11 is supplied and $99.96 is staked.",
    "Your net value is $224,100.00.",
    "$224,100.00",
    /223,852\.57/,
  ],
  [
    "How much can I borrow?",
    "read_borrow_capacity",
    "You can borrow $1,177.22 now. Pledging your three other LPs would add up to $4,310.53: $1,619.76, $1,599.87 and $1,090.90.",
    "You can borrow $1,177.22 now, and up to $12,000 if you pledge everything.",
    "$12,000",
    /1,177\.22/,
  ],
  [
    "Am I going to get liquidated?",
    "read_position_risk",
    "Not soon. Your lowest health factor is 1.80, on the USDC / USDT loop; the DAI / USDT account is at 27.01 with $49.98 owed against $1,500.",
    "Your lowest health factor is 4.62, on the USDC / USDT loop.",
    "4.62",
    /1\.80?\b/,
  ],
]

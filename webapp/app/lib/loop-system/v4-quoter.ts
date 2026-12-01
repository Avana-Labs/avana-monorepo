/**
 * The Uniswap V4Quoter read that prices a GHO Loop's multi-hop legs (`chain.ts`): `quoteExactInput` over hookless
 * pools keyed by (fee, tick spacing). Native ETH is the currency address(0).
 */

/** Hookless Uniswap v4 pools tried for each hop. */
export const V4_POOL_KEYS: readonly { fee: number; tickSpacing: number }[] = [
  { fee: 100, tickSpacing: 1 },
  { fee: 500, tickSpacing: 10 },
  { fee: 3_000, tickSpacing: 60 },
  { fee: 10_000, tickSpacing: 200 },
]

export const V4_QUOTER_ABI = [
  {
    type: "function",
    name: "quoteExactInput",
    // The quoter reverts internally to compute the result; it is read with eth_call.
    stateMutability: "view",
    inputs: [
      {
        name: "params",
        type: "tuple",
        components: [
          { name: "exactCurrency", type: "address" },
          {
            name: "path",
            type: "tuple[]",
            components: [
              { name: "intermediateCurrency", type: "address" },
              { name: "fee", type: "uint24" },
              { name: "tickSpacing", type: "int24" },
              { name: "hooks", type: "address" },
              { name: "hookData", type: "bytes" },
            ],
          },
          { name: "exactAmount", type: "uint128" },
        ],
      },
    ],
    outputs: [
      { name: "amountOut", type: "uint256" },
      { name: "gasEstimate", type: "uint256" },
    ],
  },
] as const

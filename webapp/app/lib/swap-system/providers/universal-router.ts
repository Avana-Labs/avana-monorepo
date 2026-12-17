import { encodeAbiParameters, encodeFunctionData, encodePacked, parseAbi, toHex, type Address, type Hex } from "viem"

/**
 * Universal Router calldata for the swaps the app sends on Ethereum Sepolia (`uniswap.ts`): one
 * `execute(commands, inputs, deadline)`, its commands from the router's `Commands` and its v4 actions from
 * v4-periphery's `Actions`. The deployed router is UR 2.0 (Sepolia 0x3A9D48AB9751398BbFa63ad67599Bb04e4BdF98b, the
 * version mainnet runs).
 */

/** The router's commands the swaps use. */
export const UR_COMMAND = {
  V3_SWAP_EXACT_IN: 0x00,
  SWEEP: 0x04,
  PAY_PORTION: 0x06,
  PERMIT2_PERMIT: 0x0a,
  V4_SWAP: 0x10,
} as const

/** The v4 router actions a V4_SWAP runs. */
export const V4_ACTION = {
  SWAP_EXACT_IN: 0x07,
  SETTLE: 0x0b,
  SETTLE_ALL: 0x0c,
  TAKE_ALL: 0x0f,
  TAKE_PORTION: 0x10,
} as const

/** The router's stand-ins for a recipient: the caller of `execute`, and the router itself. */
export const MSG_SENDER: Address = "0x0000000000000000000000000000000000000001"
export const ADDRESS_THIS: Address = "0x0000000000000000000000000000000000000002"

export const UNIVERSAL_ROUTER_ABI = parseAbi(["function execute(bytes commands, bytes[] inputs, uint256 deadline) payable"])

/** One hop of a v4 path (`PathKey`), as the v4 router and the V4Quoter take it. */
export type V4PathKey = { intermediateCurrency: Address; fee: number; tickSpacing: number; hooks: Address; hookData: Hex }

/** v4-periphery's `IV4Router.ExactInputParams`. */
export type V4ExactInputParams = {
  currencyIn: Address
  path: readonly V4PathKey[]
  amountIn: bigint
  amountOutMinimum: bigint
}

const PATH_KEY_COMPONENTS = [
  { name: "intermediateCurrency", type: "address" },
  { name: "fee", type: "uint24" },
  { name: "tickSpacing", type: "int24" },
  { name: "hooks", type: "address" },
  { name: "hookData", type: "bytes" },
] as const

/**
 * The one place `ExactInputParams` is laid out. UR 2.0 takes four fields (currencyIn, path, amountIn,
 * amountOutMinimum); a router on v4-periphery's later layout (UR 2.1.2 adds per-hop price limits after the path)
 * changes this function only.
 */
export function encodeV4ExactInputParams(params: V4ExactInputParams): Hex {
  return encodeAbiParameters(
    [
      {
        type: "tuple",
        components: [
          { name: "currencyIn", type: "address" },
          { name: "path", type: "tuple[]", components: PATH_KEY_COMPONENTS },
          { name: "amountIn", type: "uint128" },
          { name: "amountOutMinimum", type: "uint128" },
        ],
      },
    ],
    [params],
  )
}

/** A fee taken from the output: `bips` of it to `recipient` (Avana's front-end fee). */
export type OutputFee = { recipient: Address; bips: number }

/**
 * The V4_SWAP input of an exact-input swap: the swap, the input paid from the caller (Permit2, or the call's value
 * for native ETH), the fee's portion of the output to its recipient, then the rest to the caller, at least
 * `minAmountOut`.
 */
export function v4SwapInput(swap: {
  params: V4ExactInputParams
  currencyOut: Address
  minAmountOut: bigint
  fee: OutputFee | null
  /** The input was sent to the router before the call (a batch's transfer): settled from its balance, no Permit2. */
  prepaid?: boolean
}): Hex {
  const actions: number[] = [V4_ACTION.SWAP_EXACT_IN, swap.prepaid ? V4_ACTION.SETTLE : V4_ACTION.SETTLE_ALL]
  const params: Hex[] = [
    encodeV4ExactInputParams(swap.params),
    swap.prepaid
      ? encodeAbiParameters(
          [{ type: "address" }, { type: "uint256" }, { type: "bool" }],
          [swap.params.currencyIn, swap.params.amountIn, false],
        )
      : encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [swap.params.currencyIn, swap.params.amountIn]),
  ]
  if (swap.fee) {
    actions.push(V4_ACTION.TAKE_PORTION)
    params.push(
      encodeAbiParameters(
        [{ type: "address" }, { type: "address" }, { type: "uint256" }],
        [swap.currencyOut, swap.fee.recipient, BigInt(swap.fee.bips)],
      ),
    )
  }
  actions.push(V4_ACTION.TAKE_ALL)
  params.push(encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [swap.currencyOut, swap.minAmountOut]))
  return encodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], [toHex(Uint8Array.from(actions)), params])
}

/** A v3 path: token, fee, token, … as the v3 router and QuoterV2 take it. */
export function encodeV3Path(tokens: readonly Address[], fees: readonly number[]): Hex {
  if (tokens.length !== fees.length + 1) throw new Error("A v3 path has one fee between each pair of tokens.")
  const types: ("address" | "uint24")[] = []
  const values: (Address | number)[] = []
  tokens.forEach((token, index) => {
    types.push("address")
    values.push(token)
    if (index < fees.length) {
      types.push("uint24")
      values.push(fees[index]!)
    }
  })
  // The path's length is known only at run time, so the packed values are not typed per position.
  return encodePacked(types, values as never)
}

/** The V3_SWAP_EXACT_IN input: `amountIn` along `path` to `recipient`, at least `amountOutMin`. */
export function v3SwapExactInInput(swap: {
  recipient: Address
  amountIn: bigint
  amountOutMin: bigint
  path: Hex
  payerIsUser: boolean
}): Hex {
  return encodeAbiParameters(
    [{ type: "address" }, { type: "uint256" }, { type: "uint256" }, { type: "bytes" }, { type: "bool" }],
    [swap.recipient, swap.amountIn, swap.amountOutMin, swap.path, swap.payerIsUser],
  )
}

/** The PAY_PORTION input: `bips` of the router's balance of `token` to `recipient`. */
export function payPortionInput(token: Address, recipient: Address, bips: number): Hex {
  return encodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "uint256" }], [token, recipient, BigInt(bips)])
}

/** The SWEEP input: the router's whole balance of `token` to `recipient`, at least `amountMin`. */
export function sweepInput(token: Address, recipient: Address, amountMin: bigint): Hex {
  return encodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "uint160" }], [token, recipient, amountMin])
}

/** Permit2's `IAllowanceTransfer.PermitSingle`: an allowance of `token` for `spender` (the router), signed once. */
export type PermitSingle = {
  details: { token: Address; amount: bigint; expiration: number; nonce: number }
  spender: Address
  sigDeadline: bigint
}

/** The EIP-712 types of a `PermitSingle`, as Permit2 hashes it. */
export const PERMIT_SINGLE_TYPES = {
  PermitSingle: [
    { name: "details", type: "PermitDetails" },
    { name: "spender", type: "address" },
    { name: "sigDeadline", type: "uint256" },
  ],
  PermitDetails: [
    { name: "token", type: "address" },
    { name: "amount", type: "uint160" },
    { name: "expiration", type: "uint48" },
    { name: "nonce", type: "uint48" },
  ],
} as const

/** The PERMIT2_PERMIT input: the signed `PermitSingle`, which the router hands to Permit2 before the swap. */
export function permit2PermitInput(permit: PermitSingle, signature: Hex): Hex {
  return encodeAbiParameters(
    [
      {
        type: "tuple",
        components: [
          {
            name: "details",
            type: "tuple",
            components: [
              { name: "token", type: "address" },
              { name: "amount", type: "uint160" },
              { name: "expiration", type: "uint48" },
              { name: "nonce", type: "uint48" },
            ],
          },
          { name: "spender", type: "address" },
          { name: "sigDeadline", type: "uint256" },
        ],
      },
      { type: "bytes" },
    ],
    [permit, signature],
  )
}

export type UniversalRouterCommand = { command: number; input: Hex }

/** `execute(commands, inputs, deadline)` of the commands, in order. */
export function encodeUniversalRouterExecute(commands: readonly UniversalRouterCommand[], deadline: bigint): Hex {
  return encodeFunctionData({
    abi: UNIVERSAL_ROUTER_ABI,
    functionName: "execute",
    args: [toHex(Uint8Array.from(commands.map((entry) => entry.command))), commands.map((entry) => entry.input), deadline],
  })
}

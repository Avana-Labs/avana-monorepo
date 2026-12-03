import { decodeAbiParameters, decodeFunctionData, size, sliceHex, type Address, type Hex } from "viem"
import { describe, expect, it } from "vitest"
import {
  UNIVERSAL_ROUTER_ABI,
  UR_COMMAND,
  V4_ACTION,
  encodeUniversalRouterExecute,
  encodeV3Path,
  encodeV4ExactInputParams,
  permit2PermitInput,
  v4SwapInput,
  type V4PathKey,
} from "@/app/lib/swap-system/providers/universal-router"

const USDC: Address = "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238"
const GHO: Address = "0xc4bF5CbDaBE595361438F8c6a187bDc330539c60"
const FEE_RECIPIENT: Address = "0x00000000000000000000000000000000000000fe"
/** Ethereum Sepolia's Universal Router (UR 2.0). */
const UR: Address = "0x3A9D48AB9751398BbFa63ad67599Bb04e4BdF98b"
const ZERO: Address = "0x0000000000000000000000000000000000000000"

const hop: V4PathKey = { intermediateCurrency: GHO, fee: 100, tickSpacing: 1, hooks: ZERO, hookData: "0x" }

/** The 32-byte word at `index` of an ABI encoding, as a number. */
const word = (encoded: Hex, index: number) => BigInt(sliceHex(encoded, index * 32, (index + 1) * 32))

describe("Universal Router encoding (UR 2.0)", () => {
  // The ops chat settled the router: UR 2.0 on Sepolia, whose ExactInputParams has 4 fields (no per-hop limits).
  it("lays ExactInputParams out in UR 2.0's four fields", () => {
    const encoded = encodeV4ExactInputParams({ currencyIn: USDC, path: [hop], amountIn: 5_000_000n, amountOutMinimum: 4_900_000n })
    expect(word(encoded, 0)).toBe(0x20n) // the struct's offset: it holds a dynamic array
    expect(word(encoded, 1)).toBe(BigInt(USDC)) // currencyIn
    expect(word(encoded, 2)).toBe(0x80n) // the path's offset, right after four head words
    expect(word(encoded, 3)).toBe(5_000_000n) // amountIn
    expect(word(encoded, 4)).toBe(4_900_000n) // amountOutMinimum
    expect(word(encoded, 5)).toBe(1n) // one hop
  })

  it("runs a v4 swap as swap, settle, the fee's portion and the rest to the wallet", () => {
    const params = { currencyIn: USDC, path: [hop], amountIn: 100n, amountOutMinimum: 90n }
    const input = v4SwapInput({ params, currencyOut: GHO, minAmountOut: 89n, fee: { recipient: FEE_RECIPIENT, bips: 10 } })
    const [actions, inputs] = decodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], input)
    expect(actions).toBe(
      `0x${[V4_ACTION.SWAP_EXACT_IN, V4_ACTION.SETTLE_ALL, V4_ACTION.TAKE_PORTION, V4_ACTION.TAKE_ALL]
        .map((action) => action.toString(16).padStart(2, "0"))
        .join("")}`,
    )
    expect(actions).toBe("0x070c100f")
    expect(inputs[0]).toBe(encodeV4ExactInputParams(params))
    expect(decodeAbiParameters([{ type: "address" }, { type: "uint256" }], inputs[1]!)).toEqual([USDC, 100n])
    expect(decodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "uint256" }], inputs[2]!)).toEqual([
      GHO,
      FEE_RECIPIENT,
      10n,
    ])
    expect(decodeAbiParameters([{ type: "address" }, { type: "uint256" }], inputs[3]!)).toEqual([GHO, 89n])

    const noFee = v4SwapInput({ params, currencyOut: GHO, minAmountOut: 90n, fee: null })
    expect(decodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], noFee)[0]).toBe("0x070c0f")
  })

  it("packs a v3 path as token, fee, token", () => {
    const path = encodeV3Path([USDC, GHO], [500])
    expect(size(path)).toBe(43)
    expect(sliceHex(path, 0, 20).toLowerCase()).toBe(USDC.toLowerCase())
    expect(BigInt(sliceHex(path, 20, 23))).toBe(500n)
    expect(sliceHex(path, 23, 43).toLowerCase()).toBe(GHO.toLowerCase())
    expect(() => encodeV3Path([USDC, GHO], [])).toThrow()
  })

  it("calls execute with the permit first, then the swap, and the deadline", () => {
    const permit = {
      details: { token: USDC, amount: 100n, expiration: 1_900, nonce: 3 },
      spender: UR,
      sigDeadline: 1_900n,
    }
    const signature = `0x${"11".repeat(65)}` as Hex
    const swap = v4SwapInput({
      params: { currencyIn: USDC, path: [hop], amountIn: 100n, amountOutMinimum: 90n },
      currencyOut: GHO,
      minAmountOut: 90n,
      fee: null,
    })
    const data = encodeUniversalRouterExecute(
      [
        { command: UR_COMMAND.PERMIT2_PERMIT, input: permit2PermitInput(permit, signature) },
        { command: UR_COMMAND.V4_SWAP, input: swap },
      ],
      1_900n,
    )
    const { functionName, args } = decodeFunctionData({ abi: UNIVERSAL_ROUTER_ABI, data })
    expect(functionName).toBe("execute")
    const [commands, inputs, deadline] = args
    expect(commands).toBe("0x0a10")
    expect(inputs[1]).toBe(swap)
    expect(deadline).toBe(1_900n)
    // PermitSingle is static, so it sits in the first six words, then the signature's offset (seven words).
    const permitInput = inputs[0]!
    expect(BigInt(sliceHex(permitInput, 0, 32))).toBe(BigInt(USDC))
    expect(word(permitInput, 1)).toBe(100n)
    expect(word(permitInput, 4)).toBe(BigInt(UR))
    expect(word(permitInput, 6)).toBe(0xe0n)
  })
})

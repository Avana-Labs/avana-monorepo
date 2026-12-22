import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"
import { viemRouterWallet } from "@/app/lib/borrow-system/chain-execution-viem"

// Josue (S7-54, S7-58): zero wallet warnings on every action. Every multi-call wallet batch (EIP-5792
// `wallet_sendCalls`) made Uniswap Wallet warn "multiple transactions … could transfer assets", so no action may
// ever build one: each action is its signatures plus one transaction, as Uniswap's own app does.
const ROOTS = ["app", "sandbox", "lib"].map((dir) => join(__dirname, "..", "..", "..", "..", dir))
const BATCH_CALL = /\bsendCalls\s*\(|["']wallet_sendCalls["']|\bforceAtomic\b|\.batch\.queued\b/

function sources(dir: string, out: string[] = []): string[] {
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return out
  }
  for (const name of names) {
    if (name === "node_modules" || name === "__tests__" || name.startsWith(".")) continue
    const path = join(dir, name)
    if (statSync(path).isDirectory()) sources(path, out)
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(path)
  }
  return out
}

describe("no wallet batch, ever", () => {
  it("no app source sends wallet_sendCalls or queues calls on a wallet batch", () => {
    const offenders = ROOTS.flatMap((root) => sources(root))
      .filter((file) => BATCH_CALL.test(readFileSync(file, "utf8")))
      .map((file) => relative(join(__dirname, "..", "..", "..", ".."), file))
    expect(offenders).toEqual([])
  })

  it("the router wallet can only send one transaction or sign", () => {
    const client = {
      account: { address: "0x00000000000000000000000000000000000000aa" },
      chain: { id: 11155111 },
      sendTransaction: async () => "0x01",
      signTypedData: async () => "0x02",
    } as never
    expect(Object.keys(viemRouterWallet(client)).sort()).toEqual(["account", "chainId", "sendTransaction", "signTypedData"])
  })
})

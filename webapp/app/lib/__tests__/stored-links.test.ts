import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it, vi } from "vitest"
import { withCurrentHrefs } from "@/app/components/site-chrome/use-notification-digest"
import type { Digest, DigestItem } from "@/app/components/site-chrome/notification-digest"
import { currentHref } from "@/app/lib/stored-links"

describe("links saved with an old address", () => {
  it.each([
    ["/transactions/0xabc", "/activity/0xabc"],
    ["/transactions", "/portfolio?tab=activity"],
    ["/activity", "/portfolio?tab=activity"],
    ["/transactions/0xabc?from=%2Fearn#top", "/activity/0xabc?from=%2Fearn#top"],
    ["/lend/markets/usdc", "/earn/sandbox/usdc"],
    ["/hub/assets/usdc", "/earn/sandbox/usdc"],
    ["/earn/assets/usdc", "/earn/sandbox/usdc"],
    ["/loop/markets/eth-usdt--usdt?tab=risk", "/leverage/sandbox/uniswap-v4-loop-blue-chip/eth-usdt?borrow=usdt&tab=risk"],
    ["/loop/sandbox/uniswap-v4-loop-blue-chip/eth-usdt?borrow=usdt", "/leverage/sandbox/uniswap-v4-loop-blue-chip/eth-usdt?borrow=usdt"],
    ["/loop", "/leverage"],
    ["/loop?tab=positions", "/leverage?tab=positions"],
    ["/lend", "/earn"],
    ["/hub?view=all", "/earn?view=all"],
    ["/borrow/markets/uni-v3-bluechip-weth-usdc", "/borrow/sandbox/collateral/uniswap-v3-blue-chip/weth-usdc"],
    ["/borrow/collateral/not-a-market", "/borrow"],
    ["/dashboard", "/portfolio"],
    ["/dashboard?tab=loop", "/portfolio?tab=loop"],
    ["/swap", "/actions/swap"],
    ["/swap?from=usdc&return=%2Fearn", "/actions/swap?from=usdc&return=%2Fearn"],
    ["/actions/repay?market=uni-v2-wbtc-usdc", "/borrow/sandbox/collateral/uniswap-v2/wbtc-usdc?action=repay"],
    ["/actions/deposit?market=usdc&amount=10", "/earn/sandbox/usdc?action=deposit&amount=10"],
  ])("opens %s at %s", (stored, today) => {
    expect(currentHref(stored)).toBe(today)
    // Reading it twice changes nothing.
    expect(currentHref(today)).toBe(today)
  })

  it.each(["/earn/sandbox/usdc", "/earn/sandbox/usdc?action=deposit", "/?action=swap&from=usdc", "/actions/swap", "/actions/swap?to=gho", "/borrow/gho-usdc-v4/repay", "/swaps", "/borrow", "/ask?chat=t1", "/rewards", "/transactions-help", "/lending", "/loops", "/dashboards", "https://etherscan.io/transactions/0x1"])(
    "leaves %s as it is",
    (href) => expect(currentHref(href)).toBe(href),
  )

  it("opens every link of the notifications drawer and the critical banner at today's address", () => {
    const item = (href: string): DigestItem => ({ id: href, kind: "tx-failed", urgency: 1, subject: "", href, at: 0 })
    const digest: Digest = {
      name: null,
      brief: { periodMs: 0, netValueUsd: null, changeUsd: null, earnedUsd: null, best: null, rateMoves: [] },
      needs: [item("/transactions/0x1")],
      watch: [item("/lend/markets/gho"), item("/ask")],
      critical: item("/dashboard"),
    }
    const read = withCurrentHrefs(digest)
    expect([...read.needs, ...read.watch, read.critical!].map((row) => row.href)).toEqual(["/activity/0x1", "/earn/sandbox/gho", "/ask", "/portfolio"])
    expect(withCurrentHrefs({ ...digest, critical: null }).critical).toBeNull()
  })

  it("opens a push notification's old receipt link at today's address", async () => {
    const listeners: Record<string, (event: unknown) => void> = {}
    const openWindow = vi.fn(async () => null)
    const self = {
      addEventListener: (name: string, listener: (event: unknown) => void) => void (listeners[name] = listener),
      clients: { matchAll: async () => [], openWindow },
    }
    new Function("self", readFileSync(resolve(__dirname, "../../../public/sw.js"), "utf8"))(self)
    const click = async (data: unknown) => {
      let done: Promise<unknown> = Promise.resolve()
      listeners.notificationclick!({ notification: { close: () => undefined, data }, waitUntil: (work: Promise<unknown>) => void (done = work) })
      await done
      return openWindow.mock.lastCall as unknown as [string]
    }
    expect(await click({ href: "/transactions/0x1" })).toEqual(["/activity/0x1"])
    // An old market link names an id only the app can read: its list opens, never a missing page.
    for (const [old, list] of [
      ["/earn/assets/sepolia-usdc", "/earn"],
      ["/lend/markets/usdc?tab=withdraw", "/earn"],
      ["/hub/assets/usdc", "/earn"],
      ["/borrow/assets/uni-v3-stable:usdc", "/borrow"],
      ["/borrow/collateral/uni-v3-bluechip-weth-usdc#risk", "/borrow"],
      ["/borrow/markets/uni-v3-bluechip-weth-usdc", "/borrow"],
      ["/loop/markets/eth-usdt--usdt", "/leverage"],
      ["/loop/sandbox/uniswap-v3-blue-chip/eth-usdt?borrow=usdt", "/leverage/sandbox/uniswap-v3-blue-chip/eth-usdt?borrow=usdt"],
    ]) expect(await click({ href: old })).toEqual([list])
    // Today's addresses open as they are.
    for (const href of ["/earn/sepolia/usdc", "/borrow/sepolia/collateral/uniswap-v3-stable/gho-usdc", "/leverage/sandbox/uniswap-v3-blue-chip/eth-usdt?borrow=usdt"])
      expect(await click({ href })).toEqual([href])
    expect(await click({ href: "/swap?to=gho" })).toEqual(["/actions/swap?to=gho"])
    expect(await click(null)).toEqual(["/portfolio"])
    // Never another site.
    for (const href of ["//evil.example", "/\\evil.example", "https://evil.example"]) expect(await click({ href })).toEqual(["/portfolio"])
  })
})

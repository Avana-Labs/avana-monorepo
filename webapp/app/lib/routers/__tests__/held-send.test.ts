// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  beginSend,
  endSend,
  followSend,
  followSendShowing,
  heldSend,
  heldSendOfFollower,
  heldSendOn,
  holdSend,
  resetHeldSends,
  updateSend,
} from "@/app/lib/routers/held-send"

const WALLET = "0x00000000000000000000000000000000000000aa"
const OTHER = "0x00000000000000000000000000000000000000bb"
const HASH = `0x${"ab".repeat(32)}` as const
const SEPOLIA = 11155111

const goTo = (path: string) => window.history.pushState({}, "", path)

/** A follower whose work waits until `done` is called. */
function follow(onHeld?: (isHeld: boolean) => void) {
  let done: () => void = () => {}
  const work = () => new Promise<void>((resolve) => (done = resolve))
  const running = onHeld ? followSendShowing(work, onHeld) : followSend(work)
  return { running, done: () => done() }
}

beforeEach(() => {
  resetHeldSends()
  goTo("/")
})

describe("a send a page follows", () => {
  it("tells the page when it is held and when it goes on, and is held only while followed", async () => {
    const shown: boolean[] = []
    const page = follow((isHeld) => shown.push(isHeld))
    const ticket = beginSend({ hash: HASH, chainId: SEPOLIA })
    expect(holdSend(ticket)).toBe(true)
    expect(heldSend()).toMatchObject({ hash: HASH, chainId: SEPOLIA, held: true })
    endSend(ticket)
    page.done()
    await page.running
    expect(shown).toEqual([true, false])
    expect(heldSend()).toBeNull()
    expect(holdSend(beginSend({ hash: "0x02" }))).toBe(false)
  })

  it("locks the page that sent, not the page open when the long wait ends", async () => {
    goTo("/borrow/usdc")
    const page = follow()
    goTo("/earn/weth/deposit")
    const ticket = beginSend({ hash: HASH, chainId: SEPOLIA, account: WALLET })
    holdSend(ticket)
    expect(heldSendOn("/borrow/usdc")).toMatchObject({ hash: HASH })
    expect(heldSendOn("/earn/weth/deposit")).toBeNull()
    endSend(ticket)
    page.done()
    await page.running
  })

  it("never locks the page for another wallet or another network", async () => {
    goTo("/borrow/usdc")
    const page = follow()
    const ticket = beginSend({ hash: HASH, chainId: SEPOLIA, account: WALLET })
    expect(heldSendOn("/borrow/usdc", { account: WALLET.toUpperCase().replace("0X", "0x"), chainId: SEPOLIA })).not.toBeNull()
    expect(heldSendOn("/borrow/usdc", { account: OTHER, chainId: SEPOLIA })).toBeNull()
    expect(heldSendOn("/borrow/usdc", { account: WALLET, chainId: 31337 })).toBeNull()
    // Sandbox acts on no chain.
    expect(heldSendOn("/borrow/usdc", { account: WALLET, chainId: 0 })).toBeNull()
    endSend(ticket)
    page.done()
    await page.running
  })

  it("keeps each held send apart: the first to land leaves the second held, with its own hash", async () => {
    goTo("/borrow/usdc")
    const first = follow()
    const a = beginSend({ hash: HASH, chainId: SEPOLIA })
    goTo("/earn/weth/deposit")
    const second = follow()
    const b = beginSend({ batchId: "batch-1", chainId: SEPOLIA })
    holdSend(a)
    holdSend(b)
    updateSend(b, { hash: `0x${"cd".repeat(32)}` })
    endSend(a)
    expect(heldSendOn("/borrow/usdc")).toBeNull()
    expect(heldSendOn("/earn/weth/deposit")).toMatchObject({ batchId: "batch-1", hash: `0x${"cd".repeat(32)}`, held: true })
    endSend(b)
    first.done()
    second.done()
    await Promise.all([first.running, second.running])
  })

  it("ties a send to the follower that started it, never one that starts later or is busy with its own", async () => {
    const unfollowed = beginSend({ hash: HASH, chainId: SEPOLIA })
    const page = follow()
    expect(holdSend(unfollowed)).toBe(false)
    const own = beginSend({ hash: `0x${"01".repeat(32)}`, chainId: SEPOLIA })
    // Started while the page's own send waits: not the page's.
    const other = beginSend({ hash: `0x${"02".repeat(32)}`, chainId: SEPOLIA })
    expect(holdSend(own)).toBe(true)
    expect(holdSend(other)).toBe(false)
    endSend(own)
    page.done()
    await page.running
  })

  it("shows the page's own held send while its submit runs, after the market changed under it", async () => {
    goTo("/borrow/usdc")
    const page = follow()
    const ticket = beginSend({ hash: HASH, chainId: SEPOLIA })
    holdSend(ticket)
    goTo("/borrow/weth")
    expect(heldSendOn("/borrow/weth")).toBeNull()
    expect(heldSendOfFollower({ chainId: SEPOLIA })).toMatchObject({ hash: HASH })
    endSend(ticket)
    page.done()
    await page.running
  })
})

describe("a send in flight after a reload or in another tab", () => {
  it("locks its page from the moment it is sent, survives a reload, and is let go once the chain has its receipt", async () => {
    goTo("/borrow/usdc")
    follow()
    beginSend({ hash: HASH, chainId: SEPOLIA, account: WALLET })
    // Not held yet: the page still locks at once.
    expect(heldSendOn("/borrow/usdc")).toMatchObject({ hash: HASH })

    vi.resetModules()
    const reloaded = await import("@/app/lib/routers/held-send")
    expect(reloaded.heldSendOn("/borrow/usdc", { account: WALLET, chainId: SEPOLIA })).toMatchObject({ hash: HASH, page: "/borrow/usdc" })
    expect(reloaded.heldSendOn("/borrow/usdc", { account: OTHER })).toBeNull()

    const pending = { getTransactionReceipt: vi.fn(async () => null), getTransactionCount: vi.fn(async ({ blockTag }: { blockTag: string }) => (blockTag === "pending" ? 8 : 7)) }
    await reloaded.settleStoredSends(() => pending)
    expect(reloaded.heldSendOn("/borrow/usdc")).not.toBeNull()
    const landed = { ...pending, getTransactionReceipt: vi.fn(async () => ({ status: "success" })) }
    await reloaded.settleStoredSends(() => landed)
    expect(reloaded.heldSendOn("/borrow/usdc")).toBeNull()
  })

  it("lets a stored send go once its account has had nothing pending for a while", async () => {
    goTo("/borrow/usdc")
    follow()
    beginSend({ batchId: "batch-1", chainId: SEPOLIA, account: WALLET })
    vi.resetModules()
    const reloaded = await import("@/app/lib/routers/held-send")
    const quiet = { getTransactionReceipt: vi.fn(async () => null), getTransactionCount: vi.fn(async () => 7) }
    await reloaded.settleStoredSends(() => quiet, 0)
    expect(reloaded.heldSendOn("/borrow/usdc")).not.toBeNull()
    await reloaded.settleStoredSends(() => quiet, 120_000)
    expect(reloaded.heldSendOn("/borrow/usdc")).toBeNull()
  })
})

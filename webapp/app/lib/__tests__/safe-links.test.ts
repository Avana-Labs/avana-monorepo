import { afterEach, describe, expect, it, vi } from "vitest"
import { resolveActionCloseHref } from "@/app/lib/action-system/contracts"
import { isSafeExternalUrl, openExternal, opensAction, safeInternalHref } from "@/app/lib/safe-links"

const OPEN_REDIRECTS = [
  "//evil.example",
  "/\\evil.example",
  "/\\/evil.example",
  "/%09/evil.example",
  "/%0a/evil.example",
  "/%5Cevil.example",
  "/%2F/evil.example",
  "/\t/evil.example",
  "https://evil.example",
  "javascript:alert(1)",
  "evil.example",
  "/%E0%A4%A",
  "/.//evil.example",
  "/..//evil.example",
  "/%2e//evil.example",
  "/%2E%2E//evil.example",
  "/a/..//evil.example",
]

describe("safeInternalHref", () => {
  it.each(OPEN_REDIRECTS)("rejects %s", (value) => {
    expect(safeInternalHref(value)).toBeNull()
  })

  it("keeps same-origin paths with query and hash", () => {
    expect(safeInternalHref("/borrow/collateral/eth-usdc?tab=risk#about")).toBe("/borrow/collateral/eth-usdc?tab=risk#about")
    expect(safeInternalHref("/")).toBe("/")
    expect(safeInternalHref("/borrow/./positions/../collateral")).toBe("/borrow/collateral")
  })

  it("rejects empty values", () => {
    expect(safeInternalHref(undefined)).toBeNull()
    expect(safeInternalHref("")).toBeNull()
  })
})

describe("resolveActionCloseHref", () => {
  it.each(OPEN_REDIRECTS)("falls back for %s", (value) => {
    expect(resolveActionCloseHref("borrow", value)).toBe("/borrow")
    expect(resolveActionCloseHref("lend", value)).toBe("/earn")
  })

  it("keeps a same-origin return path", () => {
    expect(resolveActionCloseHref("borrow", "/borrow/collateral/eth-usdc")).toBe("/borrow/collateral/eth-usdc")
    expect(resolveActionCloseHref("lend", "/earn/assets/usdc")).toBe("/earn/assets/usdc")
  })
})

describe("isSafeExternalUrl", () => {
  it("allows only https with a host and no credentials", () => {
    expect(isSafeExternalUrl("https://etherscan.io/address/0x1")).toBe(true)
    expect(isSafeExternalUrl("http://etherscan.io")).toBe(false)
    expect(isSafeExternalUrl("javascript:alert(1)")).toBe(false)
    expect(isSafeExternalUrl("data:text/html,<script>")).toBe(false)
    expect(isSafeExternalUrl("https://user:pass@evil.example")).toBe(false)
    expect(isSafeExternalUrl("/relative")).toBe(false)
    expect(isSafeExternalUrl(undefined)).toBe(false)
  })
})

describe("openExternal", () => {
  afterEach(() => vi.unstubAllGlobals())

  function stubOpen() {
    const open = vi.fn()
    vi.stubGlobal("window", { open })
    return open
  }

  it("opens https links with noopener and noreferrer", () => {
    const open = stubOpen()
    openExternal("https://x.com/search?q=USDC")
    expect(open).toHaveBeenCalledWith("https://x.com/search?q=USDC", "_blank", "noopener,noreferrer")
  })
})

describe("opensAction", () => {
  it.each(["/actions/borrow?market=x", "/actions/swap?from=ETH", "/borrow/gho-usdc/repay", "/leverage/usdc-weth/close/2", "/earn/usdc/deposit?amount=5", "/earn/deposit", "/rewards/redeem", "/umbrella?amount=5", "/umbrella/?amount=5", "/earn/sepolia/usdc?action=deposit", "/borrow/sepolia/collateral/uniswap-v3-stable/usdc-usdt-0.01?action=borrow&range=custom", "/leverage/sepolia/uniswap-v4-dynamic-stable/usdc-usdt?borrow=usdc&action=close", "/?action=swap&from=usdc"])("%s opens from inside the app only", (path) => {
    expect(opensAction(path)).toBe(true)
  })
  it.each(["/umbrella", "/actions/swap", "/?action=swap", "/", "/borrow", "/earn/sepolia/usdc", "/earn/sepolia/usdc?tab=risk", "/rewards", "/umbrella?tab=history"])("%s is a page like any other", (path) => {
    expect(opensAction(path)).toBe(false)
  })
})

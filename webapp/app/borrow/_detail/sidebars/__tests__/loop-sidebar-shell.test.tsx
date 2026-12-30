import { cleanup, render } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const address = vi.hoisted(() => ({ href: "/" }))
vi.mock("next/navigation", () => ({
  usePathname: () => address.href.split("?")[0],
  useSearchParams: () => new URLSearchParams(address.href.split("?")[1] ?? ""),
}))

import { installMarketAddresses } from "@/app/lib/market-address/book"
import { LoopSidebarShell, rememberLoopShellShape } from "../SidebarShell"

const ETH_USDT = "/leverage/sandbox/uniswap-v4-loop-blue-chip/eth-usdt"

beforeEach(() => {
  window.sessionStorage.clear()
  installMarketAddresses([{ kind: "loop", id: "eth-usdt--eth", path: `${ETH_USDT}?borrow=eth` }])
})
afterEach(cleanup)

const text = () => document.body.textContent ?? ""

describe("the Loop page's waiting form", () => {
  it.each([
    [`${ETH_USDT}?borrow=usdt`, "ETH / USDT", "USDT"],
    [`${ETH_USDT}?borrow=eth&tab=close`, "ETH / USDT", "ETH"],
    ["/leverage/sepolia/uniswap-v4-loop-stable/gho-usdc-0.05?borrow=gho", "GHO / USDC", "GHO"],
  ])("%s opens with its pair and debt token", (href, pair, debt) => {
    address.href = href
    render(<LoopSidebarShell />)
    expect(text()).toMatch(new RegExp(`Collateral.*${pair}.*Debt[^A-Z]*${debt}`))
  })

  it("draws the leverage ruler the market's form had, and never the one of the same pair with another debt", () => {
    rememberLoopShellShape("eth-usdt--usdt", { adding: true, ruler: { min: 1.1, max: 7.3, step: 0.1 } })
    address.href = `${ETH_USDT}?borrow=usdt`
    const first = render(<LoopSidebarShell />)
    expect(text()).toContain("Add collateral")
    expect(text()).toContain("1.10×")
    first.unmount()
    address.href = `${ETH_USDT}?borrow=eth`
    render(<LoopSidebarShell />)
    expect(text()).not.toContain("Add collateral")
    expect(text()).not.toContain("1.10×")
  })
})

import type { AnchorHTMLAttributes } from "react"
import { cleanup, render } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/loop",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}))
vi.mock("next/link", () => ({
  default: ({
    prefetch: _prefetch,
    transitionTypes: _transitionTypes,
    ...props
  }: AnchorHTMLAttributes<HTMLAnchorElement> & { prefetch?: unknown; transitionTypes?: unknown }) => <a {...props} />,
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (text: string) => text }) }))

import { TokenBubble } from "@/app/borrow/components/atoms"
import { TokenIcon } from "@/app/components/token-icon"
import type { LoopMarketRow } from "@/app/lib/loop-system/types"
import { ExploreLoopsMarketsTable } from "../explore-loops-markets-table"

const row = (overrides: Partial<LoopMarketRow> = {}): LoopMarketRow => ({
  href: "/loop/markets/usdc-usdt",
  category: "stable",
  swapFeeApr: "4.10%",
  protocol: "USDC / USDT",
  protocolIconSymbol: "USDC",
  token0Symbol: "USDC",
  token1Symbol: "USDT",
  fee: "StablePair",
  asset: "GHO",
  borrowApy: "5.00%",
  kind: "Loop",
  apy: "12.30%",
  apyLabel: "Net APY",
  partnerRewards: "10.0x",
  collateralFactor: 0.73,
  capacityFilledPct: 40,
  ...overrides,
})

const classesOf = (element: Element) => (element.getAttribute("class") ?? "").split(/\s+/)
/** A square box drawn around an icon: a ring, background or border on a wrapper that is not round. */
const squareBox = (element: Element) => {
  const names = classesOf(element)
  const decorated = names.some((name) => /^(ring-|bg-|border)/.test(name) && name !== "ring-0" && name !== "bg-transparent")
  return decorated && !names.includes("rounded-full")
}

afterEach(() => cleanup())

// Josue, 3 Dec 2026 (C10): the Loop table's second pair icon drew a thin vertical line over the first.
describe("overlapped pair icons", () => {
  it("draws the Loop table's second icon bare, with no ring, background or border", () => {
    const { container } = render(<ExploreLoopsMarketsTable rows={[row()]} pageSize={12} showHowItWorks={false} />)
    const collateralIcons = [...container.querySelectorAll("tbody td:nth-child(2) img")].map((img) => img.parentElement!)
    expect(collateralIcons).toHaveLength(2)
    const second = collateralIcons[1]!
    expect(classesOf(second).filter((name) => /^(ring|bg-|border)/.test(name))).toEqual([])
    expect(classesOf(second)).toContain("-ml-2")
  })

  it("keeps any ring a caller adds round, on both shared token icons", () => {
    const { container } = render(
      <>
        <TokenIcon symbol="USDC" className="-ml-2 ring-2 ring-background" />
        <TokenBubble visual={{ symbol: "USDT", shortLabel: "US", bgClass: "", textClass: "", iconUrl: "/asset-icons/usdt.png" }} className="-ml-3" />
        <TokenIcon symbol="NOTATOKEN" ring />
      </>,
    )
    const wrappers = [...container.children]
    expect(wrappers).toHaveLength(3)
    for (const wrapper of wrappers) {
      expect(classesOf(wrapper)).toContain("rounded-full")
      expect(squareBox(wrapper)).toBe(false)
    }
  })
})

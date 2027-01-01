import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

const navigation = vi.hoisted(() => ({ pathname: "/earn", search: "" }))

vi.mock("next/navigation", () => ({
  usePathname: () => navigation.pathname,
  useSearchParams: () => new URLSearchParams(navigation.search),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (key: string) => key, language: "en" }),
}))

import { DetailPageSkeleton, RouteContentSkeleton } from "@/app/components/loading-states"
import { useMorphSource, type MorphTarget } from "@/app/components/morph"
import { formatChartValue } from "@/app/components/charts/format"

afterEach(cleanup)

function Row({ target, testId }: { target: MorphTarget; testId: string }) {
  const morph = useMorphSource(target)
  return <button type="button" data-testid={testId} {...morph.handlers} />
}

// T4 part 2: a first visit's shell holds the page's chips and figure format, and the symbol flies with the title.
describe("a first visit's shell from the row's data", () => {
  it("draws the row's chips without placeholder bars, keeps the address chip's box, and formats the figure as the page", () => {
    const href = "/earn/assets/handoff-first-visit"
    navigation.pathname = "/earn"
    const row = render(
      <Row
        target={{
          href,
          title: "Euro Coin",
          subtitle: "EURC",
          icons: [{ label: "EURC", url: "/icons/eurc.png" }],
          figure: "$78.1K",
          figureUsd: 78_060,
          identity: { chainLabel: "Ethereum", venueLabel: "Avana Earn" },
        }}
        testId="row"
      />,
    )
    fireEvent.pointerDown(screen.getByTestId("row"))
    row.unmount()

    navigation.pathname = href
    const { getByTestId } = render(<RouteContentSkeleton />)
    const shell = getByTestId("lend-market-detail-skeleton")
    expect(shell.querySelector('[data-testid="detail-contract-line-skeleton"]')).toBeNull()
    const chips = shell.querySelector('[data-testid="detail-identity-row"]')
    expect(chips?.textContent).toContain("Avana Earn")
    expect(chips?.querySelector('[data-testid="identity-address-pending"]')).not.toBeNull()
    expect(within(shell).getByText(formatChartValue("usdCompact", 78_060))).toBeTruthy()
    expect(within(shell).queryByText("$78.1K")).toBeNull()
  })
})

describe("an action at its market page's address", () => {
  it("waits in the action's own frame, never the market page's", () => {
    navigation.pathname = "/earn/sepolia/gho"
    navigation.search = "action=deposit"
    const { getByTestId, queryByTestId } = render(<DetailPageSkeleton product="lend" />)
    expect(getByTestId("action-link-reading").textContent).toContain("Deposit")
    expect(queryByTestId("lend-market-detail-skeleton")).toBeNull()
    navigation.search = ""
  })

  it("keeps the market page's frame without an action", () => {
    navigation.pathname = "/earn/sepolia/gho"
    navigation.search = ""
    const { getByTestId, queryByTestId } = render(<DetailPageSkeleton product="lend" />)
    expect(getByTestId("lend-market-detail-skeleton")).toBeTruthy()
    expect(queryByTestId("action-link-reading")).toBeNull()
  })
})

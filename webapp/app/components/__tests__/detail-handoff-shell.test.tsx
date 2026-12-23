import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

const navigation = vi.hoisted(() => ({ pathname: "/earn" }))

vi.mock("next/navigation", () => ({ usePathname: () => navigation.pathname }))
vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (key: string) => key, language: "en" }),
}))

import { RouteContentSkeleton } from "@/app/components/loading-states"
import {
  MorphHandoff,
  morphKey,
  useHereMorphTarget,
  useMorphPartName,
  useMorphSource,
  type MorphTarget,
} from "@/app/components/morph"
import { readDetailHandoff } from "@/app/lib/detail-page/detail-handoff"
import { HERO_AVATAR_CLASS, HERO_TITLE_CLASS } from "@/app/borrow/_detail/ui/DetailHeroLayout"
import { HERO_FIGURE_CLASS } from "@/app/borrow/_detail/ui/DetailShellParts"
import { formatChartValue } from "@/app/components/charts/format"
import { TransactAccessContext, type TransactAccess } from "@/app/lib/transact-access"

afterEach(cleanup)

function Row({ target, testId }: { target: MorphTarget; testId: string }) {
  const morph = useMorphSource(target)
  return <button type="button" data-testid={testId} {...morph.handlers} />
}

const GHO: MorphTarget = {
  href: "/earn/assets/handoff-gho",
  title: "Gho Token",
  subtitle: "GHO",
  icons: [{ label: "GHO", url: "/icons/gho.png" }],
  figure: "$1.20M",
}

const USDC: MorphTarget = {
  href: "/earn/assets/handoff-usdc",
  title: "USD Coin",
  subtitle: "USDC",
  icons: [{ label: "USDC", url: "/icons/usdc.png" }],
  figure: "$9.80M",
}

/** The boxes the page and its shell share: the frame's parts, by their names. */
const FRAME_PARTS = ["identity", "icons", "title", "hero", "chart-card", "sidebar", "rail"] as const

function frameClasses(container: HTMLElement) {
  return FRAME_PARTS.map((part) => {
    const node = container.querySelector(`[data-frame="${part}"]`)
    return [part, node?.className ?? null]
  })
}

// T3 (3 Dec 2026): the detail page's first paint holds its final layout, filled from what the pressed row showed.
describe("detail hand-over from a list row", () => {
  it("is written when a row is clicked, with no press before the click", () => {
    navigation.pathname = "/earn"
    render(<Row target={GHO} testId="row" />)
    fireEvent.click(screen.getByTestId("row"))
    expect(readDetailHandoff(morphKey(GHO.href))).toEqual({
      href: GHO.href,
      title: "Gho Token",
      subtitle: "GHO",
      icons: [{ label: "GHO", url: "/icons/gho.png" }],
      figure: "$1.20M",
    })
  })

  it("fetches the hero's icon files on the press, once", () => {
    const sources: string[] = []
    class RecordingImage {
      decoding = ""
      set src(value: string) {
        sources.push(value)
      }
    }
    const original = globalThis.Image
    Object.defineProperty(globalThis, "Image", { configurable: true, writable: true, value: RecordingImage })
    try {
      navigation.pathname = "/earn"
      render(
        <Row
          target={{ ...GHO, href: "/earn/assets/handoff-icons", icons: [{ label: "WRM", url: "/icons/warm-test.png" }] }}
          testId="row"
        />,
      )
      fireEvent.pointerDown(screen.getByTestId("row"))
      fireEvent.click(screen.getByTestId("row"))
      expect(sources).toHaveLength(1)
    } finally {
      Object.defineProperty(globalThis, "Image", { configurable: true, writable: true, value: original })
    }
  })

  it("fills the shell of a page whose row was pressed before another one", () => {
    navigation.pathname = "/earn"
    const rows = render(
      <>
        <Row target={GHO} testId="gho" />
        <Row target={USDC} testId="usdc" />
      </>,
    )
    fireEvent.pointerDown(screen.getByTestId("gho"))
    // The last press arms USDC's morph; GHO's page still has its own entry.
    fireEvent.pointerDown(screen.getByTestId("usdc"))
    rows.unmount()

    navigation.pathname = GHO.href
    const { getByTestId } = render(<RouteContentSkeleton />)
    const shell = getByTestId("lend-market-detail-skeleton")
    expect(shell.querySelector("h1")?.textContent).toBe("Gho Token")
    expect(within(shell).getAllByText("GHO").length).toBeGreaterThan(0)
    expect(within(shell).getByText("$1.20M")).toBeTruthy()
    expect(within(shell).getAllByRole("img", { name: "GHO", hidden: true }).length).toBeGreaterThan(0)
  })

  it("draws the handed-over values in the same boxes the shell keeps for a direct visit", () => {
    navigation.pathname = "/earn"
    const row = render(<Row target={USDC} testId="row" />)
    fireEvent.pointerDown(screen.getByTestId("row"))
    row.unmount()

    navigation.pathname = USDC.href
    const filled = render(<RouteContentSkeleton />)
    const filledClasses = frameClasses(filled.container)
    const filledTitle = filled.container.querySelector("h1")?.className
    const filledFigure = within(filled.container).getByText("$9.80M").className
    const filledIcon = filled.container.querySelector('[data-frame="icons"]')?.firstElementChild
    const filledIconBox = [filledIcon?.tagName, filledIcon?.className]
    filled.unmount()

    // A direct visit: no row left an entry for this page.
    navigation.pathname = "/earn/assets/handoff-direct-visit"
    const empty = render(<RouteContentSkeleton />)
    expect(frameClasses(empty.container)).toEqual(filledClasses)
    expect(filledClasses.every(([, className]) => className !== null)).toBe(true)
    expect(filledTitle).toBe(HERO_TITLE_CLASS)
    // Before the title is known the bar's box is not a heading (one h1 per page), but it is the same box.
    expect(empty.container.querySelector("h1")).toBeNull()
    // Its box adds the 8px bottom margin globals.css gives the page's h1.
    expect(empty.container.querySelector("[data-shell-title]")?.className).toBe(`${HERO_TITLE_CLASS} mb-2`)
    // The figure's text box is the same span with or without the figure in it, so its line is the same height.
    expect(filledFigure).toBe(HERO_FIGURE_CLASS)
    expect(empty.container.querySelector(`[data-frame="chart-card"] span[class="${HERO_FIGURE_CLASS}"]`)).not.toBeNull()
    // The icon is the page's inline 48px box either way: in a block box the cell was 48px, the page's 53.6px (its
    // inline box sits on the cell's text line), and the icon moved 2.8px when the page came in (T3, direct visits).
    const icon = empty.container.querySelector('[data-frame="icons"]')?.firstElementChild
    expect([icon?.tagName, icon?.className]).toEqual(filledIconBox)
    expect(icon?.className).toBe(HERO_AVATAR_CLASS)
    expect(icon?.firstElementChild?.className).toMatch(/\bsize-12\b/)
  })
})

function HereHero({ target }: { target: Omit<MorphTarget, "href"> }) {
  useHereMorphTarget(target)
  return null
}

// T4 (3 Dec 2026): the shell draws the page's own chips, which the page hands over on its visit (a row has none).
describe("the identity chips in the hand-over", () => {
  it("draws the page's chips in the shell of a later visit, after a row press", () => {
    const href = "/earn/assets/handoff-chips"
    navigation.pathname = href
    const page = render(
      <HereHero
        target={{
          title: "Euro Coin",
          subtitle: "EURC",
          icons: [{ label: "EURC", url: "/icons/eurc.png" }],
          identity: { chainLabel: "Ethereum", venueLabel: "Earn", contract: null },
        }}
      />,
    )
    page.unmount()

    navigation.pathname = "/earn"
    const row = render(<Row target={{ ...GHO, href, title: "Euro Coin", subtitle: "EURC" }} testId="row" />)
    fireEvent.pointerDown(screen.getByTestId("row"))
    row.unmount()

    navigation.pathname = href
    const { getByTestId } = render(<RouteContentSkeleton />)
    const shell = getByTestId("lend-market-detail-skeleton")
    expect(shell.querySelector('[data-testid="detail-contract-line-skeleton"]')).toBeNull()
    const chips = shell.querySelector('[data-testid="detail-identity-row"]')
    expect(chips).not.toBeNull()
    expect(chips?.textContent).toContain("Earn")
  })
})

function NameProbe({ partKey, testId, on }: { partKey: string; testId: string; on?: boolean }) {
  const name = useMorphPartName(partKey, "title", on)
  return <span data-testid={testId} data-name={name ?? ""} />
}

function ListRow({ href }: { href: string }) {
  const morph = useMorphSource({ href, title: "Euro Coin", icons: [{ label: "EURC" }] })
  return (
    <button type="button" data-testid="list-row" {...morph.handlers}>
      <NameProbe partKey={morph.morphKey} testId="row-title" on={morph.on} />
    </button>
  )
}

// T4: the reverse morph needs the detail hero and its list row both named when going back. The hand-over (keyed cache,
// click capture) must leave that as it was.
describe("the morph back into the list row", () => {
  it("names the detail hero and the pressed row once the arrival has landed", () => {
    const href = "/earn/assets/morph-back"
    const key = morphKey(href)
    navigation.pathname = "/earn"
    const list = render(<ListRow href={href} />)
    fireEvent.pointerDown(screen.getByTestId("list-row"))
    fireEvent.click(screen.getByTestId("list-row"))

    navigation.pathname = href
    const detail = render(
      <MorphHandoff>
        <NameProbe partKey={key} testId="shell-title" />
      </MorphHandoff>,
    )
    detail.rerender(<NameProbe partKey={key} testId="hero-title" />)
    expect(screen.getByTestId("hero-title").dataset.name).toBe(`morph-title-${key}`)

    navigation.pathname = "/earn"
    list.rerender(<ListRow href={href} />)
    expect(screen.getByTestId("row-title").dataset.name).toBe(`morph-title-${key}`)
  })
})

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

  it("makes the whole title row, title and symbol, the one title part", () => {
    navigation.pathname = "/earn"
    const href = "/earn/assets/handoff-title-row"
    const row = render(<Row target={{ ...GHO, href }} testId="row" />)
    fireEvent.pointerDown(screen.getByTestId("row"))
    row.unmount()
    navigation.pathname = href
    const { getByTestId } = render(<RouteContentSkeleton />)
    const titleRow = getByTestId("lend-market-detail-skeleton").querySelector('[data-frame="title"]')
    expect(titleRow?.querySelector("h1")?.textContent).toBe("Gho Token")
    expect(titleRow?.textContent).toContain("GHO")
  })
})

// C33 (Josue, 7 Dec 2026): the shell's main button is the loading panel's first frame (A13), never an empty brand bar:
// the grey disabled button with the words the form opens on ("Enter amount", S7-103: the waiting form shows them too,
// so the button never reads one thing then another), or the brand access button for a viewer who can't transact yet.
describe("the shell's main button", () => {
  const shellButton = (access: TransactAccess) => {
    navigation.pathname = "/earn/assets/handoff-button"
    const { getByTestId } = render(
      <TransactAccessContext.Provider value={access}>
        <RouteContentSkeleton />
      </TransactAccessContext.Provider>,
    )
    return getByTestId("detail-sidebar-skeleton").querySelector<HTMLElement>('[data-testid="action-footer-primary"]')!
  }

  it("is the grey disabled button with the form's opening words, not clickable", () => {
    const button = shellButton("ready")
    // The shared main button's blocked state: a real disabled button, so a press does nothing.
    expect(button).toBeDisabled()
    expect(button.className).toMatch(/(^|\s)bg-field-bottom(\s|$)/)
    expect(button).toHaveTextContent(/^Enter amount$/)
  })

  it("is the brand access button for a guest, as the panel's", () => {
    const button = shellButton("guest")
    expect(button.className).not.toMatch(/(^|\s)bg-field-bottom(\s|$)/)
    expect(button).toHaveTextContent("Connect wallet")
  })
})

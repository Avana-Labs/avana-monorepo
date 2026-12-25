import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { TransactAccessContext } from "@/app/lib/transact-access"
import { primaryCtaClass, secondaryCtaClass } from "@/app/components/action-page/action-cta"

const navigation = vi.hoisted(() => ({ pathname: "/earn/assets/gho" }))

vi.mock("next/navigation", () => ({
  usePathname: () => navigation.pathname,
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (key: string) => key, language: "en" }),
}))

import { RouteContentSkeleton } from "@/app/components/loading-states"
import LendLoading from "@/app/earn/assets/[marketId]/loading"
import PoolLoading from "@/app/borrow/collateral/[marketId]/loading"
import AssetLoading from "@/app/borrow/assets/[assetId]/loading"
import LoopLoading from "@/app/loop/markets/[marketId]/loading"
import { DETAIL_MOBILE_BARS, DetailMobileActions, DetailPageFrame, type DetailProduct } from "../DetailPageFrame"

afterEach(cleanup)

// A detail page's loading shell is a pixel copy of the page, with nothing moving when the page
// replaces it. The pages and the shell draw one frame (DetailPageFrame) and one phone action bar (DetailMobileActions);
// these tests pin that both use them the same way.

/** webapp/, where the page clients' paths start. */
const WEBAPP = resolve(__dirname, "../../../../..")

const PAGES: ReadonlyArray<{ product: DetailProduct; path: string; source: string; testId: string }> = [
  {
    product: "lend",
    path: "/earn/assets/gho",
    source: "app/earn/assets/[marketId]/market-detail-client.tsx",
    testId: "lend-market-detail-skeleton",
  },
  {
    product: "pool",
    path: "/borrow/collateral/weth-usdt",
    source: "app/borrow/collateral/[marketId]/pool-detail-client.tsx",
    testId: "borrow-pool-detail-skeleton",
  },
  {
    product: "asset",
    path: "/borrow/assets/usdc",
    source: "app/borrow/assets/[assetId]/asset-detail-client.tsx",
    testId: "borrow-asset-detail-skeleton",
  },
  {
    product: "loop",
    path: "/loop/markets/eth-usdt--usdt",
    source: "app/loop/markets/[marketId]/market-detail-client.tsx",
    testId: "loop-market-detail-skeleton",
  },
]

/** The frame's boxes, from its root down to the three cells and the sidebar's wrapper. */
function frameBoxes(root: Element) {
  const main = root.querySelector("main")!
  const width = main.firstElementChild!.firstElementChild!
  const [crumbRow, grid] = Array.from(width.children)
  const nav = crumbRow!.querySelector("nav")!
  const crumbLinks = crumbRow!.querySelector('[data-frame="crumb-links"]')
  const [identity, content, sidebar] = Array.from(grid!.children)
  return {
    root: root.className,
    main: main.className,
    container: main.firstElementChild!.className,
    width: width.className,
    crumbRow: crumbRow!.className,
    nav: nav.className,
    crumb: [nav.children[0]!.className, nav.children[0]!.textContent],
    separator: nav.children[1]!.className,
    name: nav.children[2]!.className,
    // Below lg the round links end the back row; the shell's slot is the page's.
    crumbLinks: crumbLinks?.className ?? null,
    grid: grid!.className,
    identity: identity!.className,
    content: content!.className,
    sidebar: [sidebar!.tagName, sidebar!.className],
    sidebarWrapper: sidebar!.firstElementChild!.className,
    // The aside itself sticks under the header (a sticky box inside a start-aligned aside never moved).
    sticky: sidebar!.className.includes("lg:sticky"),
    bar: root.querySelector('[data-frame="mobile-bar"]')?.className ?? null,
  }
}

/** The frame a page client draws, from the props its source passes (the clients' sessions stay out of the test). */
function pageFrameFromSource(product: DetailProduct, source: string) {
  const code = readFileSync(resolve(WEBAPP, source), "utf8").replace(/\r\n/g, "\n")
  const frame = code.slice(code.indexOf("<DetailPageFrame"), code.indexOf("</DetailPageFrame>"))
  expect(frame, `${source} draws DetailPageFrame`).not.toBe("")
  // The pool's bar sits in a fragment with its Increase dialog, one level deeper.
  expect(frame).toMatch(new RegExp(`<DetailMobileActions\\n\\s+product="${product}"`))
  const rootClassName = /rootClassName="([^"]+)"/.exec(frame)?.[1]
  const crumbLabel = /crumbLabel=\{t\("([^"]+)"\)\}/.exec(frame)?.[1]
  const crumbHref = /crumbHref="([^"]+)"/.exec(frame)?.[1]
  // Every page puts its round links on the back row below lg.
  expect(frame).toMatch(/crumbLinks=\{<\w+HeroLinks detail=\{detail\} \/>\}/)
  expect(crumbLabel, `${source}: crumb label`).toBeTruthy()
  expect(crumbHref, `${source}: crumb link`).toBeTruthy()
  return render(
    <DetailPageFrame
      rootClassName={rootClassName}
      crumbLabel={crumbLabel}
      crumbHref={crumbHref}
      name="Name"
      identity={<div />}
      crumbLinks={<span />}
      sidebar={<div />}
      stickySidebar={!/stickySidebar=\{false\}/.test(frame)}
      mobileBar={<DetailMobileActions product={product} href={() => "/actions"} />}
    >
      <div />
    </DetailPageFrame>,
  ).container.firstElementChild!
}

describe("detail page frame", () => {
  it.each(PAGES)("$product: the shell draws the page's frame box for box", ({ product, path, source, testId }) => {
    const page = frameBoxes(pageFrameFromSource(product, source))
    cleanup()

    navigation.pathname = path
    const { getByTestId } = render(<RouteContentSkeleton />)
    const shellRoot = getByTestId(testId).parentElement!
    const shell = frameBoxes(shellRoot)

    expect(shell).toEqual(page)
    // The crumb is a link on the page and the same box without one in the shell.
    expect(shellRoot.querySelector("nav")!.firstElementChild!.tagName).toBe("SPAN")
  })

  it.each([
    ["lend", LendLoading, "lend-market-detail-skeleton"],
    ["pool", PoolLoading, "borrow-pool-detail-skeleton"],
    ["asset", AssetLoading, "borrow-asset-detail-skeleton"],
    ["loop", LoopLoading, "loop-market-detail-skeleton"],
  ] as const)("the %s route's loading.tsx draws its own page's shell", (_, Loading, testId) => {
    // Whatever the path reads (the morph key only), the route names its product.
    navigation.pathname = "/"
    const { getByTestId } = render(<Loading />)
    expect(getByTestId(testId)).toBeTruthy()
  })

  it("keeps the frame's own boxes: the page's paddings, width, breadcrumb line and two columns", () => {
    const root = render(
      <DetailPageFrame crumbLabel="Earn" crumbHref="/earn" name="Gho Token" identity={<div />} sidebar={<div />}>
        <div />
      </DetailPageFrame>,
    ).container.firstElementChild!
    expect(frameBoxes(root)).toEqual({
      root: "bg-background",
      // Clipped sideways so an edge icon's touch area never slides a phone's page; clip keeps the sticky aside.
      main: "overflow-x-clip pb-24 pt-6 md:pb-12 md:pt-10",
      container: "container mx-auto px-4",
      width: "mx-auto max-w-[1120px]",
      crumbRow: "mb-4 flex items-center justify-between gap-3",
      nav: "flex min-w-0 items-center gap-1.5 text-[15px] text-muted-foreground md:text-[16px]",
      crumb: ["tap-area-y relative inline-flex items-center transition-colors [--tap-min:32px] hover:text-foreground", "Earn"],
      // A phone's breadcrumb is only the back link ("‹ Earn"); the separator and the name are from sm up.
      separator: "font-normal text-muted-foreground max-sm:hidden",
      // A long name truncates.
      name: "min-w-0 truncate font-normal text-foreground max-sm:hidden",
      crumbLinks: null,
      grid: "grid lg:grid-cols-[minmax(0,1fr)_360px] lg:grid-rows-[auto_1fr] lg:gap-x-20",
      identity: "min-w-0 border-b border-border pb-5 lg:col-start-1 lg:row-start-1",
      content: "min-w-0 lg:col-start-1 lg:row-start-2",
      sidebar: ["ASIDE", "hidden lg:col-start-2 lg:row-start-2 lg:block lg:self-start lg:sticky lg:top-[112px] lg:max-h-[calc(100dvh-176px)] lg:overflow-y-auto lg:[scrollbar-width:thin]"],
      sidebarWrapper: "",
      sticky: true,
      bar: null,
    })
    expect(root.querySelector("nav a")?.getAttribute("href")).toBe("/earn")
    // The back chevron is a phone's only.
    expect(root.querySelector("nav a svg")?.getAttribute("class")).toContain("sm:hidden")
  })
})

// At 1024×768 a Remove review in the sidebar ran 75px past the window, its button out of reach; the sidebar is
// never taller than the screen under the sticky top and above the 48px footer bar, and never wider than its column.
describe("detail sidebar at 1024px", () => {
  const px = (value: string | undefined) => Number(/(\d+)px/.exec(value ?? "")?.[1] ?? Number.NaN)

  it("fits the screen: its column and gap inside the page's width, its height under the sticky top and over the footer", () => {
    const root = render(
      <DetailPageFrame crumbLabel="Earn" crumbHref="/earn" name="Gho Token" identity={<div />} sidebar={<div />} stickySidebar>
        <div />
      </DetailPageFrame>,
    ).container.firstElementChild!
    const boxes = frameBoxes(root)
    const [tag, sidebarClass] = boxes.sidebar
    expect(tag).toBe("ASIDE")
    const sidebar = sidebarClass!.split(" ")

    // Width: the main column may shrink to nothing (minmax(0,1fr)), so a wide table never pushes the 360px sidebar
    // off the right edge; at 1024 the container's 16px sides, the 80px gap and the sidebar leave the main 552px.
    const columns = /lg:grid-cols-\[minmax\(0,1fr\)_(\d+)px\]/.exec(boxes.grid)
    expect(columns, "the main column is minmax(0,1fr)").not.toBeNull()
    const sidebarWidth = Number(columns![1])
    const gap = Number(/lg:gap-x-(\d+)/.exec(boxes.grid)![1]) * 4
    const sides = Number(/\bpx-(\d+)\b/.exec(boxes.container)![1]) * 4 * 2
    expect(1024 - sides - gap - sidebarWidth).toBeGreaterThanOrEqual(480)
    expect(boxes.content.split(" ")).toContain("min-w-0")
    // The sidebar's own wrapper adds no width of its own.
    expect(boxes.sidebarWrapper).toBe("")

    // Height: pinned at its sticky top, never past the screen's bottom less the 48px footer bar; what is left scrolls
    // inside it (the review folds to fit first).
    const top = px(sidebar.find((name) => name.startsWith("lg:top-")))
    const maxHeight = /^lg:max-h-\[calc\(100dvh-(\d+)px\)\]$/.exec(sidebar.find((name) => name.startsWith("lg:max-h-")) ?? "")
    expect(maxHeight, "the sidebar has a screen-high cap").not.toBeNull()
    expect(Number(maxHeight![1])).toBeGreaterThanOrEqual(top + 48)
    expect(sidebar).toEqual(expect.arrayContaining(["lg:sticky", "lg:overflow-y-auto"]))
    // The wheel over the card reaches the page: overscroll-contain held it in the card even with nothing to scroll.
    expect(sidebar).not.toContain("lg:overscroll-contain")
    // At 1024×768 that is a box of at most 592px, its bottom 16px over the footer bar.
    expect(768 - Number(maxHeight![1])).toBe(592)
    expect(top + 768 - Number(maxHeight![1])).toBe(768 - 48 - 16)
  })

  it("keeps a short page's sidebar unpinned and uncapped", () => {
    const root = render(
      <DetailPageFrame crumbLabel="Earn" crumbHref="/earn" name="Gho Token" identity={<div />} sidebar={<div />} stickySidebar={false}>
        <div />
      </DetailPageFrame>,
    ).container.firstElementChild!
    const sidebar = frameBoxes(root).sidebar[1]!.split(" ")
    expect(sidebar.some((name) => name.startsWith("lg:max-h-") || name === "lg:sticky")).toBe(false)
  })
})

describe("detail round links on phones", () => {
  /** The shell's frame root for a detail path (the shell draws the page's frame, so the frame test covers the page). */
  const shellRoot = (path: string, testId: string) => {
    navigation.pathname = path
    return render(<RouteContentSkeleton />).getByTestId(testId).parentElement!
  }
  const classes = (element: Element | null) => element?.className.split(" ") ?? []

  // Website, X and share are a desktop thing; phones and tablets show none, on any detail page.
  it.each([
    ["/borrow/collateral/weth-usdt", "borrow-pool-detail-skeleton"],
    ["/earn/assets/gho", "lend-market-detail-skeleton"],
    ["/borrow/assets/usdc", "borrow-asset-detail-skeleton"],
    ["/loop/markets/eth-usdt--usdt", "loop-market-detail-skeleton"],
  ])("%s keeps its round links in the identity row from lg and on the back row below it (C40)", (path, testId) => {
    const root = shellRoot(path, testId)
    expect(classes(root.querySelector('[data-frame="links"]'))).toEqual(expect.arrayContaining(["hidden", "lg:flex"]))
    const crumbLinks = root.querySelector('[data-frame="crumb-links"]')
    expect(classes(crumbLinks)).toEqual(expect.arrayContaining(["lg:hidden"]))
    // The page's three links: drawn as the page's when the route tells them (token pages, Loop), else three slots
    // (a Borrow pool whose venue no row named yet).
    expect(crumbLinks?.querySelectorAll('[data-testid^="hero-link-"]')).toHaveLength(3)
    if (!path.startsWith("/borrow/collateral/")) {
      expect(crumbLinks?.querySelectorAll('[data-testid="hero-link-slot"]')).toHaveLength(0)
    }
  })
})

describe("detail phone action bar", () => {
  it.each(PAGES)("$product: the shell's bar is the page's, buttons without links", ({ product }) => {
    const page = render(<DetailMobileActions product={product} href={(kind) => `/actions/${kind}`} />).container
      .firstElementChild!
    const shell = render(<DetailMobileActions product={product} />).container.firstElementChild!

    expect(shell.className).toBe(page.className)
    const pageButtons = Array.from(page.children)
    const shellButtons = Array.from(shell.children)
    // Two buttons, the main action a link and the other a link too, or Manage (a button opening its sheet).
    const manage = DETAIL_MOBILE_BARS[product].more.length > 1
    expect(pageButtons.map((button) => button.tagName)).toEqual(["A", manage ? "BUTTON" : "A"])
    expect(shellButtons.map((button) => button.tagName)).toEqual(["SPAN", "SPAN"])
    expect(shellButtons.map((button) => [button.className, button.textContent])).toEqual(
      pageButtons.map((button) => [button.className, button.textContent]),
    )
    expect(shellButtons.map((button) => button.textContent)).toEqual([
      DETAIL_MOBILE_BARS[product].main.label,
      manage ? "Manage" : DETAIL_MOBILE_BARS[product].more[0].label,
    ])
    // Every button is the compact CTA, one 48px row (the bar's height does not depend on its labels).
    for (const button of shellButtons) expect(button.className).toMatch(/\bh-12\b/)
  })

  it("draws the guest's one access button in the shell as on the page", () => {
    const bar = (href?: (kind: string) => string) =>
      render(
        <TransactAccessContext.Provider value="guest">
          <DetailMobileActions product="loop" href={href} />
        </TransactAccessContext.Provider>,
      ).container.firstElementChild!
    const page = bar((kind) => actionPagePath("loop", kind as "loop"))
    const shell = bar()
    expect(
      within(shell as HTMLElement)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["Get Started"])
    expect(shell.className).toBe(page.className)
    expect(shell.innerHTML).toBe(page.innerHTML)
  })

  // Never three or four buttons on a phone. The main action stays in brand on the left; two or
  // more other actions (Loop's Deleverage and Close, the pool's Remove, Collect and Increase) go behind Manage.
  it("keeps two buttons, the rest in the Manage sheet, the pool's Increase among them", async () => {
    const onIncrease = vi.fn()
    const bar = render(
      <DetailMobileActions
        product="pool"
        href={(kind) => actionPagePath("borrow", kind)}
        more={[{ key: "increase", label: "Increase", onSelect: onIncrease }]}
      />,
    ).container.firstElementChild!
    expect(bar.className).toMatch(/\bgrid grid-cols-2 gap-3$/)
    expect(Array.from(bar.children).map((button) => button.textContent)).toEqual(["Pledge", "Manage"])
    // The main action is the brand CTA, Manage the outlined one.
    expect(bar.children[0]!.className).toBe(
      primaryCtaClass({ size: "compact", className: "gap-2.5 font-normal [&_svg]:size-5" }),
    )
    expect(bar.children[1]!.className).toBe(
      secondaryCtaClass({ size: "compact", className: "gap-2.5 font-normal [&_svg]:size-5" }),
    )

    fireEvent.click(within(bar as HTMLElement).getByRole("button", { name: "Manage" }))
    const sheet = await screen.findByTestId("manage-sheet-actions")
    expect(
      within(sheet)
        .getAllByRole("link")
        .map((link) => [link.textContent, link.getAttribute("href")]),
    ).toEqual([
      ["Remove", "/actions/remove"],
      ["Collect", "/actions/collect"],
    ])
    fireEvent.click(within(sheet).getByRole("button", { name: "Increase" }))
    expect(onIncrease).toHaveBeenCalledTimes(1)
  })

  it("shows a page's one other action directly, without Manage", () => {
    const bar = render(<DetailMobileActions product="lend" href={(kind) => actionPagePath("lend", kind)} />).container
      .firstElementChild!
    expect(Array.from(bar.children).map((button) => button.textContent)).toEqual(["Deposit", "Withdraw"])
  })
})

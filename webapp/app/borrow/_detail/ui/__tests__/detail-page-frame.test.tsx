import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { cleanup, render, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { TransactAccessContext } from "@/app/lib/transact-access"

const navigation = vi.hoisted(() => ({ pathname: "/lend/markets/gho" }))

vi.mock("next/navigation", () => ({
  usePathname: () => navigation.pathname,
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (key: string) => key, language: "en" }),
}))

import { RouteContentSkeleton } from "@/app/components/loading-states"
import LendLoading from "@/app/lend/markets/[marketId]/loading"
import PoolLoading from "@/app/borrow/markets/[marketId]/loading"
import AssetLoading from "@/app/borrow/assets/[assetId]/loading"
import LoopLoading from "@/app/loop/markets/[marketId]/loading"
import {
  DETAIL_MOBILE_BARS,
  DetailMobileActions,
  DetailPageFrame,
  type DetailProduct,
} from "../DetailPageFrame"

afterEach(cleanup)

// T1 (3 Dec 2026): a detail page's loading shell is a pixel copy of the page, with nothing moving when the page
// replaces it. The pages and the shell draw one frame (DetailPageFrame) and one phone action bar (DetailMobileActions);
// these tests pin that both use them the same way.

/** webapp/, where the page clients' paths start. */
const WEBAPP = resolve(__dirname, "../../../../..")

const PAGES: ReadonlyArray<{ product: DetailProduct; path: string; source: string; testId: string }> = [
  {
    product: "lend",
    path: "/lend/markets/gho",
    source: "app/lend/markets/[marketId]/market-detail-client.tsx",
    testId: "lend-market-detail-skeleton",
  },
  {
    product: "pool",
    path: "/borrow/markets/weth-usdt",
    source: "app/borrow/markets/[marketId]/pool-detail-client.tsx",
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
    // The round links a page shows on phones at the end of the breadcrumb row (the Borrow pool page's).
    crumbLinks: crumbLinks?.className ?? null,
    grid: grid!.className,
    identity: identity!.className,
    content: content!.className,
    sidebar: [sidebar!.tagName, sidebar!.className],
    sidebarWrapper: sidebar!.firstElementChild!.className,
    sticky: sidebar!.firstElementChild!.firstElementChild?.className.includes("sticky") ?? false,
    bar: root.querySelector('[data-frame="mobile-bar"]')?.className ?? null,
  }
}

/** The frame a page client draws, from the props its source passes (the clients' sessions stay out of the test). */
function pageFrameFromSource(product: DetailProduct, source: string) {
  const code = readFileSync(resolve(WEBAPP, source), "utf8").replace(/\r\n/g, "\n")
  const frame = code.slice(code.indexOf("<DetailPageFrame"), code.indexOf("</DetailPageFrame>"))
  expect(frame, `${source} draws DetailPageFrame`).not.toBe("")
  expect(frame).toContain(`<DetailMobileActions\n          product="${product}"`)
  const rootClassName = /rootClassName="([^"]+)"/.exec(frame)?.[1]
  const crumbLabel = /crumbLabel=\{t\("([^"]+)"\)\}/.exec(frame)?.[1]
  const crumbHref = /crumbHref="([^"]+)"/.exec(frame)?.[1]
  const crumbLinks = /\n\s+crumbLinks=\{/.test(frame)
  expect(crumbLabel, `${source}: crumb label`).toBeTruthy()
  expect(crumbHref, `${source}: crumb link`).toBeTruthy()
  return render(
    <DetailPageFrame
      rootClassName={rootClassName}
      crumbLabel={crumbLabel}
      crumbHref={crumbHref}
      name="Name"
      crumbLinks={crumbLinks ? <span /> : undefined}
      identity={<div />}
      sidebar={<div />}
      stickySidebar={/\n\s+stickySidebar\n/.test(frame)}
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
      <DetailPageFrame crumbLabel="Earn" crumbHref="/lend" name="Gho Token" identity={<div />} sidebar={<div />}>
        <div />
      </DetailPageFrame>,
    ).container.firstElementChild!
    expect(frameBoxes(root)).toEqual({
      root: "bg-background",
      main: "pb-24 pt-6 md:pb-12 md:pt-10",
      container: "container mx-auto px-4",
      width: "mx-auto max-w-[1120px]",
      crumbRow: "mb-4 flex items-center justify-between gap-3",
      nav: "flex min-w-0 items-center gap-1.5 text-[15px] text-muted-foreground md:text-[16px]",
      crumb: ["transition-colors hover:text-foreground", "Earn"],
      separator: "font-normal text-muted-foreground",
      // A long name truncates, so a page's round links still fit at the end of the row.
      name: "min-w-0 truncate font-normal text-foreground",
      crumbLinks: null,
      grid: "grid lg:grid-cols-[minmax(0,1fr)_360px] lg:grid-rows-[auto_1fr] lg:gap-x-20",
      identity: "min-w-0 border-b border-border pb-5 lg:col-span-2",
      content: "min-w-0 lg:col-start-1 lg:row-start-2",
      sidebar: ["ASIDE", "hidden lg:col-start-2 lg:row-start-2 lg:block lg:self-start"],
      sidebarWrapper: "",
      sticky: false,
      bar: null,
    })
    expect(root.querySelector("nav a")?.getAttribute("href")).toBe("/lend")
  })
})

describe("detail round links on phones", () => {
  /** The shell's frame root for a detail path (the shell draws the page's frame, so the frame test covers the page). */
  const shellRoot = (path: string, testId: string) => {
    navigation.pathname = path
    return render(<RouteContentSkeleton />).getByTestId(testId).parentElement!
  }
  const classes = (element: Element | null) => element?.className.split(" ") ?? []

  it("draws the Borrow pool page's address chips under the title below sm and at the identity row's end from sm", () => {
    // D6 QA on a814c4d0: at 375px the chips on the breadcrumb row covered the breadcrumb, so they take a row under the
    // title, wrapping from the left, never on the breadcrumb row.
    const root = shellRoot("/borrow/markets/weth-usdt", "borrow-pool-detail-skeleton")
    expect(root.querySelector('[data-frame="crumb-links"]')).toBeNull()
    const row = root.querySelector('[data-frame="links-row"]')
    expect(classes(row)).toEqual(expect.arrayContaining(["sm:hidden", "empty:hidden"]))
    // The shell draws chip-sized bars where the page's address chips go (D6), never the old round buttons.
    expect(row!.querySelector('[data-testid="hero-address-chips-placeholder"]')).not.toBeNull()
    expect(row!.querySelectorAll("button")).toHaveLength(0)
    // The identity row keeps them from `sm` up, so a phone shows one set and a wider screen the other.
    expect(classes(root.querySelector('[data-frame="links"]'))).toEqual(expect.arrayContaining(["hidden", "sm:flex"]))
  })

  it.each([
    ["/lend/markets/gho", "lend-market-detail-skeleton"],
    ["/borrow/assets/usdc", "borrow-asset-detail-skeleton"],
    ["/loop/markets/eth-usdt--usdt", "loop-market-detail-skeleton"],
  ])("%s shows its address chips at the row's end from lg and under the title below lg", (path, testId) => {
    // D6 QA on a814c4d0: below lg these pages showed their addresses nowhere.
    const root = shellRoot(path, testId)
    expect(root.querySelector('[data-frame="crumb-links"]')).toBeNull()
    expect(classes(root.querySelector('[data-frame="links"]'))).toEqual(expect.arrayContaining(["hidden", "lg:flex"]))
    expect(classes(root.querySelector('[data-frame="links-row"]'))).toEqual(expect.arrayContaining(["lg:hidden"]))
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
    expect(pageButtons.map((button) => button.tagName)).toEqual(pageButtons.map(() => "A"))
    expect(shellButtons.map((button) => button.tagName)).toEqual(shellButtons.map(() => "SPAN"))
    expect(shellButtons.map((button) => [button.className, button.textContent])).toEqual(
      pageButtons.map((button) => [button.className, button.textContent]),
    )
    expect(shellButtons.map((button) => button.textContent)).toEqual(
      DETAIL_MOBILE_BARS[product].actions.map((action) => action.label),
    )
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
    const page = bar((kind) => `/actions/loop/${kind}`)
    const shell = bar()
    expect(within(shell as HTMLElement).getAllByRole("link").map((link) => link.textContent)).toEqual([
      "Enter the testnet",
    ])
    expect(shell.className).toBe(page.className)
    expect(shell.innerHTML).toBe(page.innerHTML)
  })

  it("gives the pool's Increase a column of its own", () => {
    const bar = render(<DetailMobileActions product="pool" href={() => "/actions"} extra={<button type="button" />} />)
      .container.firstElementChild!
    expect(bar.className).toMatch(/\bgrid grid-cols-4 gap-2 sm:gap-3$/)
    expect(bar.children).toHaveLength(4)
  })
})

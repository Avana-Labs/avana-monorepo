// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react"
import { hydrateRoot } from "react-dom/client"
import { renderToString } from "react-dom/server"
import { afterEach, describe, expect, it, vi } from "vitest"

const seen = vi.hoisted(() => ({ props: [] as Record<string, unknown>[] }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() }) }))
vi.mock("@/app/components/action-page/action-page-client", () => ({
  ActionPageClient: (props: Record<string, unknown>) => {
    seen.props.push(props)
    return <div data-testid="action-form">{String(props.initialMarketId ?? "")}</div>
  },
}))

import { ReadableActionPage } from "../readable-action-page"
import { actionLinkState, resetActionLinksForTests } from "@/app/lib/action-system/action-links"
import { actionPagePath } from "@/app/lib/action-system/contracts"

afterEach(() => {
  cleanup()
  seen.props = []
  resetActionLinksForTests()
  window.sessionStorage.clear()
})

const last = () => seen.props.at(-1)!

describe("an action page at its readable address", () => {
  it("opens the band its link named, and keeps the pool picked in the form for a reload", () => {
    const href = actionPagePath("borrow", "supply", { market: "sepolia-market-3-118" })
    render(<ReadableActionPage product="borrow" kind="supply" href={href} moves={{}} initialMarketId="sepolia-market-3-15" />)
    expect(last().initialMarketId).toBe("sepolia-market-3-118")
    act(() => (last().onMarketChange as (id: string) => void)("sepolia-market-3-16"))
    // A reload: this tab's links are gone, the kept one is read.
    resetActionLinksForTests()
    expect(actionLinkState(href)?.market).toBe("sepolia-market-3-16")
  })

  it("asks which position when an ordinal opens without its link, never opening the first under it", () => {
    render(<ReadableActionPage product="loop" kind="close" href="/loop/usdc-weth/close/2" moves={{}} initialMarketId="sepolia-market-3-39--gho" />)
    expect(last().initialMarketId).toBeUndefined()
    expect(last().initialPositionId).toBeUndefined()
  })

  it("draws no pool default before a reloaded position's link is read", async () => {
    const href = "/loop/usdc-weth/close"
    const page = <ReadableActionPage product="loop" kind="close" href={href} moves={{}} initialMarketId="sepolia-market-3-39--gho" />
    const html = renderToString(page)
    expect(html).toContain("action-link-reading")
    expect(html).not.toContain("action-form")
    window.sessionStorage.setItem(
      "avana.action-links",
      JSON.stringify({ [href]: { scope: null, state: { market: "sepolia-market-3-39--gho", position: "p-b" } } }),
    )
    const container = document.createElement("div")
    container.innerHTML = html
    document.body.appendChild(container)
    seen.props = []
    await act(async () => {
      hydrateRoot(container, page)
    })
    expect(seen.props.length).toBeGreaterThan(0)
    expect(seen.props.every((props) => props.initialPositionId === "p-b")).toBe(true)
    expect(screen.getByTestId("action-form")).toBeTruthy()
  })
})

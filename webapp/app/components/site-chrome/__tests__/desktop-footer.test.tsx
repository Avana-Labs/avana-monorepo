import { cleanup, render, screen } from "@testing-library/react"
import type { ComponentType } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const footer = vi.hoisted(() => ({ health: null as string | null, desktop: true, reads: 0, page: null as string | null }))

vi.mock("next/dynamic", async () => {
  const { Suspense, lazy } = await import("react")
  return {
    default: (loader: () => Promise<ComponentType<Record<string, unknown>>>) => {
      const Loaded = lazy(async () => ({ default: await loader() }))
      return function Dynamic(props: Record<string, unknown>) {
        return (
          <Suspense fallback={null}>
            <Loaded {...props} />
          </Suspense>
        )
      }
    },
  }
})
vi.mock("@/app/lib/site-health", async () => {
  const { useEffect } = await import("react")
  return {
    SiteHealthSource: ({ onChange }: { onChange: (health: string | null) => void }) => {
      useEffect(() => {
        footer.reads++
        onChange(footer.health)
      }, [onChange])
      return null
    },
  }
})
vi.mock("@/app/lib/use-media-query", () => ({ useMediaQuery: () => footer.desktop }))
vi.mock("@/app/lib/web3/schedule-idle", () => ({
  scheduleIdle: (callback: () => void) => {
    callback()
    return () => undefined
  },
}))

import { DesktopFooter } from "../desktop-footer"

beforeEach(() => {
  footer.health = null
  footer.desktop = true
  footer.reads = 0
  footer.page = null
  // status.avana.cc/index.json: Better Stack's feed, its state under data.attributes.aggregate_state.
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      footer.page ? new Response(JSON.stringify({ data: { attributes: { aggregate_state: footer.page } } })) : new Response("", { status: 503 }),
    ),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const status = () => screen.getByTestId("footer-status")
const dot = () => status().querySelector("span")

// Empty-states spec, section 5 (Josue, 2 Dec 2026): the footer's status follows the site's health.
describe("DesktopFooter status", () => {
  it("keeps the default look until the health is known", async () => {
    render(<DesktopFooter />)
    expect(status()).toHaveTextContent("Operational")
    expect(dot()).toHaveClass("bg-emerald-500")
    await vi.waitFor(() => expect(footer.reads).toBe(1))
    expect(status()).toHaveTextContent("Operational")
  })

  it.each([
    ["operational", "Operational", "bg-emerald-500"],
    ["degraded", "Degraded", "bg-amber-500"],
    ["outage", "Outage", "bg-danger"],
  ])("reads %s as %s", async (health, label, dotClass) => {
    footer.health = health
    render(<DesktopFooter />)
    await vi.waitFor(() => expect(status()).toHaveAttribute("data-health", health))
    expect(status()).toHaveTextContent(label)
    expect(dot()).toHaveClass(dotClass)
    expect(status()).toHaveAttribute("href", "https://status.avana.cc")
  })

  it.each([
    ["downtime", "operational", "outage"],
    ["degraded", "operational", "degraded"],
    ["operational", "outage", "outage"],
  ])("shows the worse of the status page (%s) and the app's own health (%s)", async (page, health, shown) => {
    footer.page = page
    footer.health = health
    render(<DesktopFooter />)
    await vi.waitFor(() => expect(status()).toHaveAttribute("data-health", shown))
    expect(fetch).toHaveBeenCalledWith("https://status.avana.cc/index.json", { cache: "no-store" })
  })

  it("never reads the health where the footer is hidden (below desktop)", async () => {
    footer.desktop = false
    footer.health = "outage"
    render(<DesktopFooter />)
    // Long enough for the lazy source to mount and report, as it does on desktop.
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(footer.reads).toBe(0)
    expect(fetch).not.toHaveBeenCalled()
    expect(status()).toHaveTextContent("Operational")
  })
})

// Josue, 2 Dec 2026: /audits is gone; "Learn more" opens the contract addresses on the docs site.
describe("DesktopFooter operator line", () => {
  it("says the contracts are open source and links to their addresses in a new tab", () => {
    // No health read: this test looks at the operator line only, so nothing loads after it ends.
    footer.desktop = false
    render(<DesktopFooter />)
    expect(screen.getByText("This site is operated by Avana Labs. Contracts are open source.")).toBeInTheDocument()
    const learnMore = screen.getByRole("link", { name: "Learn more" })
    expect(learnMore).toHaveAttribute("href", "https://www.avana.cc/developers/reference/addresses")
    expect(learnMore).toHaveAttribute("target", "_blank")
    expect(learnMore).toHaveAttribute("rel", "noopener noreferrer")
  })
})

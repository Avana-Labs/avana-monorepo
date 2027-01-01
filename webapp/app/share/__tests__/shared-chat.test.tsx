import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const query = vi.hoisted(() => vi.fn())
vi.mock("convex/browser", () => ({
  ConvexHttpClient: class {
    query = query
  },
}))
vi.mock("next/server", () => ({ connection: async () => undefined }))
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND")
  },
}))
// The unit tests' React has no server `cache` (nor `use`, which the app asks for by name).
vi.mock("react", async (load) => ({ use: undefined, ...(await load<typeof import("react")>()), cache: (fn: unknown) => fn }))
vi.mock("@/app/lib/i18n/server-title", () => ({ localizedTitle: async (title: string) => title }))
vi.mock("@/app/ask/components/ask-ai-price-chart-lazy", () => ({
  isPriceChartWidget: () => true,
  LazyAskAIPriceChart: () => <div data-testid="chart" />,
}))

import SharedChatPage, { generateMetadata } from "../[token]/page"

const TOKEN = "a".repeat(48)
const open = (token: string) => SharedChatPage({ params: Promise.resolve({ token }) })

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://example.convex.cloud")
  query.mockReset()
})
afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
})

describe("a shared chat's page", () => {
  it("shows every page of the chat to read, with nothing to press", async () => {
    query
      .mockResolvedValueOnce({ title: "LP fees", sharedAt: 1, cursor: "next", messages: [{ role: "user", text: "> as quoted\n\nWhat is a hub?", files: 1 }] })
      .mockResolvedValueOnce({
        title: "LP fees",
        sharedAt: 1,
        cursor: null,
        messages: [{ role: "assistant", text: "A pool of liquidity.\n→ What is a spoke?", cards: 1, charts: [{ type: "price_chart" }] }],
      })
    render(await open(TOKEN))
    expect(query.mock.calls.map(([, args]) => args.cursor)).toEqual([null, "next"])
    expect(screen.getByRole("heading", { name: "LP fees" })).toBeInTheDocument()
    expect(screen.getByText("What is a hub?")).toBeInTheDocument()
    expect(screen.getByText("as quoted")).toBeInTheDocument()
    expect(screen.getByText("A pool of liquidity.")).toBeInTheDocument()
    expect(screen.queryByText(/What is a spoke/)).not.toBeInTheDocument()
    expect(screen.getByTestId("chart")).toBeInTheDocument()
    expect(screen.getByText("Attached files are not shown.")).toBeInTheDocument()
    expect(screen.getByText("Cards are not shown in a shared chat.")).toBeInTheDocument()
    // Who said each, for a screen reader.
    expect(screen.getByTestId("shared-question")).toHaveTextContent(/^You/)
    expect(screen.getByTestId("shared-answer")).toHaveTextContent(/^Ask AI/)
    expect(screen.queryByRole("button")).not.toBeInTheDocument()
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument()
  })

  it("is the not-found page for a stopped, unknown or malformed link, and on a backend without links", async () => {
    query.mockResolvedValueOnce(null)
    await expect(open(TOKEN)).rejects.toThrow("NOT_FOUND")
    query.mockRejectedValueOnce(new Error("Could not find public function for 'askAIChats:shared'"))
    await expect(open(TOKEN)).rejects.toThrow("NOT_FOUND")
    query.mockClear()
    await expect(open("nope")).rejects.toThrow("NOT_FOUND")
    expect(query).not.toHaveBeenCalled()
  })

  it("is kept out of search engines, and its address and title out of other sites", async () => {
    query.mockResolvedValueOnce({ title: "LP fees", sharedAt: 1, cursor: null, messages: [] })
    expect(await generateMetadata({ params: Promise.resolve({ token: TOKEN }) })).toMatchObject({
      title: "Shared chat",
      robots: { index: false, follow: false },
      referrer: "no-referrer",
    })
  })

  it("titles a dead or malformed link as the not-found page", async () => {
    expect(await generateMetadata({ params: Promise.resolve({ token: "gho" }) })).toEqual({ title: "Page not found" })
    query.mockResolvedValueOnce(null)
    expect(await generateMetadata({ params: Promise.resolve({ token: TOKEN }) })).toEqual({ title: "Page not found" })
  })
})

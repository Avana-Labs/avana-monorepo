import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({
  rows: [] as unknown[] | undefined,
  markRead: vi.fn(),
}))

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock("@/app/components/display-preferences", () => ({ useAmountDisplayPreferences: () => ({ showDollarAmounts: true }) }))
vi.mock("@/app/lib/currency/use-currency", () => ({ useCurrency: () => ({ compact: (usd: number) => `$${usd}` }) }))
vi.mock("@/app/components/site-chrome/use-notification-feed", () => ({
  useNotificationFeed: () => ({
    wallet: "0x0000000000000000000000000000000000000a11",
    rows: state.rows,
    markRead: state.markRead,
    markAllRead: vi.fn(),
    clearAll: vi.fn(),
  }),
}))
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))

import { ForYouSection } from "../for-you"

function row(id: string, kind = "tx", read = false) {
  return { id, category: "earn", kind, title: `Title ${id}`, body: `Body ${id}`, href: `/${id}`, createdAt: 0, read }
}

const section = () => <ForYouSection borrowGroups={[]} loopRows={[]} rewards={undefined} />
const titles = () => screen.getAllByRole("article").map((card) => card.querySelector("h3")?.textContent)

beforeEach(() => {
  state.rows = [row("a"), row("b"), row("c"), row("d"), row("e", "tx", true)]
  state.markRead.mockClear()
})

afterEach(() => {
  cleanup()
  document.body.innerHTML = ""
})

// Josue (2 Dec 2026): For you shows three whole cards with the arrow on the right edge, made of the notifications.
describe("For you", () => {
  it("shows three whole unread notifications and pages on with the edge arrow", () => {
    render(section())
    expect(titles()).toEqual(["Title a", "Title b", "Title c"])
    expect(screen.queryByRole("button", { name: "Previous" })).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Next" }))
    expect(titles()).toEqual(["Title d"])
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Previous" }))
    expect(titles()).toEqual(["Title a", "Title b", "Title c"])
  })

  it("keeps its arrows on the cards' edges, not beside the title", () => {
    render(section())
    const heading = screen.getByRole("heading", { name: "For you" })
    expect(heading.parentElement?.querySelectorAll("button")).toHaveLength(1)
    expect(screen.getByRole("button", { name: "Next" }).className).toMatch(/absolute/)
  })

  it("marks a card's notifications read when it is dismissed", () => {
    state.rows = [row("h2", "health"), row("t1"), row("h1", "liquidation-risk")]
    render(section())
    expect(titles()).toEqual(["Title h2", "Title t1"])
    fireEvent.click(screen.getAllByRole("button", { name: "Dismiss" })[0])
    expect(state.markRead).toHaveBeenCalledWith(["h2", "h1"])
  })

  it("opens the notifications panel from Show more, and leaves an open panel open", () => {
    const opened = vi.fn()
    const trigger = document.createElement("button")
    trigger.setAttribute("data-header-trigger", "notifications")
    trigger.setAttribute("aria-expanded", "false")
    trigger.addEventListener("click", opened)
    document.body.appendChild(trigger)

    render(section())
    fireEvent.click(screen.getByRole("button", { name: "Show more" }))
    expect(opened).toHaveBeenCalledTimes(1)

    trigger.setAttribute("aria-expanded", "true")
    fireEvent.click(screen.getByRole("button", { name: "Show more" }))
    expect(opened).toHaveBeenCalledTimes(1)
  })

  it("is hidden when every notification is read", () => {
    state.rows = [row("a", "tx", true)]
    const { container } = render(section())
    expect(container.innerHTML).toBe("")
  })
})

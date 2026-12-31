import { cleanup, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

const router = vi.hoisted(() => ({ refresh: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => router }))

import { ActionLinkGate, RememberActionLink } from "../action-link-gate"

const go = (href: string) => window.history.replaceState(null, "", href)

afterEach(() => {
  cleanup()
  window.sessionStorage.clear()
  router.refresh.mockClear()
  go("/")
})

describe("an action page asked for from outside the app", () => {
  it("is the not-found page", async () => {
    go("/actions/deposit?market=gho&amount=999")
    render(<ActionLinkGate />)
    expect(await screen.findByText("Page not found")).toBeTruthy()
    expect(document.title).toBe("Page not found | Avana")
    expect(router.refresh).not.toHaveBeenCalled()
  })

  it("keeps its title when the action's title lands after it", async () => {
    go("/leverage/usdt-weth/open")
    if (!document.head.querySelector("title")) document.head.appendChild(document.createElement("title"))
    render(<ActionLinkGate />)
    expect(await screen.findByText("Page not found")).toBeTruthy()
    document.head.querySelector("title")!.textContent = "Loop | Avana"
    await waitFor(() => expect(document.title).toBe("Page not found | Avana"))
  })

  it("opens again on a reload of the address the app opened in this tab", () => {
    go("/actions/deposit?market=gho")
    render(<RememberActionLink />)
    cleanup()
    document.title = "Deposit | Avana"
    render(<ActionLinkGate />)
    expect(router.refresh).toHaveBeenCalledTimes(1)
    expect(screen.queryByText("Page not found")).toBeNull()
    expect(document.title).toBe("Deposit | Avana")
  })

  it("stays not found when the link changes anything, such as the amount", async () => {
    go("/actions/deposit?market=gho")
    render(<RememberActionLink />)
    cleanup()
    go("/actions/deposit?market=gho&amount=999")
    render(<ActionLinkGate />)
    expect(await screen.findByText("Page not found")).toBeTruthy()
    expect(router.refresh).not.toHaveBeenCalled()
  })

  it("reads a broken saved list as empty", async () => {
    window.sessionStorage.setItem("avana.opened-actions", "{not json")
    go("/actions/repay")
    render(<ActionLinkGate />)
    expect(await screen.findByText("Page not found")).toBeTruthy()
  })
})

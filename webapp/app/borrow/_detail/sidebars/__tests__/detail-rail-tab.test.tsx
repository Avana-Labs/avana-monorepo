import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { useSyncExternalStore } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/** The router's address, apart from the window's: it follows a history write as Next's patched `replaceState` does, and skips one whose state carries Next's own mark. */
const router = vi.hoisted(() => {
  const listeners = new Set<() => void>()
  return {
    href: "/",
    go(href: string) {
      this.href = href
      for (const listener of listeners) listener()
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
})
vi.mock("next/navigation", () => {
  const useHref = () => useSyncExternalStore(router.subscribe, () => router.href)
  return {
    usePathname: () => useHref().split("?")[0],
    useSearchParams: () => new URLSearchParams(useHref().split("?")[1] ?? ""),
  }
})

import { DetailRailFrame, LEND_TAB_ITEMS, LOOP_TAB_ITEMS, useDetailRailTab } from "../SidebarShell"

type Item = { id: string; label: string }
const NEXT_STATE = { __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: { tree: ["", {}] } }
const windowReplaceState = window.history.replaceState.bind(window.history)
/** Commits the router's address: at once, or when a test says so (Next commits it in a transition). */
let commit: (() => void) | null = null
let holdCommit = false

function open(href: string) {
  windowReplaceState(NEXT_STATE, "", href)
  act(() => router.go(href))
}

beforeEach(() => {
  holdCommit = false
  commit = null
  window.history.replaceState = (data, unused, url) => {
    if (data?.__NA) return windowReplaceState(data, unused, url)
    windowReplaceState({ ...data, ...NEXT_STATE }, unused, url)
    const href = `${window.location.pathname}${window.location.search}`
    commit = () => router.go(href)
    if (!holdCommit) commit()
  }
})
afterEach(() => {
  cleanup()
  window.history.replaceState = windowReplaceState
})

function Rail({ items }: { items: readonly Item[] }) {
  const [tab, setTab] = useDetailRailTab(items[0]!.id, items.map((item) => item.id))
  return (
    <DetailRailFrame items={items} tab={tab} onTabChange={setTab} ariaLabel="Actions">
      <p data-testid="form">{tab}</p>
    </DetailRailFrame>
  )
}

const press = (label: string) => fireEvent.click(screen.getByRole("tab", { name: label }))
const selected = () => screen.getAllByRole("tab", { selected: true }).map((tab) => tab.textContent)
const form = () => screen.getByTestId("form").textContent

describe("a detail page's tabs", () => {
  it.each([
    ["Earn", "/earn/sandbox/usdc", LEND_TAB_ITEMS],
    ["Leverage", "/leverage/sandbox/uniswap-v3-blue-chip/eth-usdt?borrow=usdt", LOOP_TAB_ITEMS],
  ])("%s: form, highlight and address agree from every tab to every other", (_name, base, items) => {
    const at = (tab: Item) => (tab === items[0] ? base : `${base}${base.includes("?") ? "&" : "?"}tab=${tab.id}`)
    for (const from of items) {
      for (const to of items) {
        open(at(from))
        const view = render(<Rail items={items} />)
        expect(form()).toBe(from.id)
        const entries = window.history.length
        press(to.label)
        expect(form()).toBe(to.id)
        expect(selected()).toEqual([to.label])
        expect(`${window.location.pathname}${window.location.search}`).toBe(at(to))
        expect(router.href).toBe(at(to))
        expect(window.history.length).toBe(entries)
        view.unmount()
      }
    }
  })

  it("shows the last of two quick picks before the router has either, and keeps it once the router does", () => {
    open("/earn/sandbox/usdc")
    render(<Rail items={LEND_TAB_ITEMS} />)
    holdCommit = true
    press("Withdraw")
    const first = commit!
    press("Swap")
    expect(form()).toBe("swap")
    act(first)
    expect(form()).toBe("swap")
    act(commit!)
    expect(form()).toBe("swap")
  })

  it("follows the address after a pick, when a link or Back changes it", () => {
    open("/earn/sandbox/usdc")
    render(<Rail items={LEND_TAB_ITEMS} />)
    press("Withdraw")
    press("Deposit")
    open("/earn/sandbox/usdc?tab=withdraw")
    expect(form()).toBe("withdraw")
    open("/earn/sandbox/usdc")
    expect(form()).toBe("deposit")
  })

  it("never carries a pick to the same pair's page with another debt", () => {
    open("/leverage/sandbox/uniswap-v3-blue-chip/eth-usdt?borrow=usdt")
    const view = render(<Rail items={LOOP_TAB_ITEMS} />)
    press("Close")
    view.unmount()
    open("/leverage/sandbox/uniswap-v3-blue-chip/eth-usdt?borrow=eth")
    render(<Rail items={LOOP_TAB_ITEMS} />)
    expect(form()).toBe("loop")
  })
})

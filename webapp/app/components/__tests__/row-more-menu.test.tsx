import { fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

const gate = vi.hoisted(() => {
  const state = { open: () => {}, ready: Promise.resolve() }
  state.ready = new Promise<void>((resolve) => (state.open = resolve))
  return state
})

vi.mock("../row-more-menu-panel", async () => {
  await gate.ready
  return { RowMoreMenuPanel: ({ label, defaultOpen }: { label: string; defaultOpen?: boolean }) => (
    <div role="menu" aria-label={label} data-open={String(defaultOpen)} />
  ) }
})

import { RowMoreMenu } from "../row-more-menu"

const items = [{ label: "Close", icon: "Close", href: "/actions/loop/close" }]

beforeEach(() => vi.clearAllMocks())

// S7-39: the first click swapped the button for a nameless one while the menu loaded.
describe("RowMoreMenu", () => {
  it("keeps its named button while the menu loads, then opens it from that first click", async () => {
    render(<RowMoreMenu items={items} label="More for ETH / GHO" />)
    fireEvent.click(screen.getByRole("button", { name: "More for ETH / GHO" }))
    await Promise.resolve()
    expect(screen.getByRole("button", { name: "More for ETH / GHO" })).toBeInTheDocument()
    gate.open()
    const menu = await screen.findByRole("menu", { name: "More for ETH / GHO" })
    expect(menu.dataset.open).toBe("true")
  })
})

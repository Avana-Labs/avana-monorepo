import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (text: string) => text }) }))

import { ActionWorkspaceTabs } from "../action-workspace-tabs"

const ITEMS = [
  { id: "swap", label: "Swap" },
  { id: "repay", label: "Repay" },
  { id: "claim", label: "Collect" },
]

// The Trade card's tabs show only their icon until picked: each keeps its name for screen readers and on hover.
describe("the Trade card's icon tabs", () => {
  it("name every tab, and show the name on hover where only the icon shows", () => {
    const onChange = vi.fn()
    render(<ActionWorkspaceTabs items={ITEMS} value="swap" onChange={onChange} ariaLabel="Swap actions" withIcons revealLabels />)
    expect(screen.getByRole("tab", { name: "Swap" })).not.toHaveAttribute("title")
    expect(screen.getByRole("tab", { name: "Repay" })).toHaveAttribute("title", "Repay")
    expect(screen.getByRole("tab", { name: "Collect" })).toHaveAttribute("title", "Collect")
    fireEvent.click(screen.getByRole("tab", { name: "Repay" }))
    expect(onChange).toHaveBeenCalledWith("repay")
  })
})

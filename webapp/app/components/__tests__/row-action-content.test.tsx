import Link from "next/link"
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { Button } from "@/components/ui/button"
import { ActionIcon } from "../action-icon"
import { RowActionContent } from "../row-action-content"

afterEach(cleanup)

const classesOf = (element: Element | null | undefined) => (element?.getAttribute("class") ?? "").split(/\s+/)

/** The markup ActionIcon draws for an action at the row button's 14px. */
function iconMarkup(action: string): string {
  const { container, unmount } = render(<ActionIcon label={action} className="size-3.5 shrink-0" />)
  const markup = container.innerHTML
  unmount()
  return markup
}

// The list tables' row buttons (Earn, Borrow, Loop and Portfolio) read as Aave's: the action's icon, then the label.
describe("RowActionContent", () => {
  it("draws the 14px icon, then the label, 6px apart", () => {
    const { container } = render(<RowActionContent label="Deposit" action="deposit" />)
    const content = container.firstElementChild
    expect(classesOf(content)).toEqual(expect.arrayContaining(["inline-flex", "items-center", "gap-1.5"]))
    const [icon, label] = Array.from(content?.children ?? [])
    expect(content?.children).toHaveLength(2)
    expect(label?.textContent).toBe("Deposit")
    expect(icon?.tagName.toLowerCase()).toBe("svg")
    expect(icon?.getAttribute("aria-hidden")).toBe("true")
    expect(classesOf(icon)).toContain("size-3.5")
  })

  it("leaves the button and the link named by their label alone", () => {
    render(
      <>
        <Button type="button" size="table" variant="table-primary">
          <RowActionContent label="Borrow" action="borrow" />
        </Button>
        <Button asChild size="table" variant="table-secondary">
          <Link href="/actions/lend/withdraw">
            <RowActionContent label="Withdraw" action="withdraw" />
          </Link>
        </Button>
      </>,
    )
    const button = screen.getByRole("button", { name: "Borrow" })
    expect(button.textContent).toBe("Borrow")
    expect(button.querySelector("svg")).not.toBeNull()
    const link = screen.getByRole("link", { name: "Withdraw" })
    expect(link.textContent).toBe("Withdraw")
    expect(link.querySelector("[data-row-action] > svg")).not.toBeNull()
  })

  it("takes the icon from the action's English name, whatever language the label is in", () => {
    const { container } = render(<RowActionContent label="Einzahlung" action="deposit" />)
    expect(container.querySelector("svg")?.outerHTML).toBe(iconMarkup("deposit"))
    expect(container.textContent).toBe("Einzahlung")
  })

  it("keeps the label alone, with no divider, for an action that has no icon", () => {
    expect(render(<RowActionContent label="Something else" action="" />).container.innerHTML).toBe("Something else")
    cleanup()
    expect(render(<RowActionContent label="Open" action="not an action" />).container.innerHTML).toBe("Open")
  })
})

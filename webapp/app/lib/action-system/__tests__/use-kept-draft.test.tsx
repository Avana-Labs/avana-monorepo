import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { noteDisplay, useKeptDraft } from "@/app/lib/action-system/use-kept-draft"

function Form() {
  const [value, setValue] = useKeptDraft("form:amount", "")
  return <input aria-label="Amount" value={value} onChange={(event) => setValue(event.target.value)} />
}
/** The page as the boundary draws it: keyed by the display, with a stand-in card before the real one. */
function Page({ display, card = "real" }: { display: string; card?: "stand-in" | "real" | "none" }) {
  noteDisplay(display)
  return <div key={display}>{card === "none" ? null : <Form key={card} />}</div>
}
const type = (value: string) => fireEvent.change(screen.getByLabelText("Amount"), { target: { value } })

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  cleanup()
  act(() => vi.advanceTimersByTime(60_000))
  vi.useRealTimers()
})

describe("a form's typed amount across a language or currency change", () => {
  it("is still there", () => {
    const { rerender } = render(<Page display="a:EN" />)
    type("1.5")
    rerender(<Page display="a:FR" />)
    expect(screen.getByLabelText("Amount")).toHaveValue("1.5")
  })

  it("is still there when the page draws a stand-in card first", () => {
    const { rerender } = render(<Page display="b:EN" />)
    type("1.5")
    rerender(<Page display="b:FR" card="stand-in" />)
    rerender(<Page display="b:FR" card="real" />)
    expect(screen.getByLabelText("Amount")).toHaveValue("1.5")
  })

  it("does not come back in a form closed and opened again", () => {
    const { rerender } = render(<Page display="c:EN" />)
    vi.advanceTimersByTime(60_000)
    type("1.5")
    rerender(<Page display="c:EN" card="none" />)
    rerender(<Page display="c:EN" />)
    expect(screen.getByLabelText("Amount")).toHaveValue("")
  })

  it("does not fill a form that was closed before a later change", () => {
    const { rerender } = render(<Page display="d:EN" />)
    type("1.5")
    rerender(<Page display="d:FR" />)
    rerender(<Page display="d:FR" card="none" />)
    vi.advanceTimersByTime(60_000)
    rerender(<Page display="d:DE" />)
    expect(screen.getByLabelText("Amount")).toHaveValue("")
  })
})

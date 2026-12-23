import { act, cleanup, render, screen } from "@testing-library/react"
import { useState } from "react"
import { afterEach, describe, expect, it } from "vitest"
import { useOneOverlay } from "../site-chrome/one-overlay"

function Panel({ name }: { name: string }) {
  const [open, setOpen] = useState(false)
  useOneOverlay(open, () => setOpen(false))
  return (
    <button type="button" onClick={() => setOpen(true)}>
      {name}:{open ? "open" : "closed"}
    </button>
  )
}

afterEach(cleanup)

// Josue, 23 Dec: one popup at a time; search opened over the phone menu and over the account panel.
describe("one overlay at a time", () => {
  it("closes the open panel when another one opens", () => {
    render(
      <>
        <Panel name="menu" />
        <Panel name="search" />
      </>,
    )
    act(() => screen.getByText("menu:closed").click())
    expect(screen.getByText("menu:open")).toBeTruthy()
    act(() => screen.getByText("search:closed").click())
    expect(screen.getByText("search:open")).toBeTruthy()
    expect(screen.getByText("menu:closed")).toBeTruthy()
  })
})

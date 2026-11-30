import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { renderToString } from "react-dom/server"
import { afterEach, describe, expect, it } from "vitest"
import { HowItWorks } from "../how-it-works"

afterEach(cleanup)

describe("market explainers", () => {
  it("keeps the server-rendered trigger disabled until it can handle a click", () => {
    expect(renderToString(<HowItWorks topic="borrow" />)).toContain('disabled=""')
  })

  it("opens on the first enabled click and closes with Escape", async () => {
    const user = userEvent.setup()
    render(<HowItWorks topic="lend" />)
    const trigger = screen.getByRole("button", { name: "How it works" })
    expect(trigger).toBeEnabled()
    await user.click(trigger)
    expect(screen.getByRole("dialog")).toBeVisible()
    expect(screen.getByRole("heading", { name: "How Lending works" })).toBeVisible()
    await user.keyboard("{Escape}")
    expect(screen.queryByRole("dialog")).toBeNull()
  })
})

import { cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { UmbrellaLearn } from "../UmbrellaLearn"

afterEach(cleanup)

// Josue (2 Dec 2026): "Learn Umbrella" is back on /umbrella, as Portfolio's "Learn Avana" grid.
describe("UmbrellaLearn", () => {
  it("explains Umbrella in six cards under its heading", () => {
    render(<UmbrellaLearn />)
    const section = screen.getByRole("heading", { name: "Learn Umbrella" }).closest("section")!
    const cards = within(section).getAllByRole("article")
    expect(cards).toHaveLength(6)
    expect(within(section).getByText("Offset pays first")).toBeInTheDocument()
    expect(within(section).getByText("Withdrawal window")).toBeInTheDocument()
    expect(section).not.toHaveTextContent(/first-loss/i)
  })
})

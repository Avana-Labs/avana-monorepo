import { afterEach, describe, expect, it } from "vitest"
import { isSearchShortcut } from "../search-shortcut"

const press = (init: KeyboardEventInit) => new KeyboardEvent("keydown", init)

afterEach(() => window.history.replaceState(null, "", "/"))

describe("the search shortcut", () => {
  it("Ctrl/Cmd+K opens Search on Ask AI too, as the header says", () => {
    window.history.replaceState(null, "", "/ask")
    expect(isSearchShortcut(press({ key: "k", ctrlKey: true }))).toBe(true)
    expect(isSearchShortcut(press({ key: "k", metaKey: true }))).toBe(true)
  })

  it('"/" stays the Ask AI input\'s key there', () => {
    window.history.replaceState(null, "", "/ask")
    expect(isSearchShortcut(press({ key: "/" }))).toBe(false)
    window.history.replaceState(null, "", "/earn")
    expect(isSearchShortcut(press({ key: "/" }))).toBe(true)
  })
})

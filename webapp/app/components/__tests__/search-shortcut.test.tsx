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

  it("leaves an open pop-up its keys, but not one that is closing", () => {
    const dialog = document.createElement("div")
    dialog.setAttribute("role", "dialog")
    dialog.setAttribute("data-state", "open")
    const button = dialog.appendChild(document.createElement("button"))
    document.body.appendChild(dialog)
    const pressIn = () => {
      const event = press({ key: "k", ctrlKey: true, bubbles: true })
      let result = false
      button.addEventListener("keydown", (e) => void (result = isSearchShortcut(e as KeyboardEvent)), { once: true })
      button.dispatchEvent(event)
      return result
    }
    expect(pressIn()).toBe(false)
    dialog.setAttribute("data-state", "closed")
    expect(pressIn()).toBe(true)
    dialog.remove()
  })
})

import { fireEvent, screen } from "@testing-library/react"

/** Opens a PickerMenu (the app's dropdown) from its trigger, as a keyboard user would. */
export function openPickerMenu(trigger: Element) {
  fireEvent.keyDown(trigger, { key: "Enter" })
}

/** The open menu's option labels, in order. */
export function pickerMenuLabels(): string[] {
  return screen.queryAllByRole("menuitem").map((item) => item.textContent ?? "")
}

/** Picks the option with this label, opening the menu first unless it is already open. */
export function pickFromMenu(trigger: Element, label: string) {
  if (screen.queryAllByRole("menuitem").length === 0) openPickerMenu(trigger)
  fireEvent.click(screen.getByRole("menuitem", { name: label }))
}

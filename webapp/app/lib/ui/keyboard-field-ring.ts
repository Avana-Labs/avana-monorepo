import type { FocusEvent, KeyboardEvent, PointerEvent } from "react"

/**
 * The app's focus ring round a field while the text box inside it has the keyboard's focus. A text box matches
 * :focus-visible on a click too, so a press on the field marks it until the focus leaves the field (or Tab moves it
 * on): a mouse or touch user sees the field as before, a keyboard user sees where the focus is.
 */
export const KEYBOARD_FIELD_RING_CLASS =
  "[&:not([data-pointer-focus]):has(:is(input,textarea):focus-visible)]:ring-2 [&:not([data-pointer-focus]):has(:is(input,textarea):focus-visible)]:ring-ring"

const POINTER_FOCUS = "data-pointer-focus"

/** For the field carrying KEYBOARD_FIELD_RING_CLASS. */
export const keyboardFieldRingProps = {
  onPointerDown: (event: PointerEvent<HTMLElement>) => event.currentTarget.setAttribute(POINTER_FOCUS, ""),
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Tab") event.currentTarget.removeAttribute(POINTER_FOCUS)
  },
  onBlur: (event: FocusEvent<HTMLElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) event.currentTarget.removeAttribute(POINTER_FOCUS)
  },
}

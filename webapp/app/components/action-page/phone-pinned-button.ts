import { createContext } from "react"

/**
 * True inside a full-screen action page (`ActionPageShell`): on a phone its main button is fixed to the bottom of the
 * screen, on every action and at every step. The shell keeps the content's end clear of it. False in the sidebar, on
 * Home and in a sheet, which place the button themselves.
 */
export const PhonePinnedButtonContext = createContext(false)

"use client"

import { useEffect, useLayoutEffect, useRef, type ChangeEvent, type RefObject } from "react"
import {
  amountCaretOf,
  amountCaretPosition,
  readGroupedDecimalInput,
  type AmountCaret,
} from "@/app/lib/action-system/amount-input"

/**
 * One way to type an amount, for every amount field: `display` is the field's text, `onTyped` gets the plain decimal
 * an edit writes. The caret stays after the digits and the decimal mark it followed, so "0" then "." then "5" is 0.5
 * in German as in English.
 */
export function useAmountInput(
  inputRef: RefObject<HTMLInputElement | null>,
  display: string,
  onTyped: (plain: string) => void,
) {
  const caret = useRef<AmountCaret | null>(null)
  const edit = useRef<{ start: number; end: number; text: string } | null>(null)
  // The field's text when "e" was typed after a digit: an exponent's digits must not join the amount ("1e18" read 118).
  const exponentAfter = useRef<string | null>(null)

  const placeCaret = () => {
    const input = inputRef.current
    const pending = caret.current
    if (!input || !pending || document.activeElement !== input) return
    caret.current = null
    const position = amountCaretPosition(input.value, pending)
    input.setSelectionRange(position, position)
  }

  useLayoutEffect(placeCaret, [display])

  useEffect(() => {
    const input = inputRef.current
    if (!input) return
    const remember = () => {
      edit.current = {
        start: input.selectionStart ?? input.value.length,
        end: input.selectionEnd ?? input.value.length,
        text: input.value,
      }
    }
    input.addEventListener("beforeinput", remember)
    return () => input.removeEventListener("beforeinput", remember)
  })

  const commaGrouped = useRef(false)

  return (event: ChangeEvent<HTMLInputElement>) => {
    const { value, selectionStart } = event.target
    caret.current = amountCaretOf(value, selectionStart ?? value.length)
    const selection = edit.current?.text === display ? edit.current : null
    edit.current = null
    const inserted = selection ? value.slice(selection.start, value.length - (display.length - selection.end)) : ""
    if (/^e$/i.test(inserted) && /\d$/.test(value.slice(0, selection!.start))) exponentAfter.current = display
    else if (exponentAfter.current !== display || !/^[\d+-]$/.test(inserted)) exponentAfter.current = null
    if (exponentAfter.current === null) {
      const plain = readGroupedDecimalInput(value, display, undefined, selection, commaGrouped.current)
      if (!plain) commaGrouped.current = false
      else if (inserted === "," && !plain.includes(".")) commaGrouped.current = true
      onTyped(plain)
    }
    // An edit that changes nothing (a letter, a digit past the token's decimals) gets its text back with no new render: the caret goes back too.
    queueMicrotask(placeCaret)
  }
}

import { useRef, useState } from "react"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { ActionAmountCard } from "@/app/components/action-page/action-amount-card"
import { useAmountInput } from "@/app/components/action-page/use-amount-input"
import { cutDecimals, localizeDecimalInput } from "@/app/lib/action-system/amount-input"
import { setActiveLocale } from "@/app/lib/currency/active-rate"
import type { LanguageCode } from "@/app/components/display-preferences"

const LANGUAGES: LanguageCode[] = ["EN", "ZH", "ES", "AR", "DE", "HI", "TR", "NL", "FR", "ID", "JA", "KO", "PT", "RU"]

afterEach(() => {
  cleanup()
  setActiveLocale("EN")
})

let amountNow = ""

function CardField() {
  const [amount, setAmount] = useState("")
  amountNow = amount
  return (
    <ActionAmountCard label="Deposit" amount={amount} onAmountChange={setAmount} approxUsdLabel="" assetLabel="GHO" assetSymbol="GHO" />
  )
}

// The swap fields' way: the digits ungrouped, with the viewer's decimal mark.
function PlainField() {
  const [amount, setAmount] = useState("")
  amountNow = amount
  const ref = useRef<HTMLInputElement>(null)
  const display = localizeDecimalInput(amount)
  const onInput = useAmountInput(ref, display, (typed) => setAmount(cutDecimals(typed, 18)))
  return <input ref={ref} aria-label="Deposit amount" value={display} onChange={onInput} />
}

const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!

/** One key as a browser types it: beforeinput, the text with the key at the caret, the caret after it, then input. */
async function press(input: HTMLInputElement, key: string) {
  const start = input.selectionStart ?? input.value.length
  const end = input.selectionEnd ?? start
  input.dispatchEvent(new Event("beforeinput", { bubbles: true, cancelable: true }))
  setValue.call(input, `${input.value.slice(0, start)}${key}${input.value.slice(end)}`)
  input.setSelectionRange(start + key.length, start + key.length)
  await act(async () => {
    fireEvent.input(input)
  })
}

async function typeInto(input: HTMLInputElement, text: string) {
  for (const key of text) await press(input, key)
}

const CASES: Array<[typed: string, amount: string]> = [
  ["0.5", "0.5"],
  ["0,5", "0.5"],
  ["1,5", "1.5"],
  ["0.25", "0.25"],
  ["1.000,5", "1000.5"],
  ["1,000.5", "1000.5"],
]

describe.each([
  ["the action amount card", CardField],
  ["a plain amount field", PlainField],
])("%s, typed key by key", (_name, Field) => {
  for (const language of LANGUAGES) {
    it.each(CASES)(`${language}: "%s" is %s`, async (typed, amount) => {
      setActiveLocale(language)
      render(<Field />)
      const input = screen.getByLabelText("Deposit amount") as HTMLInputElement
      input.focus()
      await typeInto(input, typed)
      expect(amountNow).toBe(amount)
      expect(input.selectionStart).toBe(input.value.length)
    })
  }

  it("a decimal mark typed inside the digits keeps the caret after it", async () => {
    setActiveLocale("DE")
    render(<Field />)
    const input = screen.getByLabelText("Deposit amount") as HTMLInputElement
    input.focus()
    await typeInto(input, "12")
    input.setSelectionRange(1, 1)
    await typeInto(input, ".5")
    expect(amountNow).toBe("1.52")
    expect(input.value).toBe("1,52")
    expect(input.selectionStart).toBe(3)
  })

  it("a letter changes nothing and the caret stays where it was", async () => {
    render(<Field />)
    const input = screen.getByLabelText("Deposit amount") as HTMLInputElement
    input.focus()
    await typeInto(input, "1234")
    // Between the 2 and the 3, the card's "1,2|34" or the plain "12|34".
    input.setSelectionRange(input.value.indexOf("3"), input.value.indexOf("3"))
    await press(input, "e")
    expect(amountNow).toBe("1234")
    expect(input.selectionStart).toBe(input.value.indexOf("3"))
  })

  it("reads Arabic-Indic digits and the Arabic decimal mark", async () => {
    setActiveLocale("AR")
    render(<Field />)
    const input = screen.getByLabelText("Deposit amount") as HTMLInputElement
    input.focus()
    await typeInto(input, "١٢٫٥")
    expect(amountNow).toBe("12.5")
  })
})

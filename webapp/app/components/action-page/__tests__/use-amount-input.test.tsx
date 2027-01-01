import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { useRef, useState } from "react"
import { afterEach, describe, expect, it } from "vitest"
import { groupDecimalInput } from "@/app/lib/action-system/amount-input"
import { useAmountInput } from "../use-amount-input"

function Field() {
  const ref = useRef<HTMLInputElement>(null)
  const [amount, setAmount] = useState("")
  const display = groupDecimalInput(amount)
  const onChange = useAmountInput(ref, display, setAmount)
  return (
    <>
      <input ref={ref} value={display} onChange={onChange} />
      <output>{amount}</output>
    </>
  )
}

function type(keys: string) {
  const input = screen.getByRole<HTMLInputElement>("textbox")
  for (const key of keys) {
    input.setSelectionRange(input.value.length, input.value.length)
    fireEvent(input, new InputEvent("beforeinput", { bubbles: true, data: key }))
    fireEvent.change(input, { target: { value: input.value + key } })
  }
  return screen.getByRole("status").textContent
}

afterEach(cleanup)

describe("an amount typed key by key in English", () => {
  it.each([
    ["1,000", "1000"],
    ["1,000,000", "1000000"],
    ["1,250,000.5", "1250000.5"],
    ["1234,56", "1234.56"],
    ["0,5", "0.5"],
    ["1,5", "1.5"],
    ["1,50", "1.50"],
    ["12,5", "12.5"],
    ["1,500", "1500"],
    ["12,345,678", "12345678"],
    ["0,500", "0.500"],
    ["1e18", "1"],
  ])('"%s" is %s', (keys, amount) => {
    render(<Field />)
    expect(type(keys)).toBe(amount)
  })
})

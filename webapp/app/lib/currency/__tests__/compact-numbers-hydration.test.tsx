import { act } from "react"
import { hydrateRoot, type Root } from "react-dom/client"
import { renderToString } from "react-dom/server"
import { afterEach, describe, expect, it } from "vitest"
import { setCompactNumbers } from "@/app/lib/currency/active-rate"
import { formatTokenQuantity } from "@/app/lib/currency/format"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { APP_SETTINGS_STORAGE_KEY, resetAppSettingsForTests } from "@/app/lib/settings/app-settings"

function Figures() {
  const { compact, ctx } = useCurrency()
  return (
    <p>
      {compact(47_820_000)} / {formatTokenQuantity(25_000, "USDC", ctx.compactNumbers)}
    </p>
  )
}

let root: Root | null = null

afterEach(() => {
  act(() => root?.unmount())
  root = null
  document.body.innerHTML = ""
  window.localStorage.clear()
  setCompactNumbers(true)
  resetAppSettingsForTests()
})

describe("Compact numbers off, on a page that hydrates after the setting is applied", () => {
  it("hydrates over the server's compact figures, then shows them in full", async () => {
    const box = document.createElement("div")
    document.body.append(box)
    box.innerHTML = renderToString(<Figures />)
    expect(box.textContent).toBe("$47.82M / 25.00K USDC")

    window.localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify({ compactNumbers: false }))
    resetAppSettingsForTests()
    setCompactNumbers(false)

    const errors: unknown[] = []
    await act(async () => {
      root = hydrateRoot(box, <Figures />, { onRecoverableError: (error) => errors.push(error) })
    })
    expect(errors).toEqual([])
    expect(box.textContent).toBe("$47,820,000.00 / 25,000.00 USDC")
  })
})

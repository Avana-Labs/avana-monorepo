import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (key: string) => key, language: "en" }),
}))

import { TestnetWelcome } from "../testnet-welcome"

afterEach(cleanup)

describe("TestnetWelcome while a sign-in waits", () => {
  it("says Confirm in wallet and holds the click", () => {
    render(<TestnetWelcome mode="anvil" onEnter={() => undefined} signing />)
    const button = screen.getByTestId("onboarding-button")
    expect(button.textContent).toBe("Confirm in wallet")
    expect((button as HTMLButtonElement).disabled).toBe(true)
  })

  it("says Enter the testnet otherwise", () => {
    render(<TestnetWelcome mode="anvil" onEnter={() => undefined} />)
    expect(screen.getByTestId("onboarding-button").textContent).toBe("Enter the testnet")
  })

  // Josue, 24 Dec: the guest's button said "Connect wallet" while the header said "Connecting…", and flashed grey.
  it("says Connecting… for a guest whose click is opening the wallet modal, still cyan and clickable", () => {
    render(<TestnetWelcome mode="anvil" onEnter={() => undefined} enterLabel="Connect wallet" connecting />)
    const button = screen.getByTestId("onboarding-button") as HTMLButtonElement
    const shown = Array.from(button.querySelectorAll("span span")).filter((word) => !word.classList.contains("invisible"))
    expect(shown.map((word) => word.textContent)).toEqual(["Connecting…"])
    // Both words share one centred cell, so the button keeps its width.
    expect(button.querySelector("span")?.className).toContain("justify-items-center")
    expect(button.disabled).toBe(false)
  })

  it("says Connect wallet to a guest before the click", () => {
    render(<TestnetWelcome mode="anvil" onEnter={() => undefined} enterLabel="Connect wallet" />)
    const button = screen.getByTestId("onboarding-button")
    const shown = Array.from(button.querySelectorAll("span span")).filter((word) => !word.classList.contains("invisible"))
    expect(shown.map((word) => word.textContent)).toEqual(["Connect wallet"])
  })
})

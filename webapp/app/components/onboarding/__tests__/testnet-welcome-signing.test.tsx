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
})

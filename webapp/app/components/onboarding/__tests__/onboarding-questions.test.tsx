import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { LiquiditySourceStep, PersonalizeStep, STEP_SAVE_WAIT_MS } from "../onboarding-questions"

const savePreferences = vi.fn(async (_args: { preferences: Record<string, unknown> }) => ({ status: "updated" }))
const setTheme = vi.fn()
const setLanguage = vi.fn()
const setCurrency = vi.fn()
let theme: "light" | "dark" = "light"

vi.mock("convex/react", () => ({ useMutation: () => savePreferences }))
vi.mock("@/convex/_generated/api", () => ({ api: { wallet: { profiles: { savePreferences: "savePreferences" } } } }))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (s: string) => s, language: "en" }) }))
vi.mock("@/app/components/theme-provider", () => ({ useThemeOptional: () => ({ resolvedTheme: theme, setTheme }) }))
vi.mock("@/app/components/display-preferences", () => ({
  LANGUAGE_OPTIONS: [
    { code: "EN", label: "English" },
    { code: "FR", label: "French" },
  ],
  CURRENCY_OPTIONS: [
    { code: "USD", label: "USD" },
    { code: "EUR", label: "EUR" },
  ],
  useOptionalLocaleDisplayPreferences: () => ({ language: "FR", currency: "EUR", setLanguage, setCurrency }),
}))
vi.mock("@/app/components/currency-flag", () => ({ CurrencyFlag: () => null }))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  theme = "light"
})

// The first onboarding's first question (removed in 4c26dcc8), word for word, in today's card.
describe("onboarding: make Avana yours", () => {

  it("needs a name, keeps it to 10 characters, and saves all four to services/convex on Continue", async () => {
    const onContinue = vi.fn()
    render(<PersonalizeStep existing={null} onContinue={onContinue} />)
    const next = screen.getByRole("button", { name: "Continue" })
    expect(next).toBeDisabled()
    const name = screen.getByLabelText("What should we call you?")
    expect(name).toHaveAttribute("maxlength", "10")
    fireEvent.change(name, { target: { value: "  Ada  " } })
    fireEvent.click(next)
    await waitFor(() => expect(onContinue).toHaveBeenCalledWith({ name: "Ada" }))
    expect(savePreferences).toHaveBeenCalledWith({ preferences: { name: "Ada", language: "FR", currency: "EUR", theme: "light" } })
  })
})

// The first onboarding's second question, word for word; each DEX now shows its logo.
describe("onboarding: which DEXs", () => {
  const chip = (name: string) => screen.getByRole("button", { name })

  it("saves the picked DEXs on Continue, in the list's order, and none when none is picked", async () => {
    const onContinue = vi.fn()
    render(<LiquiditySourceStep existing={{ dexSources: ["curve"] }} onBack={vi.fn()} onContinue={onContinue} />)
    expect(chip("Curve")).toHaveAttribute("aria-pressed", "true")
    fireEvent.click(chip("Curve"))
    fireEvent.click(chip("SushiSwap"))
    fireEvent.click(chip("Uniswap"))
    fireEvent.click(screen.getByRole("button", { name: "Continue" }))
    await waitFor(() => expect(onContinue).toHaveBeenCalledWith({ dexSources: ["uniswap", "sushiswap"] }))
    expect(savePreferences).toHaveBeenCalledWith({ preferences: { dexSources: ["uniswap", "sushiswap"] } })
  })
})

describe("onboarding: a slow save never holds a step", () => {
  it("moves on after the save's wait even when the save has not answered", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      savePreferences.mockImplementationOnce(() => new Promise(() => undefined))
      const onContinue = vi.fn()
      render(<LiquiditySourceStep existing={null} onBack={vi.fn()} onContinue={onContinue} />)
      fireEvent.click(screen.getByRole("button", { name: "Continue" }))
      await act(async () => vi.advanceTimersByTimeAsync(STEP_SAVE_WAIT_MS - 100))
      expect(onContinue).not.toHaveBeenCalled()
      await act(async () => vi.advanceTimersByTimeAsync(200))
      expect(onContinue).toHaveBeenCalledWith({ dexSources: [] })
    } finally {
      vi.useRealTimers()
    }
  })
})

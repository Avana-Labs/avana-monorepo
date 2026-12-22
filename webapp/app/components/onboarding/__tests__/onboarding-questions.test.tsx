import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { PersonalizeStep } from "../onboarding-questions"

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

// The first onboarding's first question (removed in 4c26dcc8), word for word.
describe("onboarding: make Avana yours", () => {
  it("asks the name, language, currency and appearance with the first onboarding's words", () => {
    render(<PersonalizeStep existing={null} onContinue={vi.fn()} />)
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Nice, your wallet's connected.Now let's make Avana yours.")
    expect(screen.getByLabelText("What should we call you?")).toHaveAttribute("placeholder", "Your name")
    for (const label of ["Language", "Currency", "Appearance"]) expect(screen.getByText(label)).toBeInTheDocument()
    // The pickers show the app's current language and currency.
    expect(screen.getByRole("button", { name: "French" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "EUR" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Light" })).toHaveAttribute("aria-pressed", "true")
    expect(screen.getAllByRole("button").at(-1)).toHaveTextContent("Continue")
  })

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

  it("changes the app's theme at once, and saves the one shown", async () => {
    theme = "dark"
    render(<PersonalizeStep existing={{ name: "Ada" }} onContinue={vi.fn()} />)
    expect(screen.getByRole("button", { name: "Dark" })).toHaveAttribute("aria-pressed", "true")
    fireEvent.click(screen.getByRole("button", { name: "Light" }))
    expect(setTheme).toHaveBeenCalledWith("light")
    // A wallet that answered before finds its name filled in.
    fireEvent.click(screen.getByRole("button", { name: "Continue" }))
    await waitFor(() => expect(savePreferences).toHaveBeenCalled())
    expect(savePreferences.mock.calls[0]![0].preferences).toMatchObject({ name: "Ada", theme: "dark" })
  })

  it("goes on when the save fails, so nobody is held on this screen", async () => {
    savePreferences.mockRejectedValueOnce(new Error("offline"))
    const onContinue = vi.fn()
    render(<PersonalizeStep existing={{ name: "Ada" }} onContinue={onContinue} />)
    fireEvent.click(screen.getByRole("button", { name: "Continue" }))
    await waitFor(() => expect(onContinue).toHaveBeenCalledWith({ name: "Ada" }))
  })
})

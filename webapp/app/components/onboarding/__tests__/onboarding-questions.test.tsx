import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { DEX_SOURCES } from "@/app/lib/onboarding/dex-sources"
import { LiquiditySourceStep, PersonalizeStep } from "../onboarding-questions"
import { ONBOARDING_CARD_BOX_CLASS } from "../testnet-welcome"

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
  it("asks the name, language, currency and appearance with the first onboarding's words", () => {
    render(<PersonalizeStep existing={null} onContinue={vi.fn()} />)
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Nice, your wallet's connected. Now let's make Avana yours.")
    // The page's one title is the funding screen's: a question adds none of its own.
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull()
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

// The first onboarding's second question, word for word; each DEX now shows its logo (Josue, 21 Dec 2026).
describe("onboarding: which DEXs", () => {
  const chip = (name: string) => screen.getByRole("button", { name })

  it("lists the ten DEXs with the first onboarding's words, each with a logo left of its name", () => {
    render(<LiquiditySourceStep existing={null} onBack={vi.fn()} onContinue={vi.fn()} />)
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Almost done. Which DEXs do you use the most?")
    expect(screen.getByText("Select all that apply")).toBeInTheDocument()
    const chips = screen.getAllByRole("button").filter((button) => button.hasAttribute("aria-pressed"))
    expect(chips.map((button) => button.textContent)).toEqual([
      "Uniswap", "PancakeSwap", "SushiSwap", "Curve", "Balancer", "Aerodrome", "VVelodrome", "CCamelot", "TTrader Joe", "OOther",
    ])
    for (const button of chips) {
      // One logo per chip, before the name: a file the app ships, or the DEX's first letter in a circle.
      const logo = button.firstElementChild!
      expect(logo.tagName === "IMG" || logo.getAttribute("aria-hidden") === "true").toBe(true)
      expect(button.className).toContain("h-14")
    }
    expect(chip("PancakeSwap").querySelector("img")).toHaveAttribute("src", "/asset-icons/w64/pancakeswap.webp")
    expect(chip("SushiSwap").querySelector("img")).toHaveAttribute("src", "/asset-icons/w64/sushiswap.webp")
    expect(chip("Uniswap").querySelector("img")).toHaveAttribute("src", "/asset-icons/w64/uni.webp")
  })

  it("names only logo files the app ships", async () => {
    const { existsSync } = await import("node:fs")
    for (const dex of DEX_SOURCES) if (dex.icon) expect(existsSync(`public/asset-icons/w64/${dex.icon}.webp`), dex.id).toBe(true)
  })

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

  // S7-04 (Josue, 21 Dec 2026): only the old steps' contents came back. Their page layout would push the block down.
  it.each([
    ["the name question", () => <PersonalizeStep existing={null} onContinue={vi.fn()} />, "onboarding-personalize"],
    ["the DEX question", () => <LiquiditySourceStep existing={null} onBack={vi.fn()} onContinue={vi.fn()} />, "onboarding-dex-sources"],
  ])("draws %s as a card in the funding screen's card box, with none of the first onboarding's page layout", (_what, step, id) => {
    const { container } = render(step())
    const card = screen.getByTestId(id)
    // The card is the step's first element, so nothing of the step sits above it.
    expect(container.firstElementChild).toBe(card)
    for (const part of ONBOARDING_CARD_BOX_CLASS.split(" ")) expect(card.className.split(" ")).toContain(part)
    const classes = [...container.querySelectorAll("*")].map((element) => element.getAttribute("class") ?? "").join(" ")
    for (const old of ["md:grid-cols-2", "gap-y-8", "mt-10", "max-w-[938px]", "py-4 sm:py-8", "mb-9", "clamp("]) expect(classes).not.toContain(old)
    // Today's buttons, under the card.
    const next = screen.getByRole("button", { name: "Continue" })
    expect(card.contains(next)).toBe(false)
    expect(next.className).toContain("text-white")
  })

  it("goes back to the first question, and goes on when the save fails", async () => {
    const onBack = vi.fn()
    const onContinue = vi.fn()
    savePreferences.mockRejectedValueOnce(new Error("offline"))
    render(<LiquiditySourceStep existing={null} onBack={onBack} onContinue={onContinue} />)
    fireEvent.click(screen.getByRole("button", { name: "Back" }))
    expect(onBack).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole("button", { name: "Continue" }))
    await waitFor(() => expect(onContinue).toHaveBeenCalledWith({ dexSources: [] }))
  })
})

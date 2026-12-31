import { cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { ActionReviewStage } from "@/app/components/action-page/action-review-stage"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"
import { mapBorrowRemovePreviewToActionUi } from "@/app/lib/action-system/adapters/borrow-preview-mapper"
import { loadedDictionary, loadLocale } from "@/app/lib/i18n/locale-loader"

const usd6 = (usd: number) => BigInt(Math.round(usd * 1e6))
const snapshot = (collateralUsd: number) => ({
  collateralValueUsd6: usd6(collateralUsd),
  borrowCapacityUsd6: usd6(collateralUsd * 0.8),
  availableBorrowCapacityUsd6: usd6(collateralUsd * 0.8),
  totalBorrowedUsd6: 0n,
  healthFactorWad: null,
  currentLtvWad: 0n,
})

type Figure = { symbol: string; amount: number; usd: number }
const preview = (afterUsd: number, extra: { receives?: Figure[]; fees?: Figure[] } = {}) =>
  ({
    intent: { id: "x" },
    allowed: true,
    before: snapshot(989.98),
    after: snapshot(afterUsd),
    validationErrors: [],
    warnings: [],
    ...extra,
  }) as never

const options = (percent: number) => ({
  percent,
  safePercent: 100,
  removeUsd: (989.98 * percent) / 100,
  marketLabel: "USDC / USDT",
  poolLabel: "USDC / USDT",
  collateralSymbol: "USDC",
})

// A quarter of the position: the pool tokens the removal simulation read, an Avana fee in USDC, and a figure that is no number.
const quarter = () =>
  mapBorrowRemovePreviewToActionUi(
    preview(742.48, {
      receives: [
        { symbol: "USDC", amount: 123.75, usd: 0 },
        { symbol: "USDT", amount: 123.76, usd: 0 },
        { symbol: "DAI", amount: Number.NaN, usd: 0 },
      ],
      fees: [{ symbol: "USDC", amount: 0.25, usd: 0.25 }],
    }),
    options(25),
  )

const whole = () => mapBorrowRemovePreviewToActionUi(preview(0), options(100))

const LANGUAGES = ["AR", "DE", "ES", "FR", "HI", "ID", "JA", "KO", "NL", "PT", "RU", "TR", "ZH"] as const

afterEach(() => {
  cleanup()
  window.localStorage.clear()
})

describe("Remove's review box", () => {
  it("lists each pool token a part removal pays out, net of its fee, then the dollar value and the share", () => {
    const ui = quarter()
    expect(ui.amountUnitLabel).toBeUndefined()
    expect(ui.receiveCard).toEqual({
      tokens: [
        { symbol: "USDC", amount: 123.5 },
        { symbol: "USDT", amount: 123.76 },
      ],
      sharePct: 25,
    })

    render(<ActionReviewStage title="Review remove" preview={ui} />)
    const card = screen.getByTestId("action-receive-card")
    expect(within(card).getByText("You receive")).toBeInTheDocument()
    const rows = within(card).getAllByTestId("action-token-amount-row")
    expect(rows.map((row) => `${row.querySelector("[title]")?.textContent} ${row.lastElementChild?.textContent}`)).toEqual([
      "123.50 USDC",
      "123.76 USDT",
    ])
    expect(within(card).getByTestId("action-receive-share").textContent).toBe("$247.50 · 25% of your position")
    // No "%" pill, no NaN, and the summary does not say "You receive" a second time.
    expect(screen.queryByText("%")).toBeNull()
    expect(card.textContent).not.toMatch(/NaN|DAI/)
    expect(screen.queryByTestId("metric-you-receive")).toBeNull()
    expect(screen.getAllByText("You receive")).toHaveLength(1)
  })

  it("states only the dollar line when no token amounts are known (the whole position comes back as its LP)", () => {
    const ui = whole()
    expect(ui.receiveCard).toEqual({ tokens: [], sharePct: 100 })
    render(<ActionReviewStage title="Review remove" preview={ui} />)
    const card = screen.getByTestId("action-receive-card")
    expect(within(card).queryAllByTestId("action-token-amount-row")).toHaveLength(0)
    expect(within(card).getByTestId("action-receive-share").textContent).toBe("$989.98 · all of your position")
  })

  it.each(LANGUAGES)("is translated in %s", async (language) => {
    await loadLocale(language)
    const dictionary = loadedDictionary(language)!
    render(
      <DisplayPreferencesProvider initialLanguage={language}>
        <ActionReviewStage title="Review remove" preview={whole()} />
      </DisplayPreferencesProvider>,
    )
    const card = screen.getByTestId("action-receive-card")
    expect(card.textContent).toContain(dictionary["You receive"])
    expect(dictionary["all of your position"]).toBeTruthy()
    expect(dictionary["all of your position"]).not.toBe("all of your position")
    expect(within(card).getByTestId("action-receive-share").textContent).toContain(dictionary["all of your position"])
    const part = dictionary["{pct}% of your position"]
    expect(part).toContain("{pct}")
    expect(part).not.toBe("{pct}% of your position")
  })

  it("names a part share in the viewer's language", async () => {
    await loadLocale("DE")
    render(
      <DisplayPreferencesProvider initialLanguage="DE">
        <ActionReviewStage title="Review remove" preview={quarter()} />
      </DisplayPreferencesProvider>,
    )
    expect(screen.getByTestId("action-receive-share").textContent).toContain("25 % deiner Position")
  })
})

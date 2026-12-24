import { cleanup, render, screen, waitFor, act } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useEffect, useState, type ReactNode } from "react"
import { DisplayPreferencesProvider, useLocaleDisplayPreferences } from "@/app/components/display-preferences"
import { ThemeProvider, useTheme } from "@/app/components/theme-provider"

// The tab's personal reads (tab-state.ts) through the mocked reads below.
vi.mock("@/app/lib/convex/tab-state", async () => ({ useTabRead: (await import("convex/react")).useQuery, tabPartOf: () => null }))
vi.mock("@/app/lib/currency/exchange-rates", () => ({
  applyCachedLiveRates: vi.fn(),
  fetchLiveRates: vi.fn(async () => false),
}))

const profileState: { current: { preferences?: Record<string, unknown> } | null | undefined } = {
  current: undefined,
}
const savePreferences = vi.fn(async () => "updated" as const)

vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true }),
  useQuery: () => profileState.current,
  useMutation: () => savePreferences,
}))

vi.mock("@/convex/_generated/api", () => ({
  api: { wallet: { profiles: { getMine: "getMine", savePreferences: "savePreferences" } } },
}))

import { PreferencesProfileSyncConnected } from "@/app/components/preferences-profile-sync-connected"
import { APP_SETTINGS_STORAGE_KEY, getAppSettings, resetAppSettingsForTests } from "@/app/lib/settings/app-settings"

function Probes() {
  const { theme } = useTheme()
  const { language, currency } = useLocaleDisplayPreferences()
  return (
    <div>
      <span data-testid="theme">{theme}</span>
      <span data-testid="language">{language}</span>
      <span data-testid="currency">{currency}</span>
    </div>
  )
}

/** Keeps providers + sync mounted; bump() re-renders so useQuery sees profileState updates. */
function SyncHarness({ wallet, children }: { wallet: string; children?: ReactNode }) {
  const [, setTick] = useState(0)
  useEffect(() => {
    const bump = () => setTick((tick) => tick + 1)
    ;(window as unknown as { __bumpPrefsSync?: () => void }).__bumpPrefsSync = bump
    return () => {
      delete (window as unknown as { __bumpPrefsSync?: () => void }).__bumpPrefsSync
    }
  }, [])
  return (
    <>
      <PreferencesProfileSyncConnected wallet={wallet} />
      <Probes />
      {children}
    </>
  )
}

function bumpSync() {
  act(() => {
    ;(window as unknown as { __bumpPrefsSync?: () => void }).__bumpPrefsSync?.()
  })
}

function renderSync(wallet = "0xabc") {
  return render(
    <ThemeProvider defaultTheme="light" storageKey="prefs-sync-live-test">
      <DisplayPreferencesProvider>
        <SyncHarness wallet={wallet} />
      </DisplayPreferencesProvider>
    </ThemeProvider>,
  )
}

describe("PreferencesProfileSyncConnected live multi-device sync", () => {
  beforeEach(() => {
    window.localStorage.clear()
    profileState.current = undefined
    savePreferences.mockClear()
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    })
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it("bootstraps local UI from remote preferences on first profile load", async () => {
    // Match production timing: ThemeProvider hydrates before prefs sync mounts/applies.
    profileState.current = undefined
    renderSync()
    await waitFor(() => expect(screen.getByTestId("theme")).toHaveTextContent("light"))

    profileState.current = {
      preferences: { theme: "dark", language: "ES", currency: "EUR", showDollarAmounts: false },
    }
    bumpSync()

    await waitFor(() => {
      expect(screen.getByTestId("theme")).toHaveTextContent("dark")
      expect(screen.getByTestId("language")).toHaveTextContent("ES")
      expect(screen.getByTestId("currency")).toHaveTextContent("EUR")
    })
    expect(savePreferences).not.toHaveBeenCalled()
  })

  it("seeds Convex from local preferences when the profile has none", async () => {
    profileState.current = undefined
    renderSync()
    await waitFor(() => expect(screen.getByTestId("theme")).toHaveTextContent("light"))

    profileState.current = { preferences: undefined }
    bumpSync()

    await waitFor(() => expect(savePreferences).toHaveBeenCalledTimes(1))
    expect(savePreferences).toHaveBeenCalledWith({
      preferences: {
        theme: "light",
        language: "EN",
        currency: "USD",
        showDollarAmounts: true,
      },
    })
  })

  it("applies live remote preference updates after bootstrap without remounting", async () => {
    profileState.current = undefined
    renderSync()
    await waitFor(() => expect(screen.getByTestId("theme")).toHaveTextContent("light"))

    profileState.current = {
      preferences: { theme: "light", language: "EN", currency: "USD", showDollarAmounts: true },
    }
    bumpSync()
    await waitFor(() => expect(screen.getByTestId("currency")).toHaveTextContent("USD"))
    savePreferences.mockClear()

    profileState.current = {
      preferences: { theme: "dark", language: "FR", currency: "GBP", showDollarAmounts: true },
    }
    bumpSync()

    await waitFor(() => {
      expect(screen.getByTestId("theme")).toHaveTextContent("dark")
      expect(screen.getByTestId("language")).toHaveTextContent("FR")
      expect(screen.getByTestId("currency")).toHaveTextContent("GBP")
    })
    expect(savePreferences).not.toHaveBeenCalled()
  })

  it("does not re-save when a remote echo matches the last applied key", async () => {
    vi.useFakeTimers()
    profileState.current = undefined
    renderSync()

    await act(async () => {
      await vi.runAllTimersAsync()
    })

    profileState.current = {
      preferences: { theme: "dark", language: "EN", currency: "USD", showDollarAmounts: true },
    }
    bumpSync()

    await act(async () => {
      await vi.runAllTimersAsync()
    })
    savePreferences.mockClear()

    profileState.current = {
      preferences: { theme: "dark", language: "EN", currency: "USD", showDollarAmounts: true },
    }
    bumpSync()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(500)
    })
    expect(savePreferences).not.toHaveBeenCalled()
  })

  it("re-bootstraps when the wallet changes", async () => {
    profileState.current = undefined
    const { rerender } = render(
      <ThemeProvider defaultTheme="light" storageKey="prefs-sync-live-test">
        <DisplayPreferencesProvider>
          <SyncHarness wallet="0xaaa" />
        </DisplayPreferencesProvider>
      </ThemeProvider>,
    )
    await waitFor(() => expect(screen.getByTestId("theme")).toHaveTextContent("light"))

    profileState.current = {
      preferences: { theme: "dark", language: "ES", currency: "EUR", showDollarAmounts: false },
    }
    bumpSync()
    await waitFor(() => expect(screen.getByTestId("language")).toHaveTextContent("ES"))

    profileState.current = {
      preferences: { theme: "light", language: "JA", currency: "JPY", showDollarAmounts: true },
    }
    rerender(
      <ThemeProvider defaultTheme="light" storageKey="prefs-sync-live-test">
        <DisplayPreferencesProvider>
          <SyncHarness wallet="0xbbb" />
        </DisplayPreferencesProvider>
      </ThemeProvider>,
    )

    await waitFor(() => {
      expect(screen.getByTestId("language")).toHaveTextContent("JA")
      expect(screen.getByTestId("currency")).toHaveTextContent("JPY")
      expect(screen.getByTestId("theme")).toHaveTextContent("light")
    })
  })

  // QA, 23 Dec: a fresh wallet read "under your 2.00 alert" from a per-position level another wallet had set in this
  // browser, while Settings said 1.50. A wallet's per-position levels are its own.
  describe("per-position alert levels belong to the wallet", () => {
    const deviceSettings = {
      alerts: { healthFactorBelow: 1.5, liquidationRisk: true, rewardsReady: true, rateChanges: false, transactionUpdates: true, positions: [{ key: "loop:crv-crvusd", below: 2 }] },
    }
    beforeEach(() => {
      window.localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify(deviceSettings))
      resetAppSettingsForTests()
    })
    afterEach(() => {
      window.localStorage.removeItem(APP_SETTINGS_STORAGE_KEY)
      resetAppSettingsForTests()
    })

    it("a fresh wallet (no settings in its profile) starts with none, keeping the Settings level", async () => {
      profileState.current = undefined
      renderSync("0xfresh")
      profileState.current = { preferences: undefined }
      bumpSync()
      await waitFor(() => expect(getAppSettings().alerts.positions).toBeUndefined())
      expect(getAppSettings().alerts.healthFactorBelow).toBe(1.5)
    })

    it("a profile's settings replace them: none in the profile means none on screen", async () => {
      profileState.current = undefined
      renderSync("0xother")
      profileState.current = { preferences: { alerts: { ...deviceSettings.alerts, positions: undefined } } }
      bumpSync()
      await waitFor(() => expect(getAppSettings().alerts.positions).toBeUndefined())
      expect(getAppSettings().alerts.healthFactorBelow).toBe(1.5)
    })
  })
})

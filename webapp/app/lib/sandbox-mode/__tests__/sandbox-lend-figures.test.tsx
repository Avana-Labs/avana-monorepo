import { act, renderHook } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("convex/react", () => ({ useQuery: () => undefined }))

import { SANDBOX_SESSION_STORAGE_KEY } from "@/app/lib/sandbox-mode/session-signals"
import { STARTER_SANDBOX_LEND_FIGURES, useSandboxLendFigures, type SandboxLendFigures } from "@/app/lib/sandbox-mode/sandbox-own-deposits"
import { STARTER_LEND_DEPOSITS } from "@/app/lib/sandbox-mode/starter-deposits"

const answered: SandboxLendFigures = {
  own: [{ marketId: "gho", amount: 500 }],
  rates: new Map([["gho", { supplyApy: 0.0443, riskPremiumApy: 0.0108 }]]),
}

describe("a Sandbox Earn page's figures", () => {
  beforeEach(() => window.sessionStorage.clear())

  it("starts from the served rates in a tab with no session", () => {
    const { result } = renderHook(() => useSandboxLendFigures(true))
    expect(result.current[0]).toBe(STARTER_SANDBOX_LEND_FIGURES)
  })

  it("shows the session's last answer at once when the tab opens the page again", () => {
    window.sessionStorage.setItem(SANDBOX_SESSION_STORAGE_KEY, "{}")
    const first = renderHook(() => useSandboxLendFigures(true))
    act(() => first.result.current[1](answered))
    first.unmount()

    const again = renderHook(() => useSandboxLendFigures(true))
    expect(again.result.current[0].rates.get("gho")).toEqual({ supplyApy: 0.0443, riskPremiumApy: 0.0108 })
    expect(again.result.current[0].own).toEqual([{ marketId: "gho", amount: 500 }])
  })

  it("keeps what is shown while the session has not answered, and takes its deposits when only they arrive", () => {
    window.sessionStorage.setItem(SANDBOX_SESSION_STORAGE_KEY, "{}")
    const { result } = renderHook(() => useSandboxLendFigures(true))
    act(() => result.current[1](answered))
    act(() => result.current[1]({ own: STARTER_LEND_DEPOSITS, rates: new Map() }))
    expect(result.current[0]).toBe(answered)
    act(() => result.current[1]({ own: [{ marketId: "usdc", amount: 250 }], rates: new Map() }))
    expect(result.current[0].own).toEqual([{ marketId: "usdc", amount: 250 }])
    expect(result.current[0].rates.get("gho")?.supplyApy).toBe(0.0443)
  })

  it("keeps the deposits shown when the rates answer before the deposits do", () => {
    window.sessionStorage.setItem(SANDBOX_SESSION_STORAGE_KEY, "{}")
    const first = renderHook(() => useSandboxLendFigures(true))
    act(() => first.result.current[1](answered))
    first.unmount()

    const again = renderHook(() => useSandboxLendFigures(true))
    act(() => again.result.current[1]({ own: STARTER_LEND_DEPOSITS, rates: new Map([["gho", { supplyApy: 0.05, riskPremiumApy: 0.01 }]]) }))
    expect(again.result.current[0].own).toEqual([{ marketId: "gho", amount: 500 }])
    expect(again.result.current[0].rates.get("gho")?.supplyApy).toBe(0.05)
  })

  it("leaves another tab's figures out once the session is gone, and shows nothing of the Sandbox on a chain", () => {
    window.sessionStorage.setItem(SANDBOX_SESSION_STORAGE_KEY, "{}")
    const first = renderHook(() => useSandboxLendFigures(true))
    act(() => first.result.current[1](answered))
    first.unmount()

    expect(renderHook(() => useSandboxLendFigures(false)).result.current[0]).toBe(STARTER_SANDBOX_LEND_FIGURES)
    window.sessionStorage.removeItem(SANDBOX_SESSION_STORAGE_KEY)
    expect(renderHook(() => useSandboxLendFigures(true)).result.current[0]).toBe(STARTER_SANDBOX_LEND_FIGURES)
  })
})

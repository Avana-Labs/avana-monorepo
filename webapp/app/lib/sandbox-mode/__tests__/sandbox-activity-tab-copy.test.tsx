import { renderHook } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { SandboxActivityItem } from "../sandbox-activity"

const engine = vi.hoisted(() => ({ items: undefined as SandboxActivityItem[] | undefined }))
vi.mock("convex/react", () => ({ useQuery: () => engine.items }))

import { useSandboxActivity } from "../sandbox-activity"

const deposit: SandboxActivityItem = {
  id: "t1",
  product: "lend",
  kind: "deposit",
  status: "success",
  amountUsd: 1_000,
  marketSlug: "usdc",
  hash: "0xabc",
  at: Date.UTC(2026, 11, 4, 5, 0),
}

afterEach(() => {
  engine.items = undefined
  window.sessionStorage.clear()
})

describe("the Sandbox activity on a reload", () => {
  it("shows the tab's last rows while the engine starts", () => {
    engine.items = [deposit]
    renderHook(() => useSandboxActivity(true)).unmount()
    engine.items = undefined
    const { result } = renderHook(() => useSandboxActivity(true))
    expect(result.current.loading).toBe(false)
    expect(result.current.rows.map((row) => row.txHash)).toEqual(["0xabc"])
  })

  it("waits in a new tab", () => {
    const { result } = renderHook(() => useSandboxActivity(true))
    expect(result.current.loading).toBe(true)
  })

  it("keeps nothing outside the Sandbox", () => {
    engine.items = [deposit]
    renderHook(() => useSandboxActivity(false)).unmount()
    expect(window.sessionStorage.length).toBe(0)
  })
})

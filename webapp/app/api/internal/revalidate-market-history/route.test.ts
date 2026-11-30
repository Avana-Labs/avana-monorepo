import { afterEach, expect, it, vi } from "vitest"
import { POST } from "./route"

const revalidateTag = vi.hoisted(() => vi.fn())
vi.mock("next/cache", () => ({ revalidateTag }))

afterEach(() => {
  vi.unstubAllEnvs()
  revalidateTag.mockClear()
})

it("only expires public history for an authenticated publisher", () => {
  const secret = "market-history-test-only-token-123"
  vi.stubEnv("MARKET_HISTORY_REVALIDATION_SECRET", secret)
  const url = "http://localhost/api/internal/revalidate-market-history"
  expect(POST(new Request(url, { method: "POST" })).status).toBe(401)
  expect(revalidateTag).not.toHaveBeenCalled()
  expect(POST(new Request(url, { method: "POST", headers: { authorization: `Bearer ${secret}` } })).status).toBe(204)
  expect(revalidateTag).toHaveBeenCalledExactlyOnceWith("public-market-history", { expire: 0 })
})

import { beforeEach, describe, expect, it, vi } from "vitest"
const auth = vi.hoisted(() => ({ session: null as { wallet: string } | null }))
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: "session-cookie" }) }) }))
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`)
  },
}))
vi.mock("@/app/lib/siwe/session-store", () => ({ readActiveSiweSession: async () => auth.session }))
import LandingPage from "../page"
describe("landing destination", () => {
  beforeEach(() => {
    auth.session = null
  })
  it("sends a guest or expired session to the public Borrow catalog", async () => {
    await expect(LandingPage()).rejects.toThrow("redirect:/borrow")
  })
  it("sends a returning verified wallet to Home", async () => {
    auth.session = { wallet: "0x1234" }
    await expect(LandingPage()).rejects.toThrow("redirect:/dashboard")
  })
})

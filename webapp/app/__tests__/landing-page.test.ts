import { beforeEach, describe, expect, it, vi } from "vitest"
const auth = vi.hoisted(() => ({ session: null as { wallet: string } | null }))
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: "session-cookie" }) }) }))
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`)
  },
}))
vi.mock("@/app/lib/siwe/session-store", () => ({ readActiveSiweSession: async () => auth.session }))
vi.mock("@/app/lib/test-mode", () => ({ isLighthouseAuditMode: () => false }))
vi.mock("@/app/components/home-page-client", () => ({ HomePageClient: () => null }))
import { HomePageClient } from "@/app/components/home-page-client"
import HomePage from "../page"
describe("landing destination", () => {
  beforeEach(() => {
    auth.session = null
  })
  it("shows a guest or expired session the homepage", async () => {
    const page = await HomePage()
    expect(page.type).toBe(HomePageClient)
  })
  it("sends a returning verified wallet to Home", async () => {
    auth.session = { wallet: "0x1234" }
    await expect(HomePage()).rejects.toThrow("redirect:/dashboard")
  })
})

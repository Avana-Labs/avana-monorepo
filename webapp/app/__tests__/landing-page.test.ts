import { describe, expect, it, vi } from "vitest"
import { HomePageClient } from "@/app/components/home-page-client"
import HomePage from "../page"

vi.mock("@/app/lib/test-mode", () => ({ isLighthouseAuditMode: () => false }))
vi.mock("@/app/components/home-page-client", () => ({ HomePageClient: () => null }))

describe("landing destination", () => {
  it("renders the homepage Swap workspace", () => {
    expect(HomePage().props.children.type).toBe(HomePageClient)
  })
})

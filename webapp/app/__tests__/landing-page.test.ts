import { describe, expect, it, vi } from "vitest"
import { HomePageClient } from "@/app/components/home-page-client"
import HomePage from "../page"

vi.mock("@/app/components/home-page-client", () => ({ HomePageClient: () => null }))

describe("landing destination", () => {
  it("renders the homepage Swap workspace", () => {
    const children = [HomePage().props.children].flat()
    expect(children.some((child) => child?.type === HomePageClient)).toBe(true)
  })
})

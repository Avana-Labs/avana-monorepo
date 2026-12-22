// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest"
import { takePageBeforeOnboarding } from "../onboarding-after-switch"

const KEY = "avana.onboarding.return.v1"

describe("takePageBeforeOnboarding", () => {
  afterEach(() => window.sessionStorage.clear())

  it("returns the page the Sepolia switch left, once (#3: back to Sandbox from /lend went home)", () => {
    window.sessionStorage.setItem(KEY, "/earn?tab=markets")
    expect(takePageBeforeOnboarding()).toBe("/earn?tab=markets")
    expect(takePageBeforeOnboarding()).toBe("/")
  })

  it("goes home with nothing stored, and never to onboarding or another site", () => {
    expect(takePageBeforeOnboarding()).toBe("/")
    window.sessionStorage.setItem(KEY, "/onboarding")
    expect(takePageBeforeOnboarding()).toBe("/")
    window.sessionStorage.setItem(KEY, "//evil.example")
    expect(takePageBeforeOnboarding()).toBe("/")
  })
})

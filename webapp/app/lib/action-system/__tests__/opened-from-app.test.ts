import { describe, expect, it } from "vitest"
import { openedFromApp } from "../opened-from-app"

const asked = (headers: Record<string, string>) => openedFromApp(new Headers(headers))

// An action's link works only when Avana itself opens it, so nobody can send a person a prefilled deposit.
describe("openedFromApp", () => {
  it("accepts only a request the app's own pages start", () => {
    expect(asked({ "sec-fetch-site": "same-origin" })).toBe(true)
    for (const site of ["none", "cross-site", "same-site", "", "SAME-ORIGIN, none"]) expect(asked({ "sec-fetch-site": site })).toBe(false)
  })

  it("never lets a Referer overrule what the browser says", () => {
    expect(asked({ "sec-fetch-site": "cross-site", host: "app.avana.cc", referer: "https://app.avana.cc/earn" })).toBe(false)
  })

  it("reads a browser that sends no Sec-Fetch-Site by its Referer, and refuses without one", () => {
    expect(asked({ host: "app.avana.cc", referer: "https://app.avana.cc/earn" })).toBe(true)
    expect(asked({ host: "app.avana.cc", referer: "https://app.avana.cc.evil.example/earn" })).toBe(false)
    expect(asked({ host: "app.avana.cc", referer: "not a url" })).toBe(false)
    expect(asked({ host: "app.avana.cc" })).toBe(false)
  })
})

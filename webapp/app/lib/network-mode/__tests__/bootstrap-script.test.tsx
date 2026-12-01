import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { networkModeBootstrapScript } from "../bootstrap-script"
import { NETWORK_MODE_STORAGE_KEY } from "../modes"

function run(rendered: string | null) {
  if (rendered) document.documentElement.setAttribute("data-network-mode", rendered)
  else document.documentElement.removeAttribute("data-network-mode")
  new Function(networkModeBootstrapScript())()
}

function cookieMode() {
  return document.cookie.match(/(?:^|; )avana_network_mode=([^;]*)/)?.[1] ?? null
}

describe("network mode bootstrap", () => {
  const replace = vi.fn()

  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_AVANA_HOSTED_BUILD", "")
    sessionStorage.clear()
    document.cookie = "avana_network_mode=; max-age=0; path=/"
    replace.mockReset()
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...window.location, replace, reload: vi.fn(), href: "http://localhost/dashboard" },
    })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it("starts a new tab on Ethereum Sepolia and mirrors it into the cookie", () => {
    run("ethereum-sepolia")
    expect(sessionStorage.getItem(NETWORK_MODE_STORAGE_KEY)).toBe("ethereum-sepolia")
    expect(cookieMode()).toBe("ethereum-sepolia")
    expect(replace).not.toHaveBeenCalled()
  })

  it("keeps a tab in Sandbox across a refresh", () => {
    sessionStorage.setItem(NETWORK_MODE_STORAGE_KEY, "sandbox")
    run("sandbox")
    expect(cookieMode()).toBe("sandbox")
    expect(replace).not.toHaveBeenCalled()
  })

  it("reloads a new tab once when the server rendered another tab's Sandbox mode", () => {
    run("sandbox")
    expect(sessionStorage.getItem(NETWORK_MODE_STORAGE_KEY)).toBe("ethereum-sepolia")
    expect(cookieMode()).toBe("ethereum-sepolia")
    expect(replace).toHaveBeenCalledTimes(1)
    // The reloaded render still disagrees (cookies blocked): no reload loop.
    run("sandbox")
    expect(replace).toHaveBeenCalledTimes(1)
  })
})

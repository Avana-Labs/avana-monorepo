import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { networkModeBootstrapScript } from "../bootstrap-script"
import { rememberChainMode } from "../client"
import { LAST_CHAIN_MODE_STORAGE_KEY, NETWORK_MODE_STORAGE_KEY } from "../modes"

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
  const reload = vi.fn()

  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_AVANA_HOSTED_BUILD", "")
    sessionStorage.clear()
    localStorage.clear()
    document.cookie = "avana_network_mode=; max-age=0; path=/"
    replace.mockReset()
    reload.mockReset()
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...window.location, replace, reload, href: "http://localhost/dashboard" },
    })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it("starts a new tab on Sandbox and mirrors it into the cookie", () => {
    run("sandbox")
    expect(sessionStorage.getItem(NETWORK_MODE_STORAGE_KEY)).toBe("sandbox")
    expect(cookieMode()).toBe("sandbox")
    expect(replace).not.toHaveBeenCalled()
  })

  it("never remembers Sandbox, and ignores a remembered mode this build does not list", () => {
    rememberChainMode("sandbox")
    expect(localStorage.getItem(LAST_CHAIN_MODE_STORAGE_KEY)).toBeNull()

    vi.stubEnv("NEXT_PUBLIC_AVANA_HOSTED_BUILD", "1")
    localStorage.setItem(LAST_CHAIN_MODE_STORAGE_KEY, "anvil")
    run("sandbox")
    expect(sessionStorage.getItem(NETWORK_MODE_STORAGE_KEY)).toBe("sandbox")
    expect(replace).not.toHaveBeenCalled()
  })

  // R7: a mode remembered from a build that had it (or chosen by mistake) must not open where it has no deployment.
  it("opens Sandbox, not a remembered chain mode this build lists but does not deploy", () => {
    vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "31337")
    localStorage.setItem(LAST_CHAIN_MODE_STORAGE_KEY, "ethereum-sepolia")
    run("sandbox")
    expect(sessionStorage.getItem(NETWORK_MODE_STORAGE_KEY)).toBe("sandbox")
    expect(replace).not.toHaveBeenCalled()
  })
})

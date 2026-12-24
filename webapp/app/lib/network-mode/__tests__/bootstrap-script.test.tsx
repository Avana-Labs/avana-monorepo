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

  it("starts a new tab on the chain mode an onboarded wallet last used in this browser", () => {
    // A build deployed on Ethereum Sepolia.
    vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "11155111")
    rememberChainMode("ethereum-sepolia")
    // The server rendered the default for a request without this tab's cookie: one reload into the chain mode.
    run("sandbox")
    expect(sessionStorage.getItem(NETWORK_MODE_STORAGE_KEY)).toBe("ethereum-sepolia")
    expect(cookieMode()).toBe("ethereum-sepolia")
    expect(replace).toHaveBeenCalledTimes(1)
  })

  // Speed audit, 24 Dec: every new browser session loaded its first page twice, Sandbox and then Sepolia.
  it("leaves the server the remembered chain mode for the next session, and nothing on a first visit", () => {
    vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "11155111")
    document.cookie = "avana_last_chain_mode=; max-age=0; path=/"
    run("sandbox")
    expect(document.cookie).not.toContain("avana_last_chain_mode")

    // A browser that remembered the mode before the cookie existed gets it from its next new tab.
    sessionStorage.clear()
    localStorage.setItem(LAST_CHAIN_MODE_STORAGE_KEY, "ethereum-sepolia")
    run("ethereum-sepolia")
    expect(document.cookie).toContain("avana_last_chain_mode=ethereum-sepolia")
    expect(replace).not.toHaveBeenCalled()
    document.cookie = "avana_last_chain_mode=; max-age=0; path=/"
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

  it("keeps a tab in Sandbox across a refresh", () => {
    sessionStorage.setItem(NETWORK_MODE_STORAGE_KEY, "sandbox")
    run("sandbox")
    expect(cookieMode()).toBe("sandbox")
    expect(replace).not.toHaveBeenCalled()
  })

  it("opens a tab still saved on Base Sepolia, no longer listed, as a new tab would", () => {
    sessionStorage.setItem(NETWORK_MODE_STORAGE_KEY, "base-sepolia")
    localStorage.setItem(LAST_CHAIN_MODE_STORAGE_KEY, "base-sepolia")
    run("sandbox")
    expect(sessionStorage.getItem(NETWORK_MODE_STORAGE_KEY)).toBe("sandbox")
    expect(cookieMode()).toBe("sandbox")
    expect(replace).not.toHaveBeenCalled()
  })

  it("reloads a new tab once when the server rendered another tab's mode", () => {
    run("ethereum-sepolia")
    expect(sessionStorage.getItem(NETWORK_MODE_STORAGE_KEY)).toBe("sandbox")
    expect(cookieMode()).toBe("sandbox")
    expect(replace).toHaveBeenCalledTimes(1)
    // The reloaded render still disagrees (cookies blocked): no reload loop.
    run("ethereum-sepolia")
    expect(replace).toHaveBeenCalledTimes(1)
  })

  it("writes the cookie without blocking the page, and at once only when a reload has to carry it", () => {
    const set = vi.fn(async () => undefined)
    vi.stubGlobal("cookieStore", { set })
    sessionStorage.setItem(NETWORK_MODE_STORAGE_KEY, "sandbox")
    run("sandbox")
    expect(set).toHaveBeenCalledWith({ name: "avana_network_mode", value: "sandbox", path: "/", sameSite: "lax" })
    expect(cookieMode()).toBeNull()

    set.mockClear()
    run("ethereum-sepolia")
    expect(cookieMode()).toBe("sandbox")
    expect(set).not.toHaveBeenCalled()
    expect(replace).toHaveBeenCalledTimes(1)
    vi.unstubAllGlobals()
  })

  it("restores a back-forward cached page without a reload after an in-place switch", () => {
    sessionStorage.setItem(NETWORK_MODE_STORAGE_KEY, "ethereum-sepolia")
    run("ethereum-sepolia")
    // The switch lands in place: the tab, the cookie and the page all move to Sandbox.
    sessionStorage.setItem(NETWORK_MODE_STORAGE_KEY, "sandbox")
    document.documentElement.setAttribute("data-network-mode", "sandbox")
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }))
    expect(reload).not.toHaveBeenCalled()

    // The tab switched again on a later page: the restored page reloads into the tab's mode.
    sessionStorage.setItem(NETWORK_MODE_STORAGE_KEY, "ethereum-sepolia")
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }))
    expect(reload).toHaveBeenCalled()
  })
})

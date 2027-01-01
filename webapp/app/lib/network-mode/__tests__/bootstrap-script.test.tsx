import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { LAST_VISIT_MODE_STORAGE_KEY, networkModeBootstrapScript } from "../bootstrap-script"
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
      value: { ...window.location, replace, reload, href: "http://localhost/dashboard", pathname: "/dashboard", search: "", hash: "" },
    })
  })

  function arriveWith(search: string) {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...window.location, replace, reload, href: `http://localhost/${search}`, pathname: "/", search, hash: "" },
    })
    return vi.spyOn(window.history, "replaceState").mockImplementation(() => {})
  }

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

  // A mode remembered from a build that had it (or chosen by mistake) must not open where it has no deployment.
  it("opens Sandbox, not a remembered chain mode this build lists but does not deploy", () => {
    vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "31337")
    localStorage.setItem(LAST_CHAIN_MODE_STORAGE_KEY, "ethereum-sepolia")
    run("sandbox")
    expect(sessionStorage.getItem(NETWORK_MODE_STORAGE_KEY)).toBe("sandbox")
    expect(replace).not.toHaveBeenCalled()
  })

  // A visitor without a wallet who picked Sepolia opens a new tab on any page: it stays on Sepolia, as "/" does.
  it("opens a new tab on any page on the network used last", () => {
    vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "11155111")
    localStorage.setItem(LAST_VISIT_MODE_STORAGE_KEY, "ethereum-sepolia")
    for (const path of ["/earn", "/borrow", "/leverage", "/rewards"]) {
      sessionStorage.clear()
      Object.defineProperty(window, "location", {
        configurable: true,
        value: { ...window.location, replace, reload, href: `http://localhost${path}`, pathname: path, search: "", hash: "" },
      })
      run("ethereum-sepolia")
      expect(sessionStorage.getItem(NETWORK_MODE_STORAGE_KEY)).toBe("ethereum-sepolia")
      expect(cookieMode()).toBe("ethereum-sepolia")
    }
    expect(localStorage.getItem(LAST_VISIT_MODE_STORAGE_KEY)).toBe("ethereum-sepolia")
    expect(replace).not.toHaveBeenCalled()
  })

  it("opens a new tab on Sandbox when Sandbox was used last, even after a chain was remembered", () => {
    vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "11155111")
    localStorage.setItem(LAST_CHAIN_MODE_STORAGE_KEY, "ethereum-sepolia")
    localStorage.setItem(LAST_VISIT_MODE_STORAGE_KEY, "sandbox")
    run("sandbox")
    expect(sessionStorage.getItem(NETWORK_MODE_STORAGE_KEY)).toBe("sandbox")
  })

  // The website's Use Avana menu links each network: the link picks this tab's network once, then leaves the address.
  it("opens the network a link names, and drops it from the address", () => {
    vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "11155111")
    const replaceState = arriveWith("?network=ethereum-sepolia")
    run("sandbox")
    expect(sessionStorage.getItem(NETWORK_MODE_STORAGE_KEY)).toBe("ethereum-sepolia")
    expect(localStorage.getItem(LAST_CHAIN_MODE_STORAGE_KEY)).toBe("ethereum-sepolia")
    expect(replaceState).toHaveBeenCalledWith(null, "", "/")
    expect(replace).toHaveBeenCalled()
    replaceState.mockRestore()
  })

  it("a Sandbox link opens Sandbox even after a chain was remembered", () => {
    vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "11155111")
    sessionStorage.setItem(NETWORK_MODE_STORAGE_KEY, "ethereum-sepolia")
    const replaceState = arriveWith("?network=sandbox")
    run("sandbox")
    expect(sessionStorage.getItem(NETWORK_MODE_STORAGE_KEY)).toBe("sandbox")
    expect(replace).not.toHaveBeenCalled()
    replaceState.mockRestore()
  })

  it("ignores a linked network this build does not deploy, and still drops it", () => {
    vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "31337")
    const replaceState = arriveWith("?network=ethereum-sepolia")
    run("sandbox")
    expect(sessionStorage.getItem(NETWORK_MODE_STORAGE_KEY)).toBe("sandbox")
    expect(replaceState).toHaveBeenCalledWith(null, "", "/")
    replaceState.mockRestore()
  })

  describe("a returning visitor opening the root", () => {
    function openRoot(type: string, referrer = "") {
      Object.defineProperty(window, "location", {
        configurable: true,
        value: { ...window.location, replace, reload, origin: "http://localhost", href: "http://localhost/", pathname: "/", search: "", hash: "" },
      })
      Object.defineProperty(document, "referrer", { configurable: true, get: () => referrer })
      vi.spyOn(performance, "getEntriesByType").mockReturnValue([{ type } as unknown as PerformanceEntry])
    }

    afterEach(() => {
      vi.restoreAllMocks()
      Reflect.deleteProperty(document, "referrer")
    })

    it("shows a first visit the Trade page, and remembers the visit", () => {
      openRoot("navigate")
      run("sandbox")
      expect(replace).not.toHaveBeenCalled()
      expect(localStorage.getItem(LAST_VISIT_MODE_STORAGE_KEY)).toBe("sandbox")
    })

    it("opens the Portfolio on Sandbox when Sandbox was used last", () => {
      localStorage.setItem(LAST_VISIT_MODE_STORAGE_KEY, "sandbox")
      openRoot("navigate")
      run("sandbox")
      expect(replace).toHaveBeenCalledWith("/portfolio")
      expect(sessionStorage.getItem(NETWORK_MODE_STORAGE_KEY)).toBe("sandbox")
      expect(cookieMode()).toBe("sandbox")
    })

    it("opens the Portfolio on Sepolia when Sepolia was used last", () => {
      vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "11155111")
      localStorage.setItem(LAST_VISIT_MODE_STORAGE_KEY, "ethereum-sepolia")
      openRoot("navigate")
      run("sandbox")
      expect(replace).toHaveBeenCalledWith("/portfolio")
      expect(sessionStorage.getItem(NETWORK_MODE_STORAGE_KEY)).toBe("ethereum-sepolia")
      expect(cookieMode()).toBe("ethereum-sepolia")
    })

    it("opens Sandbox's Portfolio when the network used last has no deployment in this build", () => {
      vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "31337")
      localStorage.setItem(LAST_VISIT_MODE_STORAGE_KEY, "ethereum-sepolia")
      openRoot("navigate")
      run("sandbox")
      expect(replace).toHaveBeenCalledWith("/portfolio")
      expect(sessionStorage.getItem(NETWORK_MODE_STORAGE_KEY)).toBe("sandbox")
    })

    it("counts a browser that remembered a chain before as returning", () => {
      vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "11155111")
      localStorage.setItem(LAST_CHAIN_MODE_STORAGE_KEY, "ethereum-sepolia")
      openRoot("navigate")
      run("sandbox")
      expect(replace).toHaveBeenCalledWith("/portfolio")
      expect(sessionStorage.getItem(NETWORK_MODE_STORAGE_KEY)).toBe("ethereum-sepolia")
    })

    it("keeps the Trade page on a reload, a back step and a link inside the app", () => {
      localStorage.setItem(LAST_VISIT_MODE_STORAGE_KEY, "sandbox")
      for (const [type, referrer] of [["reload", ""], ["back_forward", ""], ["navigate", "http://localhost/earn"]] as const) {
        openRoot(type, referrer)
        run("sandbox")
      }
      expect(replace).not.toHaveBeenCalled()
    })

    it("keeps any other address", () => {
      localStorage.setItem(LAST_VISIT_MODE_STORAGE_KEY, "sandbox")
      openRoot("navigate")
      Object.defineProperty(window, "location", {
        configurable: true,
        value: { ...window.location, replace, reload, href: "http://localhost/earn", pathname: "/earn", search: "", hash: "" },
      })
      run("sandbox")
      Object.defineProperty(window, "location", {
        configurable: true,
        value: { ...window.location, replace, reload, href: "http://localhost/?action=swap", pathname: "/", search: "?action=swap", hash: "" },
      })
      run("sandbox")
      expect(replace).not.toHaveBeenCalled()
    })

    it("keeps a phone on Swap", () => {
      localStorage.setItem(LAST_VISIT_MODE_STORAGE_KEY, "sandbox")
      openRoot("navigate")
      const matchMedia = vi.fn((query: string) => ({ matches: query === "(max-width: 767px)" }) as MediaQueryList)
      vi.stubGlobal("matchMedia", matchMedia)
      run("sandbox")
      vi.unstubAllGlobals()
      expect(matchMedia).toHaveBeenCalled()
      expect(replace).not.toHaveBeenCalled()
      expect(sessionStorage.getItem(NETWORK_MODE_STORAGE_KEY)).toBe("sandbox")
    })
  })
})

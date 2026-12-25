export const DETAIL_SIDEBAR_QUERY = "(min-width: 1024px)"

type SessionProvidersModule = typeof import("@/app/components/avana-session-providers")

let runtime: Promise<SessionProvidersModule> | null = null

export function loadProductSessionRuntime(): Promise<SessionProvidersModule> {
  if (!runtime) {
    const load = import("@/app/components/avana-session-providers")
    runtime = load
    load.catch(() => {
      if (runtime === load) runtime = null
    })
  }
  return runtime
}

type SandboxProvidersModule = typeof import("@/app/lib/sandbox-mode/sandbox-session-providers")

let sandboxProviders: Promise<SandboxProvidersModule> | null = null

export function loadSandboxSessionProviders(): Promise<SandboxProvidersModule> {
  if (!sandboxProviders) {
    const load = import("@/app/lib/sandbox-mode/sandbox-session-providers")
    sandboxProviders = load
    load.catch(() => {
      if (sandboxProviders === load) sandboxProviders = null
    })
  }
  return sandboxProviders
}

type ChainProvidersModule = typeof import("@/app/components/chain-session-tree")

let chainProviders: Promise<ChainProvidersModule> | null = null

/** Loads a chain mode's sessions (viem, the protocol ABIs, the chain readers), which a Sandbox page never runs. */
export function loadChainSessionProviders(): Promise<ChainProvidersModule> {
  if (!chainProviders) {
    const load = import("@/app/components/chain-session-tree")
    chainProviders = load
    load.catch(() => {
      if (chainProviders === load) chainProviders = null
    })
  }
  return chainProviders
}

export function startProductSessionRuntime(sandbox: boolean) {
  // Unit tests render the layout's providers without the session's code.
  if (process.env.NODE_ENV === "test" || typeof window === "undefined") return
  loadProductSessionRuntime().catch(() => undefined)
  if (sandbox) loadSandboxSessionProviders().catch(() => undefined)
  else loadChainSessionProviders().catch(() => undefined)
}

/** Starts the load where a sidebar shows (desktop widths); phones never mount the sidebar's session. */
export function preloadProductSessionRuntime() {
  // Unit tests render the shell and the page without the session's code.
  if (process.env.NODE_ENV === "test") return
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return
  if (!window.matchMedia(DETAIL_SIDEBAR_QUERY).matches) return
  loadProductSessionRuntime().catch(() => undefined)
}

# Network modes

The Network menu in Preferences (desktop) and the mobile menu switch the app between **network modes**:

- **Chain modes** (Anvil, Ethereum Sepolia, Base Sepolia) run against a deployment of the Avana contracts, with a connected wallet.
- **Sandbox** runs every product on a simulated $1M portfolio in the browser tab. It needs no wallet, sign-in or signature, and nothing is sent to a chain.

## Running it

| Variable | Effect |
|---|---|
| `NEXT_PUBLIC_AVANA_SANDBOX_MODE=1` | Shows the network-mode list, including Sandbox. Unset, the app keeps its plain chain list. |

Development builds list Anvil, Sandbox, Ethereum Sepolia and Base Sepolia; production builds list Ethereum Sepolia, Base Sepolia and Sandbox. Ethereum Sepolia is the default. A chain mode with no deployment configured renders read-only empty states.

## How it works

- **Per-tab state.** The mode lives in `sessionStorage` (`avana.network-mode`), so a refresh keeps it, a new tab starts on the default, and closing the tab ends the Sandbox portfolio. A session cookie (`avana_network_mode`) mirrors it for server renders (`readNetworkMode`); an inline head script (`networkModeBootstrapScript`) keeps the cookie in step with the tab before first paint.
- **One switch handler.** `switchNetworkMode` stores the mode and opens the Dashboard with a full navigation, so every client, cache and unsubmitted review is rebuilt for the new mode. Submitted transactions keep tracking on their own chain. An overlay covers the switch and offers Retry after 20 seconds; it respects reduced motion.
- **One screen per product.** The Sandbox engine, catalog and product engines live in `webapp/sandbox/` (alias `@sandbox/`). Screens are shared:
  - browser reads go through a Sandbox Convex client (`sandbox-mode/convex-client.ts`) that answers `useQuery(api.…)` from the tab's engine;
  - server reads use the Sandbox snapshot, and long-lived caches are keyed by mode;
  - Borrow, Lend, Swap, Loop and Umbrella sessions are swapped for Sandbox adapters behind the same contexts;
  - reads whose name or shape differs are mapped in `sandbox-mode/translations.ts`.

  A change to a shared screen therefore applies to every mode.
- **Notice.** Each Sandbox page load shows "You're in Sandbox. All activity is simulated." Any click, tap or Escape dismisses it, and the header keeps the active mode visible.

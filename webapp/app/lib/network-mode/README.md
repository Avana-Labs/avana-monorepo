# Network modes

The header's Sandbox | chain switch (desktop) and the mobile menu's Network row switch the app between **network modes**:

- **Chain modes** (Ethereum Sepolia; Anvil for local development) run against a deployment of the Avana contracts, with a connected wallet. The testnet runs on Ethereum Sepolia only: the Base Sepolia mode stays defined in `modes.ts` but no build lists it.
- **Sandbox** runs every product on a simulated $1M portfolio in the browser tab. It needs no wallet, sign-in or signature, and nothing is sent to a chain.

## Running it

| Variable | Effect |
|---|---|
| `NEXT_PUBLIC_AVANA_SANDBOX_MODE=1` | Shows the network-mode list, including Sandbox. Unset, the app keeps its plain chain list. |

Every build lists Ethereum Sepolia and Sandbox. Anvil is listed only in a developer build whose Ethereum chain is a local Anvil chain (`NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID` 31337 or 31338, as the local stack sets), so local development keeps its chain mode; a hosted build never lists it. Sandbox is the default: a new visitor lands there. A new tab, on any page, opens on the network this browser used last (`avana.network-mode.last-visit`: Sandbox, or a chain mode this build deploys), else on the chain mode a wallet last finished onboarding on (`avana.network-mode.last-chain`) when this build deploys it, else on Sandbox. A chain mode with no deployment configured renders read-only empty states, so the header switch and /onboarding use `SWITCH_CHAIN_MODE` (Ethereum Sepolia) when it is deployed, else the build's first deployed chain mode (`defaultChainMode` in `modes.ts`: Anvil on the local chain). The Sandbox notice always opens Ethereum Sepolia, the real testnet (`tryTestnetMode` in `try-testnet.ts`).

A build serves one deployment per chain view. Ethereum Sepolia mode is deployed when the build's `NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID` is 11155111; its contract addresses come from that build's Convex deployment (`deployments.setFromManifest` with the Sepolia release manifest, see `services/convex/README.md`), its Umbrella deployment from `NEXT_PUBLIC_AVANA_UMBRELLA_DEPLOYMENTS`, and its explorer is https://sepolia.etherscan.io.

## How it works

- **Per-tab state.** The mode lives in `sessionStorage` (`avana.network-mode`), so a refresh keeps it, a new tab starts on the default, and closing the tab ends the Sandbox portfolio. A session cookie (`avana_network_mode`) mirrors it for server renders (`readNetworkMode`); a request without it renders the mode a new tab opens on, from a year-long copy of the last chain mode (`avana_last_chain_mode`), so a returning Sepolia user's first page is not loaded twice; an inline head script (`networkModeBootstrapScript`) keeps the cookie in step with the tab before first paint, reloads once a page whose server render used another tab's mode, and reloads a page restored from the back-forward cache in another mode.
- **One switch handler, in place.** `useSwitchNetworkMode` (Network menu, mobile menu, switch banner) keeps the user on the current page:
  1. it saves the mode to `sessionStorage` and the cookie, and the switch store (`useNetworkSwitch`) shows the destination in the header and menu at once;
  2. `router.refresh()` renders the server components (and the root layout's `NetworkModeProvider`) for the new cookie;
  3. when that render arrives, `ConditionalSiteChrome` mounts the page's client tree again under a key of the mode, so Convex clients and subscriptions, product sessions, the Sandbox session providers and unsubmitted reviews start fresh; the header stays mounted.

  A page that names a market of one deployment (market details, action flows) or a Sandbox receipt opens the Dashboard instead. Submitted transactions keep tracking on their own chain.
- **Switch progress.** A slim brand line runs along the top of the viewport and a short status sits under the wallet pill ("Switching to Ethereum Sepolia…", or "Funding your Sandbox…" when a tab first opens Sandbox and funds its $1M portfolio). Sections show their own loading states, and the new tree fades in. The switch lands once the new server render is on screen and, in Sandbox, the tab's engine is up. After 20 seconds, or when the Sandbox engine fails to start, an inline banner offers Retry (the tree mounts again, with a fresh Sandbox engine) and a way back to the previous mode.
- **Module-level readers.** `currentNetworkMode()` reads `<html data-network-mode>`, which `NetworkModeProvider` keeps equal to the mode being rendered. A store derived from the mode subscribes with `onNetworkModeChange` (the active chain view does).
- **One screen per product.** The Sandbox engine, catalog and product engines live in `webapp/sandbox/` (alias `@sandbox/`). Screens are shared:
  - browser reads go through a Sandbox Convex client (`sandbox-mode/convex-client.ts`) that answers `useQuery(api.…)` from the tab's engine;
  - server reads use the Sandbox snapshot, and long-lived caches are keyed by mode;
  - Borrow, Lend, Swap, Loop and Umbrella sessions are swapped for Sandbox adapters behind the same contexts;
  - reads whose name or shape differs are mapped in `sandbox-mode/translations.ts`.

  A change to a shared screen therefore applies to every mode.
- **Notice.** Each page load, and each switch as it lands, shows the mode's notice: "You're in Sandbox. All activity is simulated." in Sandbox, "You're on Ethereum Sepolia. Testnet tokens have no real value." on a testnet (Anvil has none). Its close button or Escape dismisses it, and the header keeps the active mode visible. In Sandbox it offers "Try the real testnet on Sepolia": the tab switches to Ethereum Sepolia and, once the switch lands, the wallet's connect opens, which leads into the testnet's one onboarding page.

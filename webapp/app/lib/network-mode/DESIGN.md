# Network modes and the Sandbox

Status: decided (2026-12-01).

## Decision

Avana Labs decided that the app's Preferences → Network list selects a **network mode**:

| Build | Modes, in menu order | Default |
|---|---|---|
| Developer | Anvil, Sandbox, Ethereum Sepolia, Base Sepolia | Ethereum Sepolia |
| Hosted (Vercel) | Ethereum Sepolia, Base Sepolia, Sandbox | Ethereum Sepolia |

A chain mode runs on a deployment of the Avana contracts: the wallet, the two routers and services/convex. **Sandbox** runs every product on a simulated $1M portfolio in the open browser tab, with no wallet, sign-in or signature. The list sits behind `NEXT_PUBLIC_AVANA_SANDBOX_MODE=1`; with the flag off, the build's chain list is unchanged.

### Mode lives in the tab

The mode is stored in `sessionStorage` (`avana.network-mode`). That gives the behaviour the product asks for:

- A refresh keeps the mode and the Sandbox portfolio.
- Switching between Sepolia and Sandbox in the same tab keeps both.
- Closing the tab ends the Sandbox session.
- A new tab starts on Ethereum Sepolia with a fresh portfolio.

Nothing is kept per account or across the browser.

### Server renders read the mode

The tab also mirrors the mode into a session cookie (`avana_network_mode`). Server renders read the cookie (`readNetworkMode`) and set `data-network-mode` on `<html>`.

An inline head script (`networkModeBootstrapScript`) runs before first paint and keeps the cookie equal to the tab's mode. It reloads the page once when a server render used another tab's mode:

- a new tab opened while another tab was in Sandbox;
- a page restored from the back-forward cache after a switch.

### One switch handler

`switchNetworkMode` is the only handler, and the desktop Preferences menu and the mobile menu both call it. It:

1. stores the tab's mode and the cookie;
2. records the pending switch;
3. opens the destination's Dashboard with a full navigation.

The full navigation is deliberate. Unsubmitted reviews and quotes live only in page memory, so they are dropped. Every client, cache and market read is rebuilt for the new mode. Submitted transactions keep tracking on their own chain, because their intents are server records keyed by chain id.

The switch overlay recovers the Sandbox onboarding steps (ThinkingSteps, the funding steps, the progress rail):

- It shows "Opening Sandbox…" or "Switching to Ethereum Sepolia…" until the Dashboard reports ready (`markNetworkDashboardReady`).
- After 20 seconds it offers Retry and a way back.
- Under reduced motion it drops the spinner, the rail transition and the reveal animation.

Each Sandbox page load shows "You're in Sandbox. All activity is simulated." The notice never blocks, and any click, tap or Escape dismisses it. The header's Sandbox wallet pill keeps the active mode visible.

### One implementation per screen

The Sandbox engine, its full market catalog and data, and its product engines are imported whole into `webapp/sandbox/`, under the `@sandbox/` alias. The catalog is never trimmed to match a testnet. The app's screens are not duplicated. On a Sandbox page:

- **Browser reads:** the Convex client is a Sandbox client (`sandbox-mode/convex-client.ts`). It answers the screens' `useQuery(api.…)` reads from the tab's engine and snapshot, re-running them when the engine changes.
- **Server reads:** `publicConvexClient` reads the Sandbox snapshot. Caches that outlive a request are keyed by mode.
- **Sessions:** Borrow, Lend and Swap run on the Sandbox's own sessions, which are handed to the app's session contexts.
  - Loop runs the app's Loop session with a Sandbox adapter: the Sandbox's Multiply markets appear on the Loop tabs.
  - Umbrella reads the Sandbox's Umbrella markets through the same Umbrella context.
- **Translations:** reads with a different name or shape (`sandbox-mode/translations.ts`) are answered in the shape the screens expect.

A later change to a shared screen therefore applies to every network and to Sandbox; only the data differs.

A chain mode the build has no deployment for renders read-only empty states and says so on the Dashboard. A guest on a chain mode sees the Dashboard read-only with Connect wallet; a wallet that has not finished onboarding sees it with Finish setup, which opens `/onboarding`.

## Objections considered

**"Keep the mode in localStorage like the old Network preference."** Rejected. The product requires a new tab to open on Sepolia and the Sandbox to end with its tab. localStorage is shared by every tab and outlives the browser session.

**"Key server renders on a URL segment (`/sandbox/...`) instead of a cookie."** Rejected. Every link, redirect and route would need a second form, and shared screens would fork by route. A cookie carries the mode with no change to any URL. The head script keeps it equal to the tab's mode, so a second tab cannot steer the first.

**"Switch with a client-side route change instead of a full navigation."** Rejected. Module-level clients, price caches and wallet reads would have to be torn down and rebuilt by hand, and anything missed would leak one mode's data into the other. A navigation rebuilds all of it, and the overlay covers the moment it takes.

**"Port the Sandbox screens as a second UI."** Rejected. The app's screens carry the newer UI decisions (focus, currency formatting, label wrapping, live fee reviews, on-chain receipts, the Loop page). Two implementations would drift with every UI change. Serving Sandbox data through the app's existing read and session seams keeps one screen per product.

**"Trim the Sandbox catalog to the testnet markets."** Rejected. The Sandbox shows Avana at full scale: every Lend, Borrow, Multiply and Umbrella market of its catalog is kept.

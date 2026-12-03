import { expect, test } from "@playwright/test"
import { onboardLocalWallet } from "./helpers/siwe-auth"

/**
 * Guests browse `/` on the live, unauthenticated Convex feed, so a sync socket is expected.
 * What must never happen for a guest is a SIWE access-token mint.
 *
 * For a production-equivalent closed-gate proof, set:
 *   AVANA_GUEST_CLOSED_GATE_E2E=1
 *   PLAYWRIGHT_BASE_URL=<prod-like server without NEXT_PUBLIC_PLAYWRIGHT_TEST_MODE>
 * and skip starting the default open-gate webServer (`reuseExistingServer`).
 */
test("guest home does not request a SIWE token", async ({ page }) => {
  const tokenRequests: string[] = []
  page.on("request", (request) => {
    if (request.url().includes("/api/siwe/token")) tokenRequests.push(request.url())
  })
  await page.goto("/")
  await page.waitForTimeout(2500)
  expect(tokenRequests).toEqual([])
})

test("closed-gate guest home keeps the wallet SDK out of initial scripts", async ({ page }) => {
  test.skip(
    process.env.AVANA_GUEST_CLOSED_GATE_E2E !== "1",
    "Set AVANA_GUEST_CLOSED_GATE_E2E=1 against a server without NEXT_PUBLIC_PLAYWRIGHT_TEST_MODE.",
  )

  const response = await page.goto("/", { waitUntil: "domcontentloaded" })
  expect(response?.ok()).toBeTruthy()
  const html = await page.content()
  expect(html).not.toMatch(/avana\.siwe\.token\.v1/)
  expect(html.toLowerCase()).not.toContain('"jwt"')

  const scriptSrcs = await page
    .locator("script[src]")
    .evaluateAll((nodes) => nodes.map((node) => (node as HTMLScriptElement).src).filter(Boolean))
  const bodies = await Promise.all(
    scriptSrcs.slice(0, 40).map(async (src) => {
      try {
        const res = await page.request.get(src)
        return res.ok() ? await res.text() : ""
      } catch {
        return ""
      }
    }),
  )
  const joined = bodies.join("\n")
  expect(joined).not.toMatch(/\bwagmi\b/)
  // Numeric helpers carry viem version metadata. Wallet RPC methods identify the wallet runtime.
  expect(joined).not.toMatch(/wallet_requestPermissions|wallet_switchEthereumChain|wallet_sendCalls/)
  expect(joined).not.toMatch(/connectkit/i)
})

test("signed-in Dashboard authenticates Convex once and does not remove active queries", async ({ page }) => {
  test.skip(!process.env.AVANA_HANDSHAKE_E2E, "set AVANA_HANDSHAKE_E2E=1 against a real SIWE + Convex session")

  await onboardLocalWallet(page)
  const frames: string[] = []
  page.on("websocket", (ws) => {
    if (!new URL(ws.url()).pathname.endsWith("/sync")) return
    ws.on("framesent", (event) => {
      frames.push(event.payload)
    })
  })
  await page.reload({ waitUntil: "domcontentloaded" })
  await expect(page.getByRole("button", { name: "Sign out everywhere", exact: true })).toBeVisible({ timeout: 30_000 })
  await expect
    .poll(() => frames.filter((frame) => frame.includes('"Authenticate"')).length, { timeout: 20_000 })
    .toBe(1)
  const authenticate = frames.filter((frame) => frame.includes('"Authenticate"'))
  const removes = frames.filter((frame) => frame.includes('"Remove"'))
  expect(authenticate.length, `Authenticate frames: ${authenticate.length}`).toBe(1)
  expect(removes, "no ModifyQuerySet Remove on first load").toEqual([])
})

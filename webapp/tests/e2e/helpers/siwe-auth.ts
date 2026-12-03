import { generatePrivateKey, privateKeyToAccount } from "viem/accounts"
import { createSiweMessage } from "viem/siwe"
import { expect } from "@playwright/test"
import type { APIRequestContext, Page } from "@playwright/test"

/**
 * Install a real HttpOnly `avana_siwe` session for Playwright.
 * Replaces the legacy `sessionStorage` JWT helper that auth-store no longer reads.
 */
export function walletFromAuthToken(token: string) {
  const payload = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString()) as {
    wallet?: string
    sub?: string
  }
  return (payload.wallet ?? payload.sub ?? "").toLowerCase()
}

export async function installSiweSession(
  page: Page,
  token: string,
  options?: { request?: APIRequestContext; origin?: string },
) {
  const wallet = walletFromAuthToken(token)
  const request = options?.request ?? page.request
  const origin =
    options?.origin ?? process.env.PLAYWRIGHT_BASE_URL ?? `http://127.0.0.1:${process.env.PLAYWRIGHT_PORT ?? "3000"}`
  const headers: Record<string, string> = {
    "content-type": "application/json",
    origin,
  }
  const secret = process.env.AVANA_E2E_SESSION_SECRET?.trim()
  if (secret) headers["x-avana-e2e-secret"] = secret

  const response = await request.post("/api/siwe/e2e-session", {
    data: { wallet, token },
    headers,
  })
  if (!response.ok()) {
    throw new Error(`Failed to install SIWE session (${response.status()}): ${await response.text()}`)
  }
  return wallet
}

/** Sign into a loopback deployment using a fresh test wallet and normal SIWE endpoints. */
export async function signInLocalWallet(page: Page) {
  const origin = process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:3000"
  const url = new URL(origin)
  if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    throw new Error("Local wallet setup requires a loopback URL")
  const account = privateKeyToAccount(generatePrivateKey())
  const chainId = Number(process.env.PLAYWRIGHT_SIWE_CHAIN_ID ?? "31337")
  const nonceResponse = await page.request.get(`${origin}/api/siwe/nonce`, {
    headers: { "Sec-Fetch-Site": "same-origin" },
  })
  expect(nonceResponse.ok(), "SIWE nonce endpoint").toBe(true)
  const { nonce } = await nonceResponse.json()
  const message = createSiweMessage({
    address: account.address,
    domain: url.host,
    uri: origin,
    version: "1",
    chainId,
    nonce,
    issuedAt: new Date(),
  })
  const response = await page.request.post(`${origin}/api/siwe/verify`, {
    headers: { origin },
    data: { message, signature: await account.signMessage({ message }) },
  })
  expect(
    response.ok(),
    `SIWE verification returned ${response.status()}: ${response.ok() ? "" : await response.text()}`,
  ).toBe(true)
  return account.address.toLowerCase()
}

/** Enter the testnet from its one onboarding page; the faucet, where one runs, funds the wallet in the background. */
export async function onboardLocalWallet(page: Page) {
  await signInLocalWallet(page)
  await page.goto("/portfolio", { waitUntil: "domcontentloaded" })
  await page.getByRole("button", { name: /^Enter the (testnet|Sepolia experience)$/ }).click({ timeout: 30_000 })
  // The Portfolio's tabs are named by their label and row count ("Wallet 3").
  await expect(page.getByRole("tab", { name: /^Wallet\b/ })).toBeVisible({ timeout: 30_000 })
}

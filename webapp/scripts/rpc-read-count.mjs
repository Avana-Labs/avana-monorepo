/**
 * Counts what one wallet's page costs in chain reads, on a local build (S7-107).
 *
 *   node scripts/rpc-read-count.mjs [--base http://localhost:3210] [--wallet 0x…] [--out file.json]
 *        [--pages borrow,loop,portfolio,lend] [--load 25] [--idle 60] [--hidden 30] [--confirm 40] [--cold] [--strict]
 *
 * It opens each page on Ethereum Sepolia with a READ-ONLY wallet: the injected provider names an address and refuses
 * every method that signs or sends. The page's sign-in is shown in this browser only (the wallet's name, no token), so
 * the server and Convex still treat it as a guest; nothing is signed anywhere.
 *
 * Per phase it counts the POSTs to /api/rpc, the JSON-RPC calls in them, the contract reads once Multicall3 batches are
 * unpacked, and how many of those reads are different. Phases: page load, idle, a hidden tab, and the refresh the app
 * runs by itself after a confirmed action (its own refresh events; no transaction). Convex messages, console output of
 * our own origin and DevTools issues are counted too; `--strict` exits 1 when the console or the Issues tab is not empty.
 */
import fs from "node:fs"
import process from "node:process"
import { chromium } from "@playwright/test"
import { decodeFunctionData, multicall3Abi } from "viem"

const args = Object.fromEntries(
  process.argv.slice(2).flatMap((arg, i, all) => (arg.startsWith("--") ? [[arg.slice(2), all[i + 1]?.startsWith("--") ? true : (all[i + 1] ?? true)]] : [])),
)
const BASE = String(args.base ?? "http://localhost:3210").replace(/\/$/, "")
const WALLET = String(args.wallet ?? "0x374409E81F1DC0B627B130a6e2B4396DBaF6d8DD")
const PAGES = String(args.pages ?? "borrow,loop,portfolio,lend").split(",")
const seconds = (name, fallback) => Number(args[name] ?? fallback)
const LOAD_S = seconds("load", 25)
const IDLE_S = seconds("idle", 60)
const HIDDEN_S = seconds("hidden", 30)
const CONFIRM_S = seconds("confirm", 40)
const CHAIN_ID = 11155111

if (!["localhost", "127.0.0.1", "[::1]"].includes(new URL(BASE).hostname)) {
  throw new Error("This check shows a wallet as signed in without a signature: run it on a local build only.")
}

/** Runs in the page before its own scripts: the read-only wallet, the tab's network and the shown sign-in. */
function installWallet({ wallet, chainId }) {
  const READS = {
    eth_accounts: () => [wallet],
    eth_requestAccounts: () => [wallet],
    eth_chainId: () => `0x${chainId.toString(16)}`,
    net_version: () => String(chainId),
    wallet_switchEthereumChain: () => null,
    wallet_getPermissions: () => [{ parentCapability: "eth_accounts" }],
    wallet_requestPermissions: () => [{ parentCapability: "eth_accounts" }],
  }
  window.__refused = []
  const provider = {
    isMetaMask: true,
    on: () => provider,
    removeListener: () => provider,
    request: async ({ method }) => {
      if (READS[method]) return READS[method]()
      window.__refused.push(method)
      throw Object.assign(new Error("Read-only wallet: refused"), { code: 4001 })
    },
  }
  window.ethereum = provider
  const info = { uuid: "5f2b6f0e-7c0a-4c6b-9d2e-000000000001", name: "Read-only wallet", icon: "data:image/svg+xml,<svg/>", rdns: "io.metamask" }
  const announce = () => window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({ info, provider }) }))
  window.addEventListener("eip6963:requestProvider", announce)
  announce()

  sessionStorage.setItem("avana.network-mode", "ethereum-sepolia")
  document.cookie = "avana_network_mode=ethereum-sepolia; path=/; SameSite=Lax"
  localStorage.setItem("wagmi.recentConnectorId", '"io.metamask"')

  let hidden = false
  Object.defineProperty(document, "visibilityState", { get: () => (hidden ? "hidden" : "visible") })
  Object.defineProperty(document, "hidden", { get: () => hidden })
  window.__setHidden = (value) => {
    hidden = value
    document.dispatchEvent(new Event("visibilitychange"))
  }

  // The auth store takes another tab's sign-in from this storage event: the wallet's name only, never a token.
  const signIn = () =>
    window.dispatchEvent(
      new StorageEvent("storage", { key: "avana.siwe.event.v2", newValue: JSON.stringify({ session: { wallet: wallet.toLowerCase() } }) }),
    )
  const timer = setInterval(signIn, 25)
  setTimeout(() => clearInterval(timer), 6000)

  // When the last loading placeholder went away: the page's own data is on screen.
  window.__settledAt = null
  window.__connectedAt = null
  const watch = () => {
    const busy = [...document.querySelectorAll('.animate-pulse,[data-slot="skeleton"],[aria-busy="true"]')].some((el) => el.offsetParent !== null)
    if (busy || !document.body || document.readyState === "loading") window.__settledAt = null
    else if (window.__settledAt === null) window.__settledAt = Math.round(performance.now())
    if (window.__connectedAt === null && document.body?.innerText.toLowerCase().includes(wallet.slice(0, 4).toLowerCase())) {
      window.__connectedAt = Math.round(performance.now())
    }
  }
  setInterval(watch, 50)
}

/** The reads in one RPC body: each Multicall3 batch counts as the reads inside it. */
function readsOf(body) {
  const calls = Array.isArray(body) ? body : [body]
  const reads = []
  for (const call of calls) {
    const tx = call.params?.[0]
    if (call.method !== "eth_call" || !tx?.data) {
      reads.push({ key: `${call.method}:${JSON.stringify(call.params ?? [])}`, label: call.method })
      continue
    }
    let inner = null
    try {
      const { functionName, args: decoded } = decodeFunctionData({ abi: multicall3Abi, data: tx.data })
      if (functionName === "aggregate3") inner = decoded[0].map((entry) => ({ to: entry.target, data: entry.callData }))
    } catch {
      // Not a batch: a read of its own.
    }
    for (const { to, data } of inner ?? [tx]) {
      reads.push({ key: `${String(to).toLowerCase()}:${data.toLowerCase()}`, label: data.slice(0, 10) })
    }
  }
  return { calls: calls.length, reads }
}

function summary(entries, durationS) {
  const reads = entries.flatMap((entry) => entry.reads)
  const counts = new Map()
  for (const read of reads) counts.set(read.key, (counts.get(read.key) ?? 0) + 1)
  const labels = new Map()
  for (const read of reads) labels.set(read.label, (labels.get(read.label) ?? 0) + 1)
  return {
    seconds: durationS,
    requests: entries.length,
    calls: entries.reduce((sum, entry) => sum + entry.calls, 0),
    reads: reads.length,
    unique: counts.size,
    mostRepeated: Math.max(0, ...counts.values()),
    top: [...labels].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([label, n]) => `${label}×${n}`).join(" "),
    timeline: entries.map((entry) => Math.round(entry.t / 100) / 10),
  }
}

/** Asks the app for the refresh it runs when a transaction confirms, through its own modules (dev build only). */
async function confirmAction(page) {
  // The block the action is "mined" in: the chain's head now, asked for outside the page so it is not counted.
  const head = await fetch(`${BASE}/api/rpc/ethereum`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: BASE, "x-forwarded-for": "rpc-read-count" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] }),
  }).then((response) => response.json()).then((reply) => reply.result, () => null)
  if (!head) return "no head block"
  return page.evaluate(async (head) => {
    const run = await new Promise((resolve) => {
      const id = 999_000_000 + Math.floor(Math.random() * 1000)
      ;(globalThis.TURBOPACK ??= []).push(["rpc-read-count.js", id, (context) => resolve(context)])
      globalThis.TURBOPACK.push(["rpc-read-count.js", { otherChunks: [], runtimeModuleIds: [id] }])
      setTimeout(() => resolve(null), 3000)
    })
    if (!run) return "no module access"
    const names = [...run.M.keys()].map(String)
    const find = (path) => names.find((name) => name.includes(path) && name.includes("app-client") && !name.includes("facade"))
    const steps = find("/app/lib/routers/wallet-steps.ts")
    const refs = find("/app/lib/borrow-system/chain-refs.ts")
    if (!steps || !refs) return `modules not found (${names.length})`
    const walletSteps = run.i(steps)
    const chainRefs = run.i(refs)
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
    // Sent, then mined, then the action's own refresh: the order chain-execution-viem and the sessions run them in.
    walletSteps.reportChainProgress({ sentAt: Date.now() })
    walletSteps.reportChainProgress({ hash: `0x${"1".repeat(64)}`, chainId: 11155111 })
    await wait(2_000)
    walletSteps.reportChainProgress({ block: BigInt(head) })
    chainRefs.requestBorrowPositionsRefresh()
    return "ok"
  }, head)
}

const browser = await chromium.launch()
process.on("uncaughtException", (error) => {
  console.error(String(error).slice(0, 400))
  void browser.close().finally(() => process.exit(1))
})
const report = { base: BASE, at: new Date().toISOString(), pages: {} }
let unclean = 0

for (const name of PAGES) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  await context.addCookies([{ name: "avana_network_mode", value: "ethereum-sepolia", url: BASE }])
  await context.addInitScript(installWallet, { wallet: WALLET, chainId: CHAIN_ID })
  // No token is ever minted: a 503 keeps the shown wallet, where a 401 would sign it out.
  // Intercepting a request turns the browser's cache off, which makes Chrome report every preload as unused: the console
  // check answers it inside the page instead.
  if (args.strict) {
    await context.addInitScript(() => {
      const send = window.fetch
      window.fetch = (input, init) =>
        String(input?.url ?? input).includes("/api/siwe/token") ? Promise.resolve(new Response("", { status: 503 })) : send(input, init)
    })
  } else {
    await context.route("**/api/siwe/token", (route) => route.fulfill({ status: 503, body: "" }))
  }
  const page = await context.newPage()
  const rpc = []
  const api = new Map()
  const convex = { sent: 0, received: 0, bytes: 0, functions: new Map() }
  const consoleLines = []
  const issues = []
  let start = Date.now()

  page.on("request", (request) => {
    const url = new URL(request.url())
    if (url.origin === BASE && url.pathname.startsWith("/api/")) api.set(url.pathname, (api.get(url.pathname) ?? 0) + 1)
    if (request.method() !== "POST" || !url.pathname.startsWith("/api/rpc/")) return
    try {
      const { calls, reads } = readsOf(JSON.parse(request.postData() ?? "[]"))
      rpc.push({ t: Date.now() - start, at: Date.now(), calls, reads })
    } catch {
      rpc.push({ t: Date.now() - start, at: Date.now(), calls: 1, reads: [] })
    }
  })
  page.on("websocket", (socket) => {
    if (!socket.url().includes("/api/")) return
    socket.on("framesent", ({ payload }) => {
      convex.sent++
      try {
        const message = JSON.parse(String(payload))
        for (const change of message.modifications ?? []) if (change.udfPath) convex.functions.set(change.udfPath, (convex.functions.get(change.udfPath) ?? 0) + 1)
        if (message.udfPath) convex.functions.set(message.udfPath, (convex.functions.get(message.udfPath) ?? 0) + 1)
      } catch {
        // A binary frame: counted only.
      }
    })
    socket.on("framereceived", ({ payload }) => {
      convex.received++
      convex.bytes += String(payload).length
    })
  })
  page.on("console", (message) => {
    if (!["error", "warning"].includes(message.type())) return
    const from = message.location().url
    if (from && !from.startsWith(BASE) && /^https?:|^chrome-extension:/.test(from)) return
    const text = message.text().slice(0, 300)
    // The one answer this check itself fakes.
    if (text.includes("503") && from.includes("/api/siwe/token")) return
    consoleLines.push(`${message.type()}: ${text}${from && !text.includes(from) ? ` (${from.slice(0, 160)})` : ""}`)
  })
  page.on("pageerror", (error) => consoleLines.push(`exception: ${String(error).slice(0, 300)}`))
  const cdp = await context.newCDPSession(page)
  cdp.on("Audits.issueAdded", ({ issue }) => issues.push(`${issue.code}: ${JSON.stringify(issue.details).slice(0, 200)}`))
  await cdp.send("Audits.enable")

  const phase = async (durationS, before) => {
    const from = Date.now()
    const sentBefore = { ...convex }
    const note = await before?.()
    const left = durationS * 1000 - (Date.now() - from)
    await page.waitForTimeout(Math.max(0, left))
    const out = summary(rpc.filter((entry) => entry.at >= from).map((entry) => ({ ...entry, t: entry.at - from })), durationS)
    out.convexSent = convex.sent - sentBefore.sent
    out.convexReceived = convex.received - sentBefore.received
    out.convexKB = Math.round((convex.bytes - sentBefore.bytes) / 1024)
    if (note) out.note = note
    return out
  }

  // A throwaway visit first, so the dev server has compiled the route and only the page itself is measured.
  await page.goto(`${BASE}/${name}`, { waitUntil: "load" })
  await page.waitForTimeout(6_000)
  // --cold: as a first visit on this device, with nothing kept from the throwaway one.
  if (args.cold) await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("avana:")).forEach((key) => localStorage.removeItem(key)))
  for (const list of [consoleLines, issues, rpc]) list.length = 0
  api.clear()
  convex.functions.clear()

  const result = {}
  start = Date.now()
  result.load = await phase(LOAD_S, () => page.goto(`${BASE}/${name}`, { waitUntil: "domcontentloaded" }).then(() => undefined))
  result.paint = await page.evaluate(() => ({
    firstPaint: Math.round(performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? 0),
    walletShown: window.__connectedAt,
    settled: window.__settledAt,
    refused: window.__refused,
  }))
  result.text = (await page.evaluate(() => document.body.innerText)).replace(/\s+/g, " ").slice(0, 1200)
  if (args.shots) await page.screenshot({ path: `${args.shots}/${name}.png` })
  result.idle = await phase(IDLE_S)
  if (HIDDEN_S > 0) {
    result.hidden = await phase(HIDDEN_S, () => page.evaluate(() => window.__setHidden(true)))
    await page.evaluate(() => window.__setHidden(false))
    await page.waitForTimeout(4_000)
  }
  if (CONFIRM_S > 0) result.confirm = await phase(CONFIRM_S, () => confirmAction(page).catch((error) => `page reloaded: ${String(error).slice(0, 80)}`))
  result.api = Object.fromEntries(api)
  result.convexFunctions = Object.fromEntries([...convex.functions].sort((a, b) => b[1] - a[1]))
  result.console = consoleLines
  result.issues = issues
  unclean += consoleLines.length + issues.length
  report.pages[name] = result
  await context.close()

  const row = (label, s) =>
    s &&
    console.log(
      `${name.padEnd(10)} ${label.padEnd(8)} ${String(s.seconds).padStart(3)}s  requests ${String(s.requests).padStart(4)}  calls ${String(s.calls).padStart(4)}  reads ${String(s.reads).padStart(5)}  unique ${String(s.unique).padStart(4)}  max× ${String(s.mostRepeated).padStart(3)}  convex ${s.convexSent}/${s.convexReceived} ${s.convexKB} KB  ${s.top}${s.note && s.note !== "ok" ? `  (${s.note})` : ""}`,
    )
  for (const label of ["load", "idle", "hidden", "confirm"]) row(label, result[label])
  console.log(`${name.padEnd(10)} paint    first ${result.paint.firstPaint} ms, wallet ${result.paint.walletShown} ms, settled ${result.paint.settled} ms`)
  for (const line of [...consoleLines, ...issues.map((issue) => `issue: ${issue}`)]) console.log(`${name.padEnd(10)} ${line}`)
}

await browser.close()
if (args.out) fs.writeFileSync(String(args.out), JSON.stringify(report, null, 2))
if (args.strict && unclean > 0) process.exit(1)

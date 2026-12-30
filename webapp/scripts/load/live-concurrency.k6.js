/** live-concurrency.k6.js — live HTTP concurrency stress test for the Avana app. */

/* global __ENV */
import http from "k6/http"
import ws from "k6/ws"
import { check, sleep } from "k6"
import { Counter, Rate } from "k6/metrics"

// Default to loopback so an accidental `k6 run` never touches a shared environment.
const BASE_URL = (__ENV.BASE_URL || "http://localhost:3000").replace(/\/+$/, "")
const PEAK_VUS = Number(__ENV.PEAK_VUS || 1000)

// Convex WS URL — e.g. wss://<staging-deployment>.convex.cloud. Empty by default so a bare `k6 run` never opens a subscription socket.
const CONVEX_WS_URL = (__ENV.CONVEX_WS_URL || "").replace(/\/+$/, "")
const WS_VUS = Number(__ENV.WS_VUS || 200)
const WS_HOLD_SECONDS = Number(__ENV.WS_HOLD_SECONDS || 60)

// p95 latency ceiling (ms) and the maximum tolerated share of failed requests.
const P95_MS = Number(__ENV.P95_MS || 800)
const MAX_ERROR_RATE = Number(__ENV.MAX_ERROR_RATE || 0.01)

// Read-only endpoints that model what a browsing/authenticated user polls.
const READ_ENDPOINTS = [
  "/", // Home
  "/earn",
  "/borrow",
  "/leverage",
  "/portfolio",
  "/rewards",
  "/umbrella",
  "/ask",
  "/earn/sandbox/usdc",
  "/borrow/sandbox/collateral/uniswap-v3-blue-chip/weth-usdc",
  "/leverage/sandbox/uniswap-v3-blue-chip/eth-usdt?borrow=usdt",
]

// A protected preview deployment is reached with Vercel's automation bypass secret (never logged).
const BYPASS = __ENV.VERCEL_AUTOMATION_BYPASS_SECRET || ""
const HEADERS = {
  "accept-encoding": "br, gzip",
  ...(BYPASS ? { "x-vercel-protection-bypass": BYPASS, "x-vercel-set-bypass-cookie": "true" } : {}),
}
const USERS = Number(__ENV.USERS || 0)
const THINK_S = Number(__ENV.THINK_S || 3)

const droppedRequests = new Counter("dropped_requests")
const requestErrors = new Rate("request_errors")
const wsConnectFailures = new Counter("ws_connect_failures")
const wsUpgradeSuccess = new Rate("ws_upgrade_success")

// --- Load profile: ramp toward ~1,000 concurrent VUs and hold -----------------------

const httpScenario = {
  executor: "ramping-vus",
  exec: "httpBrowse",
  startVUs: 0,
  stages: [
    { duration: "1m", target: Math.ceil(PEAK_VUS * 0.25) },
    { duration: "2m", target: PEAK_VUS },
    { duration: "3m", target: PEAK_VUS }, // hold at ~1,000 concurrent users
    { duration: "1m", target: 0 },
  ],
  gracefulRampDown: "30s",
}

// Convex live-subscription scenario. Only mounts when CONVEX_WS_URL is provided so a bare `k6 run` never opens a socket.
const wsScenario = CONVEX_WS_URL
  ? {
      live_subscriptions: {
        executor: "constant-vus",
        exec: "convexSubscribe",
        vus: WS_VUS,
        duration: `${WS_HOLD_SECONDS + 30}s`,
      },
    }
  : {}

const arrivalScenario = {
  executor: "ramping-arrival-rate",
  exec: "httpOpen",
  startRate: 0,
  timeUnit: "1s",
  preAllocatedVUs: Math.min(Number(__ENV.MAX_VUS || 2000), Math.ceil(USERS / THINK_S)),
  maxVUs: Number(__ENV.MAX_VUS || Math.min(4000, Math.ceil((USERS / THINK_S) * 2))),
  stages: [
    { duration: "1m", target: Math.ceil(USERS / THINK_S / 10) },
    { duration: "2m", target: Math.ceil(USERS / THINK_S / 2) },
    { duration: "2m", target: Math.ceil(USERS / THINK_S) },
    { duration: "3m", target: Math.ceil(USERS / THINK_S) },
  ],
}

export const options = {
  discardResponseBodies: true,
  scenarios: {
    ...(USERS ? { browsing_people: arrivalScenario } : { live_concurrency: httpScenario }),
    ...wsScenario,
  },
  thresholds: {
    // p95 latency ceiling — the primary SLO this test defends.
    http_req_duration: [`p(95)<${P95_MS}`],
    // No dropped requests: k6 records connection failures / timeouts as failed http_reqs.
    http_req_failed: [`rate<${MAX_ERROR_RATE}`],
    dropped_requests: ["count==0"],
    request_errors: [`rate<${MAX_ERROR_RATE}`],
    // Every attempted subscription must upgrade to WebSocket.
    ...(CONVEX_WS_URL ? { ws_upgrade_success: ["rate>0.99"], ws_connect_failures: ["count==0"] } : {}),
  },
}

function looksLikeProd(url) {
  const u = url.toLowerCase()
  return (
    u.includes("avana.cc") ||
    u.includes("://avana.") ||
    u.includes("www.avana") ||
    u.includes(".prod.") ||
    u.includes("production")
  )
}

export function setup() {
  if (looksLikeProd(BASE_URL)) {
    throw new Error(
      `Refusing to run: BASE_URL="${BASE_URL}" looks like production. ` +
        `This load test must only target localhost or a staging deployment.`,
    )
  }
  if (CONVEX_WS_URL && looksLikeProd(CONVEX_WS_URL)) {
    throw new Error(
      `Refusing to subscribe: CONVEX_WS_URL="${CONVEX_WS_URL}" looks like production. ` +
        `Point this at a staging Convex deployment only.`,
    )
  }
  const res = http.get(`${BASE_URL}/`, { tags: { name: "setup" }, headers: HEADERS })
  check(res, { "target reachable": (r) => r.status !== 0 })
  return { baseUrl: BASE_URL, convexWsUrl: CONVEX_WS_URL }
}

function open(base) {
  const path = READ_ENDPOINTS[Math.floor(Math.random() * READ_ENDPOINTS.length)]
  const res = http.get(`${base}${path}`, {
    tags: { name: path },
    headers: HEADERS,
    timeout: `${Math.max(P95_MS * 5, 5000)}ms`,
  })

  // status 0 == connection refused / reset / timed out == a dropped request.
  if (res.status === 0) {
    droppedRequests.add(1)
  }
  const ok = res.status >= 200 && res.status < 400
  requestErrors.add(!ok)
  check(res, {
    "status is 2xx/3xx": () => ok,
    "not dropped": () => res.status !== 0,
  })
}

export function httpBrowse(data) {
  open(data.baseUrl)
  sleep(Math.random() * 2 + 1)
}

export function httpOpen(data) {
  open(data.baseUrl)
}

export default httpBrowse

/** Live position/price subscription VU. Each socket counts as one concurrent live subscriber — the surface HTTP reads DON'T exercise. */
export function convexSubscribe(data) {
  const url = data.convexWsUrl
  if (!url) return
  const holdMs = WS_HOLD_SECONDS * 1000

  const res = ws.connect(url, {}, (socket) => {
    let opened = false
    socket.on("open", () => {
      opened = true
      // We don't ship those frames because their shape is deployment-specific; opening the socket + holding it is already a stronger signal than the HTTP scenario, which never exercises WS at all.
    })
    socket.on("error", () => {
      // Recorded via the res.status check below.
    })
    socket.setTimeout(() => socket.close(), holdMs)
    // If the socket never fires "open" within the hold window, treat as failure.
    socket.setTimeout(
      () => {
        if (!opened) {
          wsConnectFailures.add(1)
          socket.close()
        }
      },
      Math.min(10_000, holdMs),
    )
  })

  const upgraded = res && res.status === 101
  wsUpgradeSuccess.add(upgraded ? 1 : 0)
  if (!upgraded) {
    wsConnectFailures.add(1)
  }
  check(res, { "ws upgrade 101": (r) => r && r.status === 101 })
}

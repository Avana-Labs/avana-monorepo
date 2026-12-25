// Requests each main page of a fresh production deployment once, so the first visitor does not pay for a cold
// function or a cold CDN copy of the page's scripts. Per page: the document, its client-navigation payload (RSC) and
// every /_next/static file the document names, each fetched once (a few hundred small requests per deploy, four at a
// time). Never fails the job: a page that does not answer is logged and the next one is warmed.
// Usage: node .github/scripts/warm-pages.mjs https://app.avana.cc

const origin = (process.argv[2] ?? "").replace(/\/$/, "")
if (!/^(https:\/\/[a-z0-9.-]+|http:\/\/localhost:\d+)$/.test(origin)) {
  console.error("usage: warm-pages.mjs https://<host>")
  process.exit(2)
}

// WARM_PAGES (comma-separated paths) narrows the list for a local dry run.
const PAGES = process.env.WARM_PAGES?.split(",") ?? ["/", "/earn", "/borrow", "/loop", "/portfolio", "/rewards", "/umbrella", "/ask", "/actions/swap"]
const HEADERS = { "user-agent": "Mozilla/5.0 (compatible; avana-deploy-warm)" }

async function timed(url, init) {
  const started = Date.now()
  try {
    const response = await fetch(url, { ...init, headers: { ...HEADERS, ...init?.headers }, signal: AbortSignal.timeout(20_000) })
    const body = await response.text()
    return { ok: response.ok, status: response.status, ms: Date.now() - started, body }
  } catch (error) {
    return { ok: false, status: 0, ms: Date.now() - started, body: "", error: String(error) }
  }
}

const assets = new Set()
for (const page of PAGES) {
  const doc = await timed(origin + page)
  const rsc = await timed(`${origin}${page}?_rsc=warm`, { headers: { rsc: "1" } })
  console.log(`${page}: document ${doc.status} in ${doc.ms} ms, rsc ${rsc.status} in ${rsc.ms} ms${doc.error ? ` (${doc.error})` : ""}`)
  for (const match of doc.body.matchAll(/\/_next\/static\/[^"'\s)\\]+/g)) assets.add(match[0])
}

const queue = [...assets]
let failed = 0
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const result = await timed(origin + next)
      if (!result.ok) failed += 1
    }
  }),
)
console.log(`static files: ${assets.size} requested, ${failed} not ok`)

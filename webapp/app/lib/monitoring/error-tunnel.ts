/** Same-origin tunnel for browser error reports (app/monitoring/route.ts). */

/** Envelopes carry one error or transaction; no replay or attachments are sent. */
export const MAX_ENVELOPE_BYTES = 1024 * 1024

const UPSTREAM_TIMEOUT_MS = 10_000

type Ingest = { host: string; projectId: string; envelopeUrl: string; publicKey: string }

export function parseDsn(
  dsn: string | undefined,
): { protocol: string; host: string; path: string; projectId: string; publicKey: string } | null {
  if (!dsn) return null
  try {
    const url = new URL(dsn)
    const segments = url.pathname.split("/").filter(Boolean)
    const projectId = segments.pop()
    if (!url.host || !projectId || !url.username) return null
    return {
      protocol: url.protocol,
      host: url.host,
      path: segments.map((s) => `/${s}`).join(""),
      projectId,
      publicKey: decodeURIComponent(url.username),
    }
  } catch {
    return null
  }
}

export function ingestFor(dsn: string | undefined): Ingest | null {
  const parsed = parseDsn(dsn)
  if (!parsed || parsed.protocol !== "https:") return null
  return {
    host: parsed.host,
    projectId: parsed.projectId,
    publicKey: parsed.publicKey,
    envelopeUrl: `https://${parsed.host}${parsed.path}/api/${parsed.projectId}/envelope/`,
  }
}

/** Reads the body, giving up (null) as soon as it passes `limit` bytes. */
export async function readCapped(request: Request, limit = MAX_ENVELOPE_BYTES): Promise<Uint8Array | null> {
  const declared = Number(request.headers.get("content-length"))
  if (Number.isFinite(declared) && declared > limit) return null
  if (!request.body) return new Uint8Array()
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > limit) {
      await reader.cancel().catch(() => undefined)
      return null
    }
    chunks.push(value)
  }
  const body = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.byteLength
  }
  return body
}

export function envelopeDsn(body: Uint8Array): string | null {
  const end = body.indexOf(0x0a)
  const headerLine = new TextDecoder().decode(end === -1 ? body : body.subarray(0, end))
  try {
    const header: unknown = JSON.parse(headerLine)
    if (header && typeof header === "object" && "dsn" in header && typeof header.dsn === "string") return header.dsn
    return null
  } catch {
    return null
  }
}

export async function forwardEnvelope(request: Request, dsn: string | undefined): Promise<Response> {
  const ingest = ingestFor(dsn)
  if (!ingest) return new Response(null, { status: 404 })

  const body = await readCapped(request)
  if (!body) return new Response(null, { status: 413 })

  const named = parseDsn(envelopeDsn(body) ?? undefined)
  if (!named) return new Response(null, { status: 400 })
  if (named.host !== ingest.host || named.projectId !== ingest.projectId) return new Response(null, { status: 403 })

  try {
    const upstream = await fetch(ingest.envelopeUrl, {
      method: "POST",
      headers: {
        "content-type": "application/x-sentry-envelope",
        "x-sentry-auth": `Sentry sentry_version=7, sentry_key=${ingest.publicKey}, sentry_client=avana-tunnel/1.0`,
      },
      body: body as BodyInit,
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    })
    // The SDK backs off on these, so a rate-limited ingest slows the browser down too.
    const headers = new Headers()
    for (const name of ["retry-after", "x-sentry-rate-limits"]) {
      const value = upstream.headers.get(name)
      if (value) headers.set(name, value)
    }
    return new Response(null, { status: upstream.status, headers })
  } catch {
    return new Response(null, { status: 502 })
  }
}

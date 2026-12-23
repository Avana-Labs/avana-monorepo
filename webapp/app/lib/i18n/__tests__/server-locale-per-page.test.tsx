// @vitest-environment node
import { PassThrough } from "node:stream"
import { Suspense } from "react"
import { renderToPipeableStream } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { DisplayPreferencesProvider, type LanguageCode } from "@/app/components/display-preferences"
import { formatCompactUsd } from "@/app/lib/borrow-market-rows"
import { formatPercent } from "@/app/lib/format"
import { loadLocale } from "@/app/lib/i18n/locale-loader"

vi.mock("@/app/lib/currency/exchange-rates", () => ({
  applyCachedLiveRates: vi.fn(),
  fetchLiveRates: vi.fn(async () => false),
}))

/** French groups thousands with a no-break space; the assertions read it as a plain one. */
const plain = (text: string) => text.replace(/[\u202f\u00a0]/g, " ")

type Gate = { promise: Promise<void>; done: boolean }

const gate = (promise: Promise<void>): Gate => {
  const g: Gate = { promise, done: false }
  void promise.then(() => (g.done = true))
  return g
}

/** A figure the page renders at once. */
function Now() {
  return <span id="now">{formatCompactUsd(435_300_000)}</span>
}

/** A figure that renders only once its gate opens: the server resumes it later, after other pages' work. */
function Late({ ready, id }: { ready: Gate; id: string }) {
  if (!ready.done) throw ready.promise
  return <span id={id}>{`${formatCompactUsd(435_300_000)} ${formatPercent(4.74)}`}</span>
}

/** One page's HTML: a figure at once, and one in a boundary that waits for `ready`. */
function renderPage(language: LanguageCode, ready: Gate): Promise<string> {
  return new Promise((resolve, reject) => {
    const sink = new PassThrough()
    let html = ""
    sink.on("data", (chunk) => (html += chunk.toString()))
    sink.on("end", () => resolve(plain(html)))
    const stream = renderToPipeableStream(
      <DisplayPreferencesProvider initialLanguage={language}>
        <Now />
        <Suspense fallback="…">
          <Late ready={ready} id="late" />
        </Suspense>
      </DisplayPreferencesProvider>,
      { onAllReady: () => stream.pipe(sink), onError: reject },
    )
  })
}

const figure = (html: string, id: string) => html.match(new RegExp(`id="${id}">([^<]*)<`))?.[1]

describe("the server's formatters on pages rendered at the same time", () => {
  it("format each page in its own language, also where a page resumes after another page rendered", async () => {
    await loadLocale("FR")
    let releaseFrench!: () => void
    const frenchReady = new Promise<void>((resolve) => (releaseFrench = resolve))
    const french = renderPage("FR", gate(frenchReady))
    // An English page renders in full while the French one waits, then the French one resumes.
    const english = await renderPage("EN", { promise: Promise.resolve(), done: true })
    releaseFrench()
    const frenchHtml = await french

    expect(figure(frenchHtml, "now")).toBe("$435,30M")
    expect(figure(frenchHtml, "late")).toBe("$435,30M 4,74%")
    expect(figure(english, "now")).toBe("$435.30M")
    expect(figure(english, "late")).toBe("$435.30M 4.74%")
  })
})

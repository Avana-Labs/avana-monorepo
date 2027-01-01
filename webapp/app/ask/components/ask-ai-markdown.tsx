"use client"

import { memo, useMemo, type ReactNode } from "react"
import Link from "next/link"
import ReactMarkdown from "react-markdown"
import remarkGfm from "remark-gfm"
import { safeAskAIUrl } from "@/convex/lib/askAI/sources"
import { AskCard, AskCardRow, marketIcons } from "./ask-ai-card"
import { currentHref } from "@/app/lib/stored-links"
import { readActionAddress } from "@/app/lib/action-system/action-words"
import { ASK_AI_ENTER_CLASS } from "./ask-ai-enter"
import { cn } from "@/lib/utils"
import { AskAIAnswerBlock, AskAICitationChip, citationNumber, isAskAIBlock, withCitationLinks } from "./ask-ai-answer-blocks"

const REMARK_PLUGINS = [remarkGfm]

type HastNode = { type: string; value?: string; tagName?: string; properties?: Record<string, unknown>; children?: HastNode[] }

const WORD_FADE = ["ask-word-in"]

function fadeWords() {
  const walk = (node: HastNode) => {
    if (!node.children || node.tagName === "code") return
    node.children = node.children.flatMap((child): HastNode[] => {
      if (child.type !== "text" || !child.value) {
        walk(child)
        return [child]
      }
      return child.value
        .split(/(\s+)/)
        .filter(Boolean)
        .map((piece) =>
          /\S/.test(piece)
            ? { type: "element", tagName: "span", properties: { className: WORD_FADE }, children: [{ type: "text", value: piece }] }
            : { type: "text", value: piece },
        )
    })
  }
  return walk
}

const FADE_WORDS = [fadeWords]

function textOf(node: HastNode | undefined): string {
  if (!node) return ""
  if (node.type === "text") return node.value ?? ""
  return (node.children ?? []).map(textOf).join("")
}

const elements = (node: HastNode | undefined, tagName: string): HastNode[] =>
  (node?.children ?? []).flatMap((child) => (child.tagName === tagName ? [child] : child.type === "element" ? elements(child, tagName) : []))

/** A link to one of the app's own market pages ("/leverage/sepolia/uniswap-v4-loop-stable/usdc-usdt?borrow=gho"), at today's address; any other relative link is none. */
export function appMarketLink(href: unknown): string | undefined {
  if (typeof href !== "string") return undefined
  // An answer sometimes writes a host in front of the path it was given: the page is the app's own either way.
  const path = href.replace(/^https?:\/\/(?:[a-z0-9-]+\.)*avana\.[a-z]{2,10}(?=\/)/i, "")
  if (!/^\/(?:earn|borrow|leverage|loop)\/[A-Za-z0-9.\-/]+(?:\?borrow=[A-Za-z0-9.-]+)?$/.test(path) || path.includes("..")) return undefined
  // An action's address opens only from the app's own buttons, never from an answer.
  if (readActionAddress(path.toLowerCase())) return undefined
  return currentHref(path)
}

export function markdownTableRows(node: HastNode | undefined): { columns: string[]; rows: string[][]; links: (string | undefined)[] } {
  const cellsOf = (row: HastNode) => (row.children ?? []).filter((cell) => cell.tagName === "th" || cell.tagName === "td")
  const [header, ...body] = elements(node, "tr")
  // The first cell's link, when the answer linked the market it names.
  const links = body.map((row) => {
    const first = cellsOf(row)[0]
    const anchor = first?.tagName === "a" ? first : elements(first, "a")[0]
    return appMarketLink(anchor?.properties?.href)
  })
  return { columns: header ? cellsOf(header).map((cell) => textOf(cell).trim()) : [], rows: body.map((row) => cellsOf(row).map((cell) => textOf(cell).trim())), links }
}

const FIGURE = /^[-+−~≈<>]?\s?[$€£¥]?\s?[-+−]?\d[\d,.\s]*(?:%|[kKmMbB]|x|×|\s?[A-Za-z]{2,6})?$/
export function figureColumns(rows: string[][], count: number): number[] {
  const right: number[] = []
  for (let column = 1; column < count; column++) {
    const cells = rows.map((cells) => (cells[column] ?? "").trim()).filter((cell) => cell && cell !== "—" && cell !== "-")
    if (cells.length && cells.every((cell) => FIGURE.test(cell))) right.push(column - 1)
  }
  return right
}

/** The longest text a figure column holds on one line; a longer cell reads as text under its row's name. */
const LONGEST_CELL = 48
export const holdsLongText = (rows: string[][]): boolean => rows.some((cells) => cells.slice(1).some((cell) => cell.length > LONGEST_CELL))

function MarkdownTable({ node, live = false }: { node?: HastNode; live?: boolean }) {
  const { columns, rows, links } = markdownTableRows(node)
  if (columns.length < 2) return null
  if (holdsLongText(rows))
    return (
      <dl className={cn("my-4 space-y-3", live && ASK_AI_ENTER_CLASS)} data-testid="ask-ai-text-rows">
        {rows.map((cells, index) => (
          <div key={`md-row-${index}`}>
            <dt className="font-semibold">
              {links[index] ? (
                <Link href={links[index]!} className="text-primary underline underline-offset-2">
                  {cells[0] ?? ""}
                </Link>
              ) : (
                (cells[0] ?? "")
              )}
            </dt>
            {cells.slice(1).map((cell, column) =>
              cell ? <dd key={column}>{columns.length > 2 ? `${columns[column + 1] ?? ""}: ${cell}` : cell}</dd> : null,
            )}
          </div>
        ))}
      </dl>
    )
  return (
    <AskCard
      className={cn("my-4", live && ASK_AI_ENTER_CLASS)}
      testId="ask-ai-table-card"
      title={columns[0]}
      // A column name like the one beside it: small and grey on the same line, never the reply's heading style.
      titleClassName="!m-0 !text-[12px] !font-medium !leading-5 !text-muted-foreground"
      aside={<span className="text-[12px]">{columns[1]}</span>}
    >
      <div className="flex flex-col gap-0.5">
        {rows.map((cells, index) => (
          <AskCardRow
            key={`md-row-${index}`}
            testId="ask-ai-table-row"
            icons={links[index] ? marketIcons(cells[0] ?? "") : undefined}
            title={cells[0] ?? ""}
            subtitle={columns
              .slice(2)
              .flatMap((column, at) => (cells[at + 2] ? [`${column} ${cells[at + 2]}`] : []))
              .join(" / ")}
            metric={cells[1]}
            href={links[index]}
          />
        ))}
      </div>
    </AskCard>
  )
}

export function bulletsAsList(text: string): string {
  if (!text.includes("•")) return text
  return text
    .split(/(^```[\s\S]*?^```)/m)
    .map((part, index) => (index % 2 === 1 ? part : part.replace(/^([ \t]*)•[ \t]+/gm, "$1- ")))
    .join("")
}

/** A dollar amount of $1,000 or more with no cents reads without its ".00" ("$20,275,371"); real cents stay. */
export function withoutEmptyCents(text: string): string {
  if (!text.includes(".00")) return text
  return text
    .split(/(^```[\s\S]*?^```)/m)
    .map((part, index) => (index % 2 === 1 ? part : part.replace(/(\$\d{1,3}(?:,\d{3})+)\.00(?!\d)/g, "$1")))
    .join("")
}

/** A saved answer keeps the Avana links it was written with: a market's opens at today's address. */
function withTodaysAddress(href: string | undefined): string | undefined {
  if (!href) return href
  const url = new URL(href)
  if (url.hostname !== "avana.cc" && url.hostname !== "www.avana.cc") return href
  const path = `${url.pathname}${url.search}${url.hash}`
  const today = currentHref(path)
  return today === path ? href : `${url.origin}${today}`
}

function MarkdownLink({ href, children }: { href?: string; children?: ReactNode }) {
  const cited = citationNumber(href)
  if (cited !== null) return <AskAICitationChip n={cited} />
  const inApp = appMarketLink(href)
  if (inApp)
    return (
      <Link href={inApp} className="text-primary underline underline-offset-2">
        {children}
      </Link>
    )
  const safe = withTodaysAddress(safeAskAIUrl(href, true))
  return safe ? (
    <a href={safe} rel="noopener noreferrer" target="_blank" className="text-primary underline underline-offset-2">
      {children}
    </a>
  ) : (
    <span>{children}</span>
  )
}

/** One line of an answer block (a step, an option, a warning), its inline marks drawn: bold, code, links and citations. */
const INLINE_COMPONENTS = {
  p: ({ children }: { children?: ReactNode }) => <>{children}</>,
  a: MarkdownLink,
  img: ({ alt }: { alt?: string }) => <span>{alt}</span>,
}
const inlineMarkdown = (text: string) => (
  <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={INLINE_COMPONENTS} allowedElements={["p", "strong", "em", "del", "code", "a", "span"]} unwrapDisallowed>
    {text}
  </ReactMarkdown>
)

const CHART_FENCES = new Set(["mermaid", "vega", "vega-lite", "vegalite", "plotly", "chart", "chartjs"])

/** A fenced block written as a chart's code (a mermaid pie or radar, a vega-lite spec), not real code. */
export function isChartFence(name: string | undefined, code: string): boolean {
  const language = (name ?? "").toLowerCase()
  return CHART_FENCES.has(language) || (language === "json" && /"\$schema"\s*:\s*"[^"]*vega/.test(code))
}

/**
 * A fenced block named options, steps or warning is drawn as its answer block; a chart the reply wrote as code is
 * never shown (the app draws its own charts from the answer's reads); any other is code.
 */
function MarkdownPre({ node, children }: { node?: unknown; children?: ReactNode }) {
  const code = (node as HastNode | undefined)?.children?.find((child) => child.tagName === "code")
  const classes = code?.properties?.className
  const name = (Array.isArray(classes) ? classes : []).map(String).find((value) => value.startsWith("language-"))?.slice("language-".length)
  if (isAskAIBlock(name)) return <AskAIAnswerBlock kind={name} text={textOf(code)} inline={inlineMarkdown} />
  if (isChartFence(name, textOf(code))) return null
  return <pre>{children}</pre>
}

// Made once: a new component each render would draw every link and table again on every word.
const COMPONENTS = {
  a: MarkdownLink,
  img: ({ alt }: { alt?: string }) => <span>{alt}</span>,
  pre: MarkdownPre,
  table: ({ node }: { node?: unknown }) => <MarkdownTable node={node as HastNode | undefined} />,
}
const LIVE_COMPONENTS = { ...COMPONENTS, table: ({ node }: { node?: unknown }) => <MarkdownTable node={node as HastNode | undefined} live /> }

const FENCE = /^ {0,3}(?:```|~~~)/
const LIST_ITEM = /^ {0,3}(?:[-*+]|\d{1,9}[.)])[ \t]/

/** A reply cut at its blank lines into blocks (paragraphs, lists, code, tables), so a finished block is not drawn again while the next is written. A list's items and indented lines stay with their list. */
export function markdownBlocks(text: string): string[] {
  const blocks: string[][] = []
  let fenced = false
  let gap = false
  for (const line of text.split(/\r?\n/)) {
    const current = blocks.at(-1)
    if (!fenced && !line.trim()) {
      if (current) {
        gap = true
        current.push(line)
      }
      continue
    }
    const inList = current?.some((held) => LIST_ITEM.test(held)) ?? false
    const keeps = current && (!gap || (inList && (LIST_ITEM.test(line) || /^[ \t]/.test(line))))
    if (keeps) current.push(line)
    else blocks.push([line])
    gap = false
    if (FENCE.test(line)) fenced = !fenced
  }
  return blocks.map((lines) => lines.join("\n").replace(/\s+$/, ""))
}

const MarkdownBlock = memo(function MarkdownBlock({ text, fade }: { text: string; fade: boolean }) {
  return (
    <ReactMarkdown remarkPlugins={REMARK_PLUGINS} rehypePlugins={fade ? FADE_WORDS : undefined} components={fade ? LIVE_COMPONENTS : COMPONENTS}>
      {text}
    </ReactMarkdown>
  )
})

/** Streamed prose is also an untrusted surface. Never load images. */
export const AskAIMarkdown = memo(function AskAIMarkdown({ text, fade = false }: { text: string; fade?: boolean }) {
  const blocks = useMemo(() => markdownBlocks(withCitationLinks(withoutEmptyCents(bulletsAsList(text)))), [text])
  return (
    <div className="aui-md break-words [&_p]:my-3.5 [&_>*:first-child]:mt-0 [&_>*:last-child]:mb-0 [&_ul]:my-3.5 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:my-3.5 [&_ol]:list-decimal [&_ol]:pl-6 [&_li]:my-1.5 [&_li]:pl-1 [&_li>p]:my-1 [&_li::marker]:text-muted-foreground [&_ul_ul]:my-1 [&_ol_ol]:my-1 [&_strong]:font-semibold [&_h1]:mb-2 [&_h1]:mt-6 [&_h1]:text-[1.25em] [&_h1]:font-semibold [&_h2]:mb-2 [&_h2]:mt-6 [&_h2]:text-[1.15em] [&_h2]:font-semibold [&_h3]:mb-1.5 [&_h3]:mt-5 [&_h3]:font-semibold [&_blockquote]:my-3.5 [&_blockquote]:border-l-2 [&_blockquote]:border-foreground/15 [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground [&_hr]:my-6 [&_hr]:border-border/60 [&_:not(pre)>code]:rounded-md [&_:not(pre)>code]:bg-muted [&_:not(pre)>code]:px-1.5 [&_:not(pre)>code]:py-0.5 [&_:not(pre)>code]:font-mono [&_:not(pre)>code]:text-[0.85em] [&_pre]:my-3.5 [&_pre]:overflow-x-auto [&_pre]:rounded-xl [&_pre]:bg-muted [&_pre]:px-4 [&_pre]:py-3 [&_pre]:font-mono [&_pre]:text-[13px] [&_pre]:leading-5">
      {blocks.map((block, index) => (
        <MarkdownBlock key={index} text={block} fade={fade} />
      ))}
    </div>
  )
})

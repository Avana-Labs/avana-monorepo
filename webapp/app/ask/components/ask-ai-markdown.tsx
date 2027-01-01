"use client"

import { createElement, memo, useMemo, type ReactNode } from "react"
import Link from "next/link"
import ReactMarkdown from "react-markdown"
import remarkGfm from "remark-gfm"
import { safeAskAIUrl } from "@/convex/lib/askAI/sources"
import { AskCardIcons, marketIcons } from "./ask-ai-card"
import { AskAIFitTable } from "./ask-ai-fit-table"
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

/** A row's name: its market's icons and link when the answer linked the market it names. */
function TableRowName({ name, href }: { name: string; href?: string }) {
  if (!href) return <span className="block truncate">{name}</span>
  return (
    <Link href={href} className="flex min-w-0 items-center gap-2 text-primary underline-offset-2 hover:underline">
      <AskCardIcons symbols={marketIcons(name)} hug />
      <span className="min-w-0 truncate">{name}</span>
    </Link>
  )
}

/**
 * A table the answer wrote, drawn as a table. Figures only: the reply's own fitted table, which drops to one figure
 * and a menu on a narrow screen. Words in the cells: a plain table whose cells wrap, so it never runs off a phone.
 */
function MarkdownTable({ node, live = false }: { node?: HastNode; live?: boolean }) {
  const { columns, rows, links } = markdownTableRows(node)
  if (columns.length < 2) return null
  const figures = figureColumns(rows, columns.length)
  if (figures.length === columns.length - 1 && !holdsLongText(rows))
    return (
      <AskAIFitTable
        variant="prose"
        className={cn("my-4", live && ASK_AI_ENTER_CLASS)}
        columns={columns}
        contentKey={rows.map((cells) => cells.join("|")).join("\n")}
        rightFigures={figures}
        rows={rows.map((cells, index) => ({
          id: `md-row-${index}`,
          testId: "ask-ai-table-row",
          name: <TableRowName name={cells[0] ?? ""} href={links[index]} />,
          figures: columns.slice(1).map((_, at) => cells[at + 1] || "—"),
        }))}
      />
    )
  return (
    <div className={cn("my-4 max-w-full overflow-x-auto", live && ASK_AI_ENTER_CLASS)} data-testid="ask-ai-text-table">
      <table dir="auto" className="w-full border-separate border-spacing-0 text-start text-[14px] leading-5">
        <thead>
          <tr className="[&>th]:border-b [&>th]:border-border [&>th]:pb-2 [&>th]:pe-3 [&>th]:pt-1 [&>th]:text-start [&>th]:align-bottom [&>th]:font-medium [&>th]:text-foreground [&>th:last-child]:pe-0">
            {columns.map((column, index) => (
              <th key={index} scope="col">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((cells, index) => (
            <tr
              key={`md-row-${index}`}
              data-testid="ask-ai-table-row"
              className="[&>td]:border-t [&>td]:border-border/50 [&>td]:py-2.5 [&>td]:pe-3 [&>td]:align-top [&>td]:[overflow-wrap:anywhere] [&>td:last-child]:pe-0 [&:first-child>td]:border-t-0"
            >
              {columns.map((_, at) => (
                <td key={at} className={cn(at === 0 ? "font-medium text-foreground" : "text-foreground", figures.includes(at - 1) && "tabular-nums")}>
                  {at === 0 && links[index] ? <TableRowName name={cells[0] ?? ""} href={links[index]} /> : cells[at] || (at === 0 ? "" : "—")}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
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

type TextBlockProps = { node?: unknown; children?: ReactNode }
/** A block of text that takes its own direction from its words: an Arabic or Hebrew answer reads right to left, an English one left to right. */
const directed = <Tag extends "p" | "li" | "ul" | "ol" | "h1" | "h2" | "h3" | "h4" | "blockquote">(Tag: Tag) =>
  function DirectedBlock({ node: _node, ...props }: TextBlockProps) {
    return createElement(Tag, { dir: "auto", ...props })
  }
const TEXT_BLOCKS = {
  p: directed("p"),
  li: directed("li"),
  ul: directed("ul"),
  ol: directed("ol"),
  h1: directed("h1"),
  h2: directed("h2"),
  h3: directed("h3"),
  h4: directed("h4"),
  blockquote: directed("blockquote"),
}

// Made once: a new component each render would draw every link and table again on every word.
const COMPONENTS = {
  ...TEXT_BLOCKS,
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
    <div dir="auto" className="aui-md break-words [&_p]:my-3.5 [&_>*:first-child]:mt-0 [&_>*:last-child]:mb-0 [&_ul]:my-3.5 [&_ul]:list-disc [&_ul]:ps-6 [&_ol]:my-3.5 [&_ol]:list-decimal [&_ol]:ps-6 [&_li]:my-1.5 [&_li]:ps-1 [&_li>p]:my-1 [&_li::marker]:text-muted-foreground [&_ul_ul]:my-1 [&_ol_ol]:my-1 [&_strong]:font-semibold [&_h1]:mb-2 [&_h1]:mt-6 [&_h1]:text-[1.25em] [&_h1]:font-semibold [&_h2]:mb-2 [&_h2]:mt-6 [&_h2]:text-[1.15em] [&_h2]:font-semibold [&_h3]:mb-1.5 [&_h3]:mt-5 [&_h3]:font-semibold [&_blockquote]:my-3.5 [&_blockquote]:border-s-2 [&_blockquote]:border-foreground/15 [&_blockquote]:ps-3 [&_blockquote]:text-muted-foreground [&_hr]:my-6 [&_hr]:border-border/60 [&_:not(pre)>code]:rounded-md [&_:not(pre)>code]:bg-muted [&_:not(pre)>code]:px-1.5 [&_:not(pre)>code]:py-0.5 [&_:not(pre)>code]:font-mono [&_:not(pre)>code]:text-[0.85em] [&_pre]:my-3.5 [&_pre]:max-w-full [&_pre]:overflow-x-auto [&_pre]:rounded-xl [&_pre]:bg-muted [&_pre]:px-4 [&_pre]:py-3 [&_pre]:font-mono [&_pre]:text-[13px] [&_pre]:leading-5">
      {blocks.map((block, index) => (
        <MarkdownBlock key={index} text={block} fade={fade} />
      ))}
    </div>
  )
})

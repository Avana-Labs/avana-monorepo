"use client"

import { createElement, memo, useContext, useMemo, type ComponentProps, type ReactNode } from "react"
import Link from "next/link"
import ReactMarkdown from "react-markdown"
import remarkGfm from "remark-gfm"
import { safeAskAIUrl } from "@/convex/lib/askAI/sources"
import { AskCardIcons, isToken, marketIcons } from "./ask-ai-card"
import { ActionTokenIcon } from "@/app/components/action-page/action-token-icon"
import { AskAIFitTable } from "./ask-ai-fit-table"
import { AskAIMoney, moneyWords } from "./ask-ai-money"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { currentHref } from "@/app/lib/stored-links"
import { readActionAddress } from "@/app/lib/action-system/action-words"
import { safeInternalHref } from "@/app/lib/safe-links"
import { ASK_AI_ENTER_CLASS } from "./ask-ai-enter"
import { cn } from "@/lib/utils"
import { AskAIAnswerBlock, AskAICitationChip, citationNumbers, isAskAIBlock, withCitationLinks } from "./ask-ai-answer-blocks"
import { AskAICodeBlock } from "./ask-ai-code-block"
import { AskAIListedTokensContext } from "../listed-tokens"
import { askAITextLang } from "./ask-ai-text-lang"
import styles from "./ask-ai-markdown.module.css"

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

const HEADING = /^h[1-6]$/
const HEADING_NUMBER = /^\s*\d{1,2}[.)]\s+/

/** A heading reads without the number an answer put in front of it: "4. Main risks" is "Main risks". A number alone stays. */
export function withoutHeadingNumber(text: string): string {
  const plain = text.replace(HEADING_NUMBER, "")
  return plain.trim() ? plain : text
}

function plainHeadings() {
  const firstText = (node: HastNode): HastNode | undefined => {
    for (const child of node.children ?? []) {
      if (child.type === "text") return child.value?.trim() ? child : undefined
      const found = child.type === "element" ? firstText(child) : undefined
      if (found) return found
    }
    return undefined
  }
  const walk = (node: HastNode) => {
    for (const child of node.children ?? []) {
      if (child.type !== "element") continue
      if (!HEADING.test(child.tagName ?? "")) {
        walk(child)
        continue
      }
      const text = firstText(child)
      if (text?.value) text.value = withoutHeadingNumber(text.value)
    }
  }
  return walk
}

const PLAIN_HEADINGS = [plainHeadings, moneyWords, tokenWords]
const FADE_WORDS = [plainHeadings, moneyWords, tokenWords, fadeWords]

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
  // An action's address opens only from the app's own buttons, never from an answer: checked at the address the link opens, after an old page's move.
  const today = currentHref(path)
  if (readActionAddress(path.toLowerCase()) || readActionAddress(today.toLowerCase())) return undefined
  return safeInternalHref(today) ?? undefined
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
  return { columns: header ? cellsOf(header).map((cell) => textOf(cell).trim()) : [], rows: body.map((row) => cellsOf(row).map((cell) => cellText(cell).trim())), links }
}

/** A cell's text, its citations kept as "[1]" so the cell draws them as pills again (a citation is a link by now). */
function cellText(node: HastNode | undefined): string {
  if (!node) return ""
  if (node.type === "text") return node.value ?? ""
  const cited = node.tagName === "a" ? citationNumbers(String(node.properties?.href ?? "")) : null
  if (cited) return `[${cited.join(", ")}]`
  return (node.children ?? []).map(cellText).join("")
}

const CELL_CITATION = /\s*\[\d{1,2}(?:\s*,\s*\d{1,2})*\]/g
/** A cell as its figures read, without its citations. */
const withoutCitations = (cell: string) => cell.replace(CELL_CITATION, "").trim()

/** A cell's text with its citations drawn as pills. */
function TableCellText({ text }: { text: string }) {
  return tokenMarkdown(asInline(/\[\d/.test(text) ? withCitationLinks(text) : text))
}

/** A cell's words read as words: "1. Aave", "- 5%", "# 2" or "> 1%" keep their first mark, never turned into a list or heading. */
const asInline = (text: string) => text.replace(/^(\s*)(\d{1,9})([.)])(?=\s|$)/, "$1$2\\$3").replace(/^(\s*)([-+*>]|#{1,6})(?=\s|$)/, "$1\\$2")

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
  if (!href) return <span className="block truncate">{tokenMarkdown(asInline(name))}</span>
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
  const { t } = useTranslation()
  const { columns, rows, links } = markdownTableRows(node)
  if (columns.length < 2) return null
  const plainRows = rows.map((cells) => cells.map(withoutCitations))
  const figures = figureColumns(plainRows, columns.length)
  if (figures.length === columns.length - 1 && !holdsLongText(plainRows))
    return (
      <AskAIFitTable
        variant="prose"
        className={cn(live && ASK_AI_ENTER_CLASS)}
        columns={columns}
        // Its heading names the tokens with their icons in front, as the answer's words do ("USDC / USDT venue").
        title={columns[0] ? <TableCellText text={t(columns[0])} /> : undefined}
        contentKey={rows.map((cells) => cells.join("|")).join("\n")}
        rightFigures={figures}
        rows={rows.map((cells, index) => ({
          id: `md-row-${index}`,
          testId: "ask-ai-table-row",
          name: <TableRowName name={plainRows[index]?.[0] ?? ""} href={links[index]} />,
          figures: columns.slice(1).map((_, at) => (cells[at + 1] ? <TableCellText text={cells[at + 1]!} /> : "—")),
        }))}
      />
    )
  return (
    // Cells wrap their words down to a readable width (wider on a phone, so a cell keeps to two lines); a table wider than a phone then scrolls sideways in its own box.
    <div className={cn("max-w-full overflow-x-auto", live && ASK_AI_ENTER_CLASS)} data-testid="ask-ai-text-table">
      <table dir="auto" className="w-full border-separate border-spacing-0 text-start text-[14px] leading-5">
        <thead>
          <tr className="[&>th]:border-b [&>th]:border-border [&>th]:py-2 [&>th]:pe-2 [&>th]:ps-0 [&>th]:text-start [&>th]:align-bottom [&>th]:font-medium [&>th]:text-foreground [&>th:last-child]:pe-0">
            {columns.map((column, index) => (
              <th key={index} scope="col" className={cn(figures.includes(index - 1) && "!text-end")}>
                {index === 0 && column ? <TableCellText text={t(column)} /> : t(column)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((cells, index) => (
            <tr
              key={`md-row-${index}`}
              data-testid="ask-ai-table-row"
              className="[&>td]:min-w-24 max-sm:[&>td]:min-w-32 [&>td]:border-t [&>td]:border-black/5 [&>td]:py-2 [&>td]:pe-2 [&>td]:ps-0 [&>td]:align-top [&>td]:[overflow-wrap:anywhere] dark:[&>td]:border-white/[0.06] [&>td:last-child]:pe-0 [&:first-child>td]:border-t-0"
            >
              {columns.map((_, at) => (
                <td key={at} className={cn("text-foreground", figures.includes(at - 1) && "whitespace-nowrap text-end tabular-nums")}>
                  {at === 0 && links[index] ? (
                    <TableRowName name={plainRows[index]?.[0] ?? ""} href={links[index]} />
                  ) : cells[at] ? (
                    <TableCellText text={cells[at]!} />
                  ) : at === 0 ? (
                    ""
                  ) : (
                    "—"
                  )}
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
  // Only a path on the same site: one that reads as "//host" keeps the link as written.
  return today === path || !safeInternalHref(today) ? href : `${url.origin}${today}`
}

function MarkdownLink({ href, children }: { href?: string; children?: ReactNode }) {
  const cited = citationNumbers(href)
  if (cited) return <AskAICitationChip numbers={cited} />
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

/** An option's words: its amounts in the picked currency; its icons are drawn in front of it already. */
const MONEY_REHYPE = [moneyWords]
const MONEY_COMPONENTS = { ...INLINE_COMPONENTS, span: TokenWord }
const moneyMarkdown = (text: string) => (
  <ReactMarkdown
    remarkPlugins={REMARK_PLUGINS}
    rehypePlugins={MONEY_REHYPE}
    components={MONEY_COMPONENTS}
    allowedElements={["p", "strong", "em", "del", "code", "a", "span"]}
    unwrapDisallowed
  >
    {text}
  </ReactMarkdown>
)

/** A word that may be a token symbol; a real one has two capitals or more ("USDC", "wstETH"), so "Earn" never is. */
const TOKEN_WORD = /(?<![\w.-])[A-Za-z][A-Za-z0-9]{1,11}(?![\w-])/g
const PAIR_JOIN = /^\s*\/\s*$/

const tokenSymbol = (word: string) => (word.match(/[A-Z]/g)?.length ?? 0) >= 2 && isToken(word)

/**
 * The tokens an answer names, marked so each is drawn with its icon in front, and a pool's pair ("USDC / USDT") with
 * both; never inside code or a link (a market's link draws its own icons).
 */
export function tokenWords() {
  const walk = (node: HastNode) => {
    if (!node.children || node.tagName === "code" || node.tagName === "pre" || node.tagName === "a") return
    node.children = node.children.flatMap((child): HastNode[] => {
      if (child.type !== "text" || !child.value) {
        walk(child)
        return [child]
      }
      const text = child.value
      const found = [...text.matchAll(TOKEN_WORD)].filter((match) => tokenSymbol(match[0])).map((match) => ({ at: match.index!, word: match[0] }))
      if (!found.length) return [child]
      const out: HastNode[] = []
      let last = 0
      for (let k = 0; k < found.length; k++) {
        const { at, word } = found[k]!
        const next = found[k + 1]
        const joined = next && PAIR_JOIN.test(text.slice(at + word.length, next.at))
        const end = joined ? next.at + next.word.length : at + word.length
        if (at > last) out.push({ type: "text", value: text.slice(last, at) })
        out.push({
          type: "element",
          tagName: "span",
          properties: joined ? { dataToken: word, dataPair: next.word } : { dataToken: word },
          children: [{ type: "text", value: text.slice(at, end) }],
        })
        last = end
        if (joined) k++
      }
      if (last < text.length) out.push({ type: "text", value: text.slice(last) })
      return out
    })
  }
  return walk
}

const TOKEN_ICON = "inline-flex size-4 text-[7px]"

/** A token an answer names: its icon just before its name (a pair's two icons, overlapping), kept on one line. */
function TokenWord({ node: _node, children, ...props }: { node?: unknown; children?: ReactNode; "data-token"?: string; "data-pair"?: string; "data-money"?: string } & ComponentProps<"span">) {
  const listed = useContext(AskAIListedTokensContext)
  // A token this network does not list gets no icon: "SOL isn't listed on Avana" drew the Solana icon.
  const shown = (token: string | undefined) => (token && (!listed || listed.has(token.toUpperCase())) ? token : undefined)
  const symbol = shown(props["data-token"])
  const pair = shown(props["data-pair"])
  if (props["data-money"] !== undefined) return <AskAIMoney>{children}</AskAIMoney>
  if (!symbol && !pair) return <span>{children}</span>
  return (
    <span className="whitespace-nowrap" data-testid="ask-ai-token">
      {/* isolate: the first icon's raise over the second stays inside the pair. */}
      <span className="isolate me-1 inline-flex align-[-3px]" aria-hidden>
        {symbol ? <ActionTokenIcon symbol={symbol} size="pill" className={cn(TOKEN_ICON, "relative z-10")} /> : null}
        {pair ? <ActionTokenIcon symbol={pair} size="pill" className={cn(TOKEN_ICON, symbol && "-ms-1.5")} /> : null}
      </span>
      {children}
    </span>
  )
}

const TOKEN_COMPONENTS = { ...INLINE_COMPONENTS, span: TokenWord }
const TOKEN_REHYPE = [moneyWords, tokenWords]

/** One line of an answer block or a table cell, with each token it names drawn with its icon. */
const tokenMarkdown = (text: string) => (
  <ReactMarkdown
    remarkPlugins={REMARK_PLUGINS}
    rehypePlugins={TOKEN_REHYPE}
    components={TOKEN_COMPONENTS}
    allowedElements={["p", "strong", "em", "del", "code", "a", "span"]}
    unwrapDisallowed
  >
    {text}
  </ReactMarkdown>
)

const CHART_FENCES = new Set(["mermaid", "vega", "vega-lite", "vegalite", "plotly", "chart", "chartjs"])

const TEXT_BAR = /[█▇▆▅▄▃▂▁■▉▊▋▌▍▎▏▓▒░]{2,}/

/** Bars drawn in block characters, one a line ("GHO ████████ 5.05%"): half the block's lines or more, two at least. */
function isTextBars(code: string): boolean {
  const lines = code.split("\n").filter((line) => line.trim())
  const bars = lines.filter((line) => TEXT_BAR.test(line)).length
  return bars >= 2 && bars * 2 >= lines.length
}

/** A fenced block written as a chart's code (a mermaid pie or radar, a vega-lite spec) or drawn in text bars, not real code. */
export function isChartFence(name: string | undefined, code: string): boolean {
  const language = (name ?? "").toLowerCase()
  return CHART_FENCES.has(language) || (language === "json" && /"\$schema"\s*:\s*"[^"]*vega/.test(code)) || isTextBars(code)
}

/**
 * A fenced block named options, steps or warning is drawn as its answer block; a chart the reply wrote as code is
 * never shown (the app draws its own charts from the answer's reads); any other is code.
 */
function MarkdownPre({ node }: { node?: unknown }) {
  const code = (node as HastNode | undefined)?.children?.find((child) => child.tagName === "code")
  const classes = code?.properties?.className
  const name = (Array.isArray(classes) ? classes : []).map(String).find((value) => value.startsWith("language-"))?.slice("language-".length)
  if (isAskAIBlock(name)) return <AskAIAnswerBlock kind={name} text={textOf(code)} inline={name === "options" ? moneyMarkdown : tokenMarkdown} />
  if (isChartFence(name, textOf(code))) return null
  return <AskAICodeBlock code={textOf(code)} language={name} />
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
  span: TokenWord,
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
    <ReactMarkdown remarkPlugins={REMARK_PLUGINS} rehypePlugins={fade ? FADE_WORDS : PLAIN_HEADINGS} components={fade ? LIVE_COMPONENTS : COMPONENTS}>
      {text}
    </ReactMarkdown>
  )
})

/** One line outside the answer's prose (its follow-up question): tokens with their icons, amounts in the picked currency. */
export function AskAIInlineText({ text }: { text: string }) {
  return tokenMarkdown(text)
}

/** Streamed prose is also an untrusted surface. Never load images. */
export const AskAIMarkdown = memo(function AskAIMarkdown({ text, fade = false }: { text: string; fade?: boolean }) {
  const blocks = useMemo(() => markdownBlocks(withCitationLinks(withoutEmptyCents(bulletsAsList(text)))), [text])
  return (
    <div
      dir="auto"
      lang={askAITextLang(text)}
      className={cn(
        "aui-md break-words [&_strong]:font-normal [&_blockquote]:border-s-2 [&_blockquote]:border-foreground/15 [&_blockquote]:ps-3 [&_blockquote]:text-muted-foreground [&_hr]:border-border/60 [&_:not(pre)>code]:rounded-md [&_:not(pre)>code]:bg-muted [&_:not(pre)>code]:px-1.5 [&_:not(pre)>code]:py-0.5 [&_:not(pre)>code]:font-mono [&_:not(pre)>code]:text-[0.85em]",
        styles.prose,
      )}
    >
      {blocks.map((block, index) => (
        <MarkdownBlock key={index} text={block} fade={fade} />
      ))}
    </div>
  )
})

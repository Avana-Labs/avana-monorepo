"use client"

import { memo } from "react"
import ReactMarkdown from "react-markdown"
import remarkGfm from "remark-gfm"
import { safeAskAIUrl } from "@/convex/lib/askAI/sources"
import { AskAIFitTable } from "./ask-ai-fit-table"

const REMARK_PLUGINS = [remarkGfm]

type HastNode = { type: string; value?: string; tagName?: string; properties?: Record<string, unknown>; children?: HastNode[] }

/** Each new word rises out of a soft blur as it is written (globals.css `.ask-word-in`). */
const WORD_FADE = ["ask-word-in"]

/**
 * Puts each word of the prose in its own span, which fades in when it first appears. A word already on screen keeps
 * its node, so only the new words of a reply being written fade. Code keeps its text whole.
 */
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

/** A node's text, its words joined as written (a cell's bold or faded words included). */
function textOf(node: HastNode | undefined): string {
  if (!node) return ""
  if (node.type === "text") return node.value ?? ""
  return (node.children ?? []).map(textOf).join("")
}

const elements = (node: HastNode | undefined, tagName: string): HastNode[] =>
  (node?.children ?? []).flatMap((child) => (child.tagName === tagName ? [child] : child.type === "element" ? elements(child, tagName) : []))

/**
 * A table the reply writes in markdown, drawn as the cards' own table: it fits its column, and on a phone shows the
 * name and one figure picked from the header (23 Dec review: a 510 px table in a 375 px phone).
 */
export function markdownTableRows(node: HastNode | undefined): { columns: string[]; rows: string[][] } {
  const [header, ...body] = elements(node, "tr").map((row) => (row.children ?? []).filter((cell) => cell.tagName === "th" || cell.tagName === "td").map((cell) => textOf(cell).trim()))
  return { columns: header ?? [], rows: body }
}

/** A column whose cells all read as figures ("$1,200", "4.2%", "-0.5", "1.81") is set right, as numbers are. */
const FIGURE = /^[-+−~≈<>]?\s?[$€£¥]?\s?[-+−]?\d[\d,.\s]*(?:%|[kKmMbB]|x|×|\s?[A-Za-z]{2,6})?$/
export function figureColumns(rows: string[][], count: number): number[] {
  const right: number[] = []
  for (let column = 1; column < count; column++) {
    const cells = rows.map((cells) => (cells[column] ?? "").trim()).filter((cell) => cell && cell !== "—" && cell !== "-")
    if (cells.length && cells.every((cell) => FIGURE.test(cell))) right.push(column - 1)
  }
  return right
}

function MarkdownTable({ node }: { node?: HastNode }) {
  const { columns, rows } = markdownTableRows(node)
  if (columns.length < 2) return null
  return (
    <AskAIFitTable
      // In an answer the table sits in the prose, as the Claude app's do: no box, a header row and thin lines.
      variant="prose"
      rightFigures={figureColumns(rows, columns.length)}
      className="my-4"
      columns={columns}
      contentKey={JSON.stringify([columns, rows])}
      rows={rows.map((cells, index) => ({
        id: `md-row-${index}`,
        name: <span className="block truncate">{cells[0] ?? ""}</span>,
        figures: columns.slice(1).map((_, column) => cells[column + 1] ?? ""),
      }))}
    />
  )
}

/**
 * A line the model starts with "•" is a list item, as it reads in the plain text: markdown does not know the mark, so
 * "Borrow:\n• Meteora …\n• Aerodrome …" ran together into one paragraph (22 Dec localhost, "Find GHO markets").
 * Code blocks are left as written.
 */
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

/** Streamed prose is also an untrusted surface. Links belong in Sources; only
 * official protocol/app destinations are actionable inline. Never load images.
 * Memoised: every streamed word re-renders the thread, and earlier answers must not re-parse.
 * `fade`: the reply being written, whose new words fade in.
 */
export const AskAIMarkdown = memo(function AskAIMarkdown({ text, fade = false }: { text: string; fade?: boolean }) {
  return (
    // Reading type as the Claude app's answers (Josue, 23 Dec F22): paragraphs apart, lists indented with room between
    // items, bold lead-ins, inline code as a small grey chip, quotes behind a thin rule.
    <div className="aui-md break-words [&_p]:my-3.5 [&_>*:first-child]:mt-0 [&_>*:last-child]:mb-0 [&_ul]:my-3.5 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:my-3.5 [&_ol]:list-decimal [&_ol]:pl-6 [&_li]:my-1.5 [&_li]:pl-1 [&_li>p]:my-1 [&_li::marker]:text-muted-foreground [&_ul_ul]:my-1 [&_ol_ol]:my-1 [&_strong]:font-semibold [&_h1]:mb-2 [&_h1]:mt-6 [&_h1]:text-[1.25em] [&_h1]:font-semibold [&_h2]:mb-2 [&_h2]:mt-6 [&_h2]:text-[1.15em] [&_h2]:font-semibold [&_h3]:mb-1.5 [&_h3]:mt-5 [&_h3]:font-semibold [&_blockquote]:my-3.5 [&_blockquote]:border-l-2 [&_blockquote]:border-foreground/15 [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground [&_hr]:my-6 [&_hr]:border-border/60 [&_:not(pre)>code]:rounded-md [&_:not(pre)>code]:bg-muted [&_:not(pre)>code]:px-1.5 [&_:not(pre)>code]:py-0.5 [&_:not(pre)>code]:font-mono [&_:not(pre)>code]:text-[0.85em] [&_pre]:my-3.5 [&_pre]:overflow-x-auto [&_pre]:rounded-xl [&_pre]:bg-muted [&_pre]:px-4 [&_pre]:py-3 [&_pre]:font-mono [&_pre]:text-[13px] [&_pre]:leading-5">
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={fade ? FADE_WORDS : undefined}
        components={{
          a: ({ href, children }) => {
            const safe = safeAskAIUrl(href, true)
            return safe ? (
              <a
                href={safe}
                rel="noopener noreferrer"
                target="_blank"
                className="text-primary underline underline-offset-2"
              >
                {children}
              </a>
            ) : (
              <span>{children}</span>
            )
          },
          img: ({ alt }) => <span>{alt}</span>,
          table: ({ node }) => <MarkdownTable node={node as HastNode | undefined} />,
        }}
      >
        {withoutEmptyCents(bulletsAsList(text))}
      </ReactMarkdown>
    </div>
  )
})

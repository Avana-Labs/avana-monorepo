"use client"

import { useEffect, useRef, useState } from "react"
import { Check, Copy } from "lucide-react"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import styles from "./ask-ai-markdown.module.css"

export type CodeTokenKind = "plain" | "comment" | "string" | "number" | "keyword" | "literal" | "function"
export type CodeToken = { kind: CodeTokenKind; text: string }

/** A code block's language as its header names it; a name the list does not hold is shown as written. */
const LANGUAGE_NAMES: Record<string, string> = {
  js: "JavaScript",
  javascript: "JavaScript",
  mjs: "JavaScript",
  jsx: "JSX",
  ts: "TypeScript",
  typescript: "TypeScript",
  tsx: "TSX",
  py: "Python",
  python: "Python",
  sol: "Solidity",
  solidity: "Solidity",
  json: "JSON",
  sh: "Bash",
  bash: "Bash",
  shell: "Bash",
  zsh: "Bash",
  console: "Bash",
  sql: "SQL",
  rs: "Rust",
  rust: "Rust",
  go: "Go",
  html: "HTML",
  css: "CSS",
  yaml: "YAML",
  yml: "YAML",
  toml: "TOML",
  md: "Markdown",
  markdown: "Markdown",
  java: "Java",
  c: "C",
  cpp: "C++",
  "c++": "C++",
  cs: "C#",
  csharp: "C#",
  rb: "Ruby",
  ruby: "Ruby",
  php: "PHP",
  swift: "Swift",
  kotlin: "Kotlin",
  kt: "Kotlin",
  graphql: "GraphQL",
  diff: "Diff",
}

/** Plain text: no header name and no colours. */
const PLAIN = new Set(["", "text", "txt", "plain", "plaintext"])
/** Languages whose comments start with "#". */
const HASH_COMMENTS = new Set(["py", "python", "sh", "bash", "shell", "zsh", "console", "yaml", "yml", "toml", "rb", "ruby", "r", "perl", "dockerfile", "makefile", "powershell", "ps1"])

export const codeLanguageName = (language: string | undefined): string => {
  const key = (language ?? "").trim().toLowerCase()
  if (PLAIN.has(key)) return ""
  return LANGUAGE_NAMES[key] ?? (language ?? "").trim()
}

const words = (text: string) => new Set(text.split(" "))
const KEYWORDS = words(
  "as async await break case catch class const continue default delete do else enum export extends finally for from function if implements import in instanceof " +
    "interface let new of private protected public readonly return static super switch this throw try type typeof var void while with yield",
)
/** Words that are keywords in one language only, kept out of the others so a variable named "view" or "limit" stays plain. */
const LANGUAGE_KEYWORDS: Record<string, Set<string>> = {
  python: words("and def del elif except global is lambda nonlocal not or pass raise with yield async await"),
  solidity: words("constructor contract emit event external internal memory modifier payable pure require returns revert storage view calldata mapping"),
  sql: words("select from where insert into update delete join left right inner outer on group by order limit as and or not null values set create table"),
  rust: words("fn impl mod mut pub use match struct trait where loop move ref crate"),
  go: words("func package go defer chan map range struct select"),
}
const LANGUAGE_FAMILY: Record<string, string> = {
  py: "python",
  python: "python",
  sol: "solidity",
  solidity: "solidity",
  sql: "sql",
  rs: "rust",
  rust: "rust",
  go: "go",
}
const isKeyword = (word: string, key: string) => {
  const family = LANGUAGE_FAMILY[key]
  if (family === "sql") return LANGUAGE_KEYWORDS.sql!.has(word.toLowerCase())
  return KEYWORDS.has(word) || (family ? LANGUAGE_KEYWORDS[family]!.has(word) : false)
}
const LITERALS = new Set(["true", "false", "null", "undefined", "None", "True", "False", "nil", "NaN", "Infinity", "self"])

const STRING = String.raw`"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?|` + "`(?:\\\\.|[^`\\\\])*`?"
const NUMBER = String.raw`\b(?:0[xX][\da-fA-F_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?n?)\b`
const WORD = String.raw`[A-Za-z_$][\w$]*`

/** A light colouring of code: comments, strings, numbers, keywords and called names. Any other text stays plain. */
export function codeTokens(code: string, language: string | undefined): CodeToken[] {
  const key = (language ?? "").trim().toLowerCase()
  if (PLAIN.has(key) || key === "markdown" || key === "md" || key === "diff") return code ? [{ kind: "plain", text: code }] : []
  const comment = HASH_COMMENTS.has(key) ? "#.*" : key === "sql" ? String.raw`--.*|/\*[\s\S]*?(?:\*/|$)` : String.raw`//.*|/\*[\s\S]*?(?:\*/|$)`
  const pattern = new RegExp(`(${comment})|(${STRING})|(${NUMBER})|(${WORD})`, "g")
  const tokens: CodeToken[] = []
  const push = (kind: CodeTokenKind, text: string) => {
    const last = tokens.at(-1)
    if (last && last.kind === kind && kind === "plain") last.text += text
    else tokens.push({ kind, text })
  }
  let at = 0
  for (const match of code.matchAll(pattern)) {
    const index = match.index ?? 0
    if (index > at) push("plain", code.slice(at, index))
    const [text, isComment, isString, isNumber] = match
    if (isComment) push("comment", text)
    else if (isString) push("string", text)
    else if (isNumber) push("number", text)
    else if (LITERALS.has(text)) push("literal", text)
    else if (isKeyword(text, key)) push("keyword", text)
    else if (/^\s*\(/.test(code.slice(index + text.length, index + text.length + 8))) push("function", text)
    else push("plain", text)
    at = index + text.length
  }
  if (at < code.length) push("plain", code.slice(at))
  return tokens
}

/** Code the answer wrote: a soft card with its language and a Copy button over the code, which wraps and never scrolls sideways. */
export function AskAICodeBlock({ code, language }: { code: string; language?: string }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  const resetRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => {
    if (resetRef.current) clearTimeout(resetRef.current)
  }, [])
  const name = codeLanguageName(language)
  const text = code.replace(/\n$/, "")
  return (
    <div className={styles.code} data-testid="ask-ai-code">
      <div className="flex h-12 items-center justify-between gap-2 pe-1.5 ps-5">
        <span className="truncate text-[14px] font-medium leading-5 text-foreground" dir="ltr">
          {name}
        </span>
        <button
          type="button"
          aria-label={t("Copy")}
          onClick={() => {
            // As the app's other Copy buttons: a browser that refuses the clipboard leaves the icon as it was, never an uncaught error.
            void navigator.clipboard
              ?.writeText(text)
              .then(() => {
                setCopied(true)
                if (resetRef.current) clearTimeout(resetRef.current)
                resetRef.current = setTimeout(() => setCopied(false), 2000)
              })
              .catch(() => {})
          }}
          className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-hover hover:text-foreground"
          data-testid="ask-ai-code-copy"
        >
          {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
          <span className="sr-only" role="status">
            {copied ? t("Copied") : ""}
          </span>
        </button>
      </div>
      <pre dir="ltr" className="whitespace-pre-wrap break-words px-5 pb-3 font-mono text-[12px] leading-5">
        <code>
          {codeTokens(text, language).map((token, index) =>
            token.kind === "plain" ? token.text : (
              <span key={index} className={styles[token.kind]}>
                {token.text}
              </span>
            ),
          )}
        </code>
      </pre>
    </div>
  )
}

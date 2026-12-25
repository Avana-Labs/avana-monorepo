// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
/** Non-secret Ask AI policy shared by the Convex orchestration and UI. */
const ASK_AI_MESSAGES_PER_DAY = 50
const ASK_AI_RESERVED_TOKENS_PER_TURN = 25_000
/** 10,000 people × 50 messages: the day the global token alarm is sized for. */
const ASK_AI_EXPECTED_MESSAGES_PER_DAY = 10_000 * ASK_AI_MESSAGES_PER_DAY

export const ASK_AI_CONFIG = {
  agentName: "avana-ask-ai",
  defaultModel: "gpt-6-luna",
  fastModel: "gpt-6-luna",
  openAIServiceTier: "default",
  // The turn's budget, not the model's window: history is trimmed to fit it (contextBudget.ts).
  contextWindowTokens: 50_000,
  // Not a product limit (the 2,000 cap went): a storage bound, the most one message can hold and still fit the stored message (Convex's 1 MiB document, at up to 4 bytes a character) beside its parts. ~25 pages.
  maxInputCharacters: 100_000,
  // Counts the reasoning tokens too (medium effort): 900 cut long answers mid-sentence ("which range from 2."). Not a limit people meet: answers stay short by instruction.
  maxOutputTokens: 6_000,
  // No topP: both tiers are reasoning models, and @ai-sdk/openai's responses model sets `top_p: undefined` for a reasoning model whose effort is not "none" (openai-responses-language-model.ts), so it never reached OpenAI — it only produced an "unsupported feature" warning on every turn.
  reasoningEffort: "medium",
  fastReasoningEffort: "low",
  textVerbosity: "medium",
  maxToolSteps: 5,
  recentMessageLimit: 8,
  ragResultLimit: 6,
  // How often a streaming answer is saved and sent.
  streamThrottleMs: 300,
  // The same while every job is taken and people wait in line (a job then writes several answers at once): half the saves, so 800 answers streaming together are about 1,300 saves a second, not 2,700.
  busyStreamThrottleMs: 600,
  limits: {
    // Ask AI's ONLY limit: 50 messages a day per person (a guest session or a wallet), never per IP.
    messagesPerDay: ASK_AI_MESSAGES_PER_DAY,
    // What each turn records for cost tracking and the alarm below; never checked against a budget.
    reservedTokensPerTurn: ASK_AI_RESERVED_TOKENS_PER_TURN,
    // Alarm only, nothing global ever refuses a message.
    globalTokenAlarm: {
      expectedMessagesPerDay: ASK_AI_EXPECTED_MESSAGES_PER_DAY,
      tokensPerDay: ASK_AI_EXPECTED_MESSAGES_PER_DAY * ASK_AI_RESERVED_TOKENS_PER_TURN,
      warnAtFractions: [0.8, 1],
    },
    // Bot-speed use of Ask AI (lib/askAI/botGuard.ts): a pause on Ask AI alone, never on the rest of the app.
    botGuard: {
      // 15 messages inside 2 minutes (one every 8 s with no time to read the answers).
      burstMessages: 15,
      burstWindowMs: 2 * 60 * 1_000,
      repeatMessages: 5,
      repeatWindowMs: 10 * 60 * 1_000,
      repeatMinCharacters: 20,
      // Nothing counts a network's guests together: hundreds of people share an office's or a carrier's address.
      voiceBurstRecordings: 20,
      voiceWindowMs: 10 * 60 * 1_000,
      voiceSpeechPerWindow: 1.5,
      // Stops before the first word, each of which gives its message back: 20 inside an hour is a script's.
      earlyStops: 20,
      earlyStopWindowMs: 60 * 60 * 1_000,
      pauseMs: 3 * 60 * 60 * 1_000,
    },
  },
  freshness: {
    tokenPriceStaleAfterMs: 20 * 60 * 1_000,
    // Past the ingest cadence (crons.ts: DefiLlama hourly, Aave every 30 minutes) plus a run's own time: at 30 and 20 minutes the cached pools and Aave rates read as stale for part of every cycle and Ask AI had no rates.
    poolMetricsStaleAfterMs: 90 * 60 * 1_000,
    aaveMarketStaleAfterMs: 45 * 60 * 1_000,
  },
} as const

export const ASK_AI_FILE_TYPES: ReadonlyArray<{ mime: string; extensions: readonly string[]; also?: readonly string[] }> = [
  { mime: "image/png", extensions: [".png"] },
  { mime: "image/jpeg", extensions: [".jpg", ".jpeg", ".jpe", ".jfif"], also: ["image/pjpeg"] },
  { mime: "image/webp", extensions: [".webp"] },
  { mime: "image/gif", extensions: [".gif"] },
  { mime: "application/pdf", extensions: [".pdf"], also: ["application/x-pdf"] },
  { mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", extensions: [".xlsx"] },
  { mime: "application/vnd.ms-excel", extensions: [".xls", ".xla", ".xlb", ".xlc", ".xlm", ".xlt", ".xlw"] },
  { mime: "text/csv", extensions: [".csv"], also: ["application/csv"] },
  { mime: "text/tsv", extensions: [".tsv"], also: ["text/tab-separated-values"] },
  { mime: "text/x-iif", extensions: [".iif"], also: ["application/x-iif"] },
  { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", extensions: [".docx"] },
  { mime: "application/msword", extensions: [".doc", ".dot"] },
  { mime: "application/rtf", extensions: [".rtf"], also: ["text/rtf"] },
  { mime: "application/vnd.oasis.opendocument.text", extensions: [".odt"] },
  { mime: "application/vnd.apple.pages", extensions: [".pages"] },
  { mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation", extensions: [".pptx"] },
  { mime: "application/vnd.ms-powerpoint", extensions: [".ppt", ".pot", ".ppa", ".pps", ".pwz", ".wiz"] },
  { mime: "application/vnd.apple.keynote", extensions: [".key"] },
  // Text and code. No type a browser runs (HTML, XML, SVG) is ever stored, so the server refuses one and the hourly sweep deletes it.
  {
    mime: "text/plain",
    extensions: [".txt", ".text", ".log", ".conf", ".def", ".dic", ".in", ".list", ".nws", ".bat", ".cfg", ".html", ".htm", ".xml"],
    also: ["text/html", "text/xml", "application/xml", "application/xhtml+xml"],
  },
  { mime: "text/markdown", extensions: [".md", ".markdown"], also: ["text/x-markdown"] },
  { mime: "text/css", extensions: [".css"] },
  { mime: "application/json", extensions: [".json"] },
  { mime: "application/x-ndjson", extensions: [".ndjson", ".jsonl"] },
  { mime: "application/json5", extensions: [".json5"], also: ["application/x-json5"] },
  { mime: "application/yaml", extensions: [".yaml", ".yml"], also: ["application/x-yaml", "text/x-yaml", "text/yaml"] },
  { mime: "application/toml", extensions: [".toml"], also: ["application/x-toml", "text/x-toml"] },
  { mime: "text/javascript", extensions: [".js", ".mjs", ".cjs"], also: ["application/javascript", "application/x-javascript"] },
  { mime: "text/x-typescript", extensions: [".ts", ".mts", ".cts"], also: ["application/typescript"] },
  { mime: "text/jsx", extensions: [".jsx"] },
  { mime: "text/tsx", extensions: [".tsx"] },
  { mime: "text/x-python", extensions: [".py", ".pyw"], also: ["text/x-script.python", "application/x-python-code"] },
  { mime: "text/x-java", extensions: [".java"], also: ["text/x-java-source"] },
  { mime: "text/x-c", extensions: [".c", ".h"], also: ["text/x-csrc", "text/x-chdr"] },
  { mime: "text/x-c++", extensions: [".cpp", ".cc", ".cxx", ".hpp", ".hh", ".hxx"], also: ["text/x-c++src", "text/x-c++hdr"] },
  { mime: "text/x-csharp", extensions: [".cs"] },
  { mime: "text/x-golang", extensions: [".go"], also: ["text/x-go"] },
  { mime: "text/x-rust", extensions: [".rs"], also: ["application/x-rust"] },
  { mime: "text/x-ruby", extensions: [".rb"], also: ["application/x-ruby"] },
  { mime: "text/x-php", extensions: [".php"], also: ["application/x-php", "application/x-httpd-php"] },
  { mime: "text/x-sh", extensions: [".sh", ".ksh"], also: ["application/x-sh", "application/x-shellscript", "text/x-shellscript"] },
  { mime: "text/x-bash", extensions: [".bash"], also: ["application/x-bash"] },
  { mime: "text/x-zsh", extensions: [".zsh"] },
  { mime: "application/x-powershell", extensions: [".ps1"] },
  { mime: "application/x-sql", extensions: [".sql"], also: ["text/x-sql", "application/sql"] },
  { mime: "text/x-scala", extensions: [".scala"], also: ["application/x-scala"] },
  { mime: "text/x-kotlin", extensions: [".kt", ".kts"] },
  { mime: "text/x-swift", extensions: [".swift"] },
  { mime: "text/x-lua", extensions: [".lua"] },
  { mime: "text/x-r", extensions: [".r"] },
  { mime: "text/x-julia", extensions: [".jl"] },
  { mime: "text/x-perl", extensions: [".pl", ".pm"], also: ["application/x-perl"] },
  { mime: "text/x-objectivec", extensions: [".m"] },
  { mime: "text/x-objectivec++", extensions: [".mm"] },
  { mime: "text/x-erlang", extensions: [".erl", ".hrl"] },
  { mime: "text/x-elixir", extensions: [".ex", ".exs"] },
  { mime: "text/x-haskell", extensions: [".hs"] },
  { mime: "text/x-clojure", extensions: [".clj", ".cljs", ".edn"] },
  { mime: "text/x-groovy", extensions: [".groovy"] },
  { mime: "text/x-gradle", extensions: [".gradle"] },
  { mime: "text/x-dart", extensions: [".dart"] },
  { mime: "text/x-awk", extensions: [".awk"], also: ["application/x-awk"] },
  { mime: "text/x-lisp", extensions: [".lisp", ".lsp", ".el"] },
  { mime: "text/x-asm", extensions: [".asm", ".s"] },
  { mime: "text/vbscript", extensions: [".vbs"] },
  { mime: "text/x-tex", extensions: [".tex"], also: ["application/x-tex"] },
  { mime: "text/x-rst", extensions: [".rst"] },
  { mime: "text/x-diff", extensions: [".diff"] },
  { mime: "text/x-patch", extensions: [".patch"], also: ["application/x-patch"] },
  { mime: "text/x-makefile", extensions: [".mk", ".mak"] },
  { mime: "text/x-cmake", extensions: [".cmake"] },
  { mime: "text/x-dockerfile", extensions: [".dockerfile"] },
  { mime: "text/x-ini", extensions: [".ini"] },
  { mime: "text/x-properties", extensions: [".properties"] },
  { mime: "text/x-protobuf", extensions: [".proto"], also: ["application/x-protobuf"] },
  { mime: "text/x-sass", extensions: [".sass"] },
  { mime: "text/x-scss", extensions: [".scss"] },
  { mime: "text/x-less", extensions: [".less"] },
  { mime: "text/x-hcl", extensions: [".hcl"] },
  { mime: "text/x-terraform", extensions: [".tf", ".tfvars"], also: ["application/x-terraform"] },
  { mime: "application/graphql", extensions: [".graphql", ".gql"], also: ["application/x-graphql", "text/x-graphql"] },
  { mime: "text/x-handlebars", extensions: [".hbs", ".handlebars"] },
  { mime: "text/x-mustache", extensions: [".mustache"] },
  { mime: "text/x-ejs", extensions: [".ejs"] },
  { mime: "text/x-jinja2", extensions: [".j2", ".jinja", ".jinja2"] },
  { mime: "text/x-liquid", extensions: [".liquid"] },
  { mime: "text/x-erb", extensions: [".erb"] },
  { mime: "text/x-twig", extensions: [".twig"] },
  { mime: "text/x-pug", extensions: [".pug"] },
  { mime: "text/x-jade", extensions: [".jade"] },
  { mime: "text/x-tmpl", extensions: [".tmpl"] },
  { mime: "text/x-astro", extensions: [".astro"] },
  { mime: "text/srt", extensions: [".srt"], also: ["application/x-subrip", "text/x-subrip"] },
  { mime: "text/vtt", extensions: [".vtt"] },
  { mime: "text/x-vcard", extensions: [".vcf"], also: ["text/vcard"] },
  { mime: "text/calendar", extensions: [".ics", ".ifb"] },
  { mime: "message/rfc822", extensions: [".eml", ".mht", ".mhtml", ".mime"], also: ["multipart/related"] },
]

/** The largest file Ask AI takes, and the most a message's files may weigh together: OpenAI's own 50 MB limits. */
const FIFTY_MB = 50 * 1024 * 1024

export const ASK_AI_IMAGE_LIMITS = {
  contentTypes: ASK_AI_FILE_TYPES.map((row) => row.mime),
  /** Per file (OpenAI's limit). */
  maxBytes: FIFTY_MB,
  /** All of one message's files together (OpenAI refuses a request with more). */
  maxMessageBytes: FIFTY_MB,
  defaultPrompt: "What can you tell me about this image?",
  defaultFilePrompt: "What can you tell me about this file?",
} as const

export function isAskAIFileType(contentType: string | undefined | null): boolean {
  return ASK_AI_IMAGE_LIMITS.contentTypes.includes(baseContentType(contentType))
}

export function baseContentType(contentType: string | undefined | null): string {
  return contentType?.toLowerCase().split(";")[0]?.trim() ?? ""
}

export function isAskAIImageType(contentType: string): boolean {
  return baseContentType(contentType).startsWith("image/")
}

export function askAIFileTypeFor(name: string, browserType: string): string | null {
  const lower = name.toLowerCase()
  const byExtension = ASK_AI_FILE_TYPES.find((row) => row.extensions.some((extension) => lower.endsWith(extension)))
  if (byExtension) return byExtension.mime
  const type = baseContentType(browserType)
  const byType = type ? ASK_AI_FILE_TYPES.find((row) => row.mime === type || row.also?.includes(type)) : undefined
  return byType?.mime ?? null
}

export const ASK_AI_WALLET_REQUIRED =
  "Connect your wallet to analyze your personal Avana positions. I can still answer general Avana and market questions without it."

export function askAiModeRunsEnabled(): boolean {
  return process.env.NEXT_PUBLIC_ASK_AI_MODE_RUNS === "1"
}

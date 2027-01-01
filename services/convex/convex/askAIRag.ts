// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { RAG } from "@convex-dev/rag"
import { createTool } from "@convex-dev/agent"
import { createOpenAI } from "@ai-sdk/openai"
import { v } from "convex/values"
import { z } from "zod"
import { ASK_AI_CONFIG } from "./lib/askAI/config"
import { AVANA_KNOWLEDGE_CHUNKS, AVANA_KNOWLEDGE_VERSION } from "./askAICorpus.generated"
import { components } from "./_generated/api"
import { internalAction, internalQuery } from "./_generated/server"

export const AVANA_RAG_NAMESPACE = "avana-knowledge"

const openai = createOpenAI({ apiKey: process.env.OPENAI_API_KEY })
const RAG_UNAVAILABLE_MESSAGE = "Avana's protocol knowledge is temporarily unavailable. Please try again shortly."
/** Nothing in the corpus matched: not an outage, so the model must not tell the user to retry later. */
const RAG_NO_MATCH_MESSAGE =
  "No Avana documentation matched this search. Try a shorter query with the key term (for example Leverage, Umbrella, health factor); if still nothing, say the docs do not cover it."

type AvanaSearchResult = {
  text: string
  entries: Array<{
    text: string
    title?: string
    metadata?: {
      sourceTitle?: string
      sourceUrl?: string
      sourceKind?: string
      version?: string
    }
  }>
  usage: { tokens: number }
}

const AVANA_SEARCH_STOPWORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "does",
  "for",
  "how",
  "in",
  "is",
  "it",
  "of",
  "on",
  "the",
  "to",
  "what",
  "when",
  "why",
  "with",
])

/**
 * The docs are in English: a question in another language finds the same passages through the English word for its
 * topic ("frais" and "手续费" find the fees answer that "fees" finds). Scripts written without spaces are matched inside
 * the question, the rest as whole words.
 */
const TOPIC_WORDS: ReadonlyArray<{ english: string[]; words: string[]; inside?: string[] }> = [
  {
    english: ["fees", "fee"],
    words: ["tarifa", "tarifas", "comisión", "comision", "comisiones", "frais", "commission", "commissions", "gebühr", "gebühren", "taxa", "taxas", "commissione", "commissioni", "tariffa", "tariffe", "ücret", "ücretler", "komisyon", "комиссия", "комиссии", "комиссию", "biaya", "phí", "opłata", "opłaty", "kosten", "vergoeding"],
    inside: ["手续费", "费用", "手數料", "手数料", "수수료", "رسوم", "عمولة", "शुल्क", "ค่าธรรมเนียม"],
  },
  {
    english: ["rewards", "ava", "points"],
    words: ["recompensa", "recompensas", "récompense", "récompenses", "belohnung", "belohnungen", "prämien", "ricompensa", "ricompense", "premi", "ödül", "ödüller", "награда", "награды", "hadiah", "thưởng", "nagrody", "beloningen", "puntos", "pontos", "punti", "punkte"],
    inside: ["奖励", "獎勵", "積分", "积分", "報酬", "リワード", "ポイント", "보상", "포인트", "مكافآت", "รางวัล"],
  },
  {
    english: ["liquidation"],
    words: ["liquidación", "liquidacion", "liquidation", "liquidazione", "liquidação", "liquidacao", "ликвидация", "tasfiye", "likuidasi", "likwidacja"],
    inside: ["清算", "強制決済", "청산", "تصفية"],
  },
  {
    english: ["health", "factor"],
    words: ["salud", "santé", "gesundheitsfaktor", "saúde", "salute", "здоровья", "sağlık"],
    inside: ["健康因子", "ヘルスファクター", "건강", "عامل الصحة"],
  },
  {
    english: ["borrow", "collateral", "pledge"],
    words: ["pinjam", "pinjaman", "meminjam", "jaminan", "agunan", "préstamo", "prestamo", "préstamos", "prestamos", "garantía", "garantia", "colateral", "emprunt", "emprunter", "emprunts", "garantie", "darlehen", "kredit", "leihen", "sicherheit", "empréstimo", "emprestimo", "empréstimos", "prestito", "garanzia", "collaterale", "lening", "lenen", "onderpand", "ödünç", "borç", "teminat", "займ", "заём", "кредит", "залог", "pożyczka", "zastaw", "vay"],
    inside: ["thế chấp", "借款", "借贷", "借貸", "贷款", "貸款", "抵押", "担保", "擔保", "借入", "借り", "대출", "담보", "اقتراض", "قرض", "ضمان", "उधार", "ऋण", "जमानत", "กู้", "ค้ำประกัน"],
  },
  {
    // The docs call it Leverage: "how does looping an LP work" found the pledge and fee passages before the Leverage one.
    english: ["leverage"],
    words: ["loop", "loops", "looping", "looped", "multiply", "releverage", "apalancamiento", "apalancar", "levier", "boucle", "boucler", "hebel", "hebelwirkung", "alavancagem", "alavancar", "kaldıraç", "плечо", "плеча", "leveraged", "leveraging", "hefboom", "dźwignia"],
    inside: ["杠杆", "槓桿", "循环贷", "レバレッジ", "ループ", "레버리지", "루프", "الرافعة", "लीवरेज"],
  },
  {
    english: ["cooldown", "umbrella"],
    words: ["enfriamiento", "refroidissement", "abkühlung", "resfriamento", "raffreddamento", "охлаждения"],
    inside: ["冷却", "クールダウン", "쿨다운"],
  },
]

/** The English topic words a question in another language stands for. */
export function englishTopicTerms(value: string): string[] {
  const text = value.toLowerCase()
  const words = new Set(text.split(/[^\p{L}\p{N}]+/u))
  return TOPIC_WORDS.flatMap((topic) =>
    topic.words.some((word) => words.has(word)) || (topic.inside ?? []).some((word) => text.includes(word)) ? topic.english : [],
  )
}

function corpusTerms(value: string) {
  return [
    ...value
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((term) => term.length >= 2 && !AVANA_SEARCH_STOPWORDS.has(term)),
    ...englishTopicTerms(value),
  ]
}

/** A short term ("ava", "lp", "hf") is matched as a word: inside "Avana" it matched every passage and found none. */
const holds = (haystack: string, term: string) =>
  term.length > 3 ? haystack.includes(term) : new RegExp(`(?<![\\p{L}\\p{N}])${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "u").test(haystack)

/** Fast local retrieval over the generated authoritative Avana corpus. */
export function searchAvanaCorpus(query: string, limit: number = ASK_AI_CONFIG.ragResultLimit): AvanaSearchResult {
  const terms = [...new Set(corpusTerms(query))]
  const boundedLimit = Math.min(Math.max(limit, 1), 8)
  const normalizedQuery = query.trim().toLowerCase()
  const ranked = AVANA_KNOWLEDGE_CHUNKS.map((chunk, index) => {
    const title = `${chunk.sourceTitle} ${chunk.locator}`.toLowerCase()
    const text = chunk.text.toLowerCase()
    const matchedTerms = terms.filter((term) => holds(title, term) || holds(text, term))
    const titleMatches = matchedTerms.filter((term) => holds(title, term)).length
    const phraseBoost = normalizedQuery.length >= 8 && text.includes(normalizedQuery) ? 8 : 0
    return { chunk, index, score: matchedTerms.length * 3 + titleMatches * 2 + phraseBoost }
  })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, boundedLimit)

  const entries = ranked.map(({ chunk }) => ({
    text: `${chunk.locator}\n\n${chunk.text}`,
    title: chunk.sourceTitle,
    metadata: {
      sourceTitle: chunk.sourceTitle,
      sourceUrl: chunk.sourceUrl,
      sourceKind: chunk.sourceKind,
      version: AVANA_KNOWLEDGE_VERSION,
    },
  }))
  return {
    text: entries.map((entry) => entry.text).join("\n\n---\n\n"),
    entries,
    usage: { tokens: 0 },
  }
}

export function searchAvanaKnowledge(query: string, limit: number = ASK_AI_CONFIG.ragResultLimit) {
  return runAvanaKnowledgeSearch(async () => searchAvanaCorpus(query, limit))
}

/** The docs live on avana.cc: a passage's page path ("/faq") becomes the page's address, so its source links and the answer can cite it. */
const DOCS_ORIGIN = "https://avana.cc"
const docsUrl = (path: string | undefined) => (path?.startsWith("/") ? `${DOCS_ORIGIN}${path}` : path)

export async function runAvanaKnowledgeSearch(search: () => Promise<AvanaSearchResult>) {
  try {
    const result = await search()
    if (result.entries.length === 0)
      return {
        status: "no_match" as const,
        message: RAG_NO_MATCH_MESSAGE,
        sources: [],
        retrievalTokens: result.usage.tokens,
      }
    return {
      status: "available" as const,
      text: result.text,
      sources: result.entries.map((entry) => ({
        domain: "avana",
        title: entry.metadata?.sourceTitle ?? entry.title ?? "Avana documentation",
        locator: entry.text.split("\n", 1)[0],
        url: docsUrl(entry.metadata?.sourceUrl),
        kind: entry.metadata?.sourceKind,
        version: entry.metadata?.version,
      })),
      retrievalTokens: result.usage.tokens,
    }
  } catch {
    return {
      status: "unavailable" as const,
      message: RAG_UNAVAILABLE_MESSAGE,
      sources: [],
      retrievalTokens: 0,
    }
  }
}

export const avanaRag = new RAG<
  Record<string, never>,
  { sourceId: string; sourceTitle: string; sourceKind: string; sourceUrl: string; version: string }
>(components.rag, {
  textEmbeddingModel: openai.embedding("text-embedding-3-small"),
  embeddingDimension: 1_536,
})

export const ingestCorpusIfVersionChanged = internalAction({
  args: { corpusVersion: v.string(), sourceId: v.optional(v.string()) },
  handler: async (ctx, { corpusVersion, sourceId }) => {
    if (corpusVersion !== AVANA_KNOWLEDGE_VERSION)
      throw new Error(`Corpus version mismatch: expected ${AVANA_KNOWLEDGE_VERSION}`)
    if (!process.env.OPENAI_API_KEY) throw new Error("OPENAI_API_KEY is required to embed the Avana corpus")
    const sourceIds = [...new Set(AVANA_KNOWLEDGE_CHUNKS.map((chunk) => chunk.sourceId))].filter(
      (id) => !sourceId || id === sourceId,
    )
    if (sourceId && sourceIds.length === 0) throw new Error(`Unknown Avana knowledge source: ${sourceId}`)

    const results = []
    for (const id of sourceIds) {
      const chunks = AVANA_KNOWLEDGE_CHUNKS.filter((chunk) => chunk.sourceId === id)
      const first = chunks[0]
      if (!first) continue
      const result = await avanaRag.add(ctx, {
        namespace: AVANA_RAG_NAMESPACE,
        key: id,
        title: first.sourceTitle,
        contentHash: `${AVANA_KNOWLEDGE_VERSION}:${id}`,
        metadata: {
          sourceId: id,
          sourceTitle: first.sourceTitle,
          sourceKind: first.sourceKind,
          sourceUrl: first.sourceUrl,
          version: AVANA_KNOWLEDGE_VERSION,
        },
        chunks: chunks.map((chunk) => ({
          text: `${chunk.locator}\n\n${chunk.text}`,
          keywords: `${chunk.sourceTitle} ${chunk.locator} ${chunk.text}`,
        })),
      })
      results.push({ sourceId: id, status: result.status, created: result.created, tokens: result.usage.tokens })
    }
    return { version: AVANA_KNOWLEDGE_VERSION, sources: results }
  },
})

/** Cost-free deploy/health check: verifies the Avana knowledge corpus is ingested and current. */
export const corpusHealth = internalQuery({
  args: {},
  handler: async (ctx) => {
    const namespace = await avanaRag.getNamespace(ctx, { namespace: AVANA_RAG_NAMESPACE })
    if (!namespace)
      return { ok: false, version: AVANA_KNOWLEDGE_VERSION, entries: 0, atVersion: 0, reason: "namespace missing" }
    const page = await avanaRag.list(ctx, { namespaceId: namespace.namespaceId, status: "ready", limit: 100 })
    const atVersion = page.page.filter((entry) => entry.metadata?.version === AVANA_KNOWLEDGE_VERSION).length
    return {
      ok: atVersion > 0,
      version: AVANA_KNOWLEDGE_VERSION,
      entries: page.page.length,
      atVersion,
      reason: atVersion > 0 ? "ok" : "no ready entries at current version",
    }
  },
})

const KNOWLEDGE_TOOL_DESCRIPTION =
  "Search the authoritative Avana whitepaper, developer documentation, and FAQ. Use before answering how Avana works, protocol architecture, LP collateral, valuation, borrowing, liquidation, governance, safety, or legal questions. The documents are in English: always write the query in English key terms (fees, Leverage, Umbrella, swap), whatever language the user writes in."

export const searchAvanaKnowledgeTool = createTool({
  description: KNOWLEDGE_TOOL_DESCRIPTION,
  inputSchema: z.object({ query: z.string().min(2).max(500) }),
  execute: (_ctx, { query }) => searchAvanaKnowledge(query),
})

/** The same search for one turn: its passages come numbered, counted with the turn's other reads (lib/askAI/citations.ts). */
export function numberedKnowledgeTool(cite: <T extends Awaited<ReturnType<typeof searchAvanaKnowledge>>>(result: T) => T) {
  return createTool({
    description: KNOWLEDGE_TOOL_DESCRIPTION,
    inputSchema: z.object({ query: z.string().min(2).max(500) }),
    execute: async (_ctx, { query }) => cite(await searchAvanaKnowledge(query)),
  })
}

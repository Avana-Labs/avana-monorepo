"use client"

import { useCallback, useSyncExternalStore } from "react"
import { everyWhileInUse, everyWhileVisible } from "@/app/lib/chain/visible-interval"
import { apiQueryUrl, CONFIG_COPY, CONFIG_READS, EDGE_ONLY_READS, edgeQueryUrl, edgeSnapshotPath, PUBLISHED_READS } from "./edge-queries"

/** Only the index (the explorers copy) is checked, and only once a sample: Convex writes it after every sample and it says when, so the next check waits until the next one can be there (a request per tab every five minutes, not every minute), and never runs in a hidden tab. */
const CHECK_MS = 60_000
const SAMPLE_MS = 5 * 60_000
/** How long after a sample its index can be read: the sample's own run, then the minute the edge may still serve the older file (edgeSnapshot.ts EDGE_MAX_AGE_SECONDS). */
export const INDEX_LAG_MS = 75_000
/** Prices are stale once two samples in a row are missed. */
export const PRICES_STALE_AFTER_MS = 2 * SAMPLE_MS
/** Three samples of five minutes: a copy no index confirmed for this long means Convex stopped publishing. */
const COPY_MAX_AGE_MS = 15 * 60_000

type Answer = { status: "loading" } | { status: "ready"; value: unknown } | { status: "failed"; value?: unknown }
type Copy = { value: unknown; at?: number; also?: Record<string, unknown>; files?: Record<string, number> }
type Entry = {
  answer: Answer
  also: Map<string, Answer>
  text: string | null
  at: number
  validAt: number
  files: Record<string, number> | undefined
  listeners: Set<() => void>
  running: Promise<void> | null
  api: string | null
  apiSince: number
  everyMs: number | undefined
}

const LOADING: Answer = { status: "loading" }
const MISSING: Answer = { status: "failed" }
const entries = new Map<string, Entry>()
let stopClock: (() => void) | null = null

function entryOf(url: string): Entry {
  let entry = entries.get(url)
  if (!entry) entries.set(url, (entry = { answer: LOADING, also: new Map(), text: null, at: 0, validAt: 0, files: undefined, listeners: new Set(), running: null, api: null, apiSince: 0, everyMs: undefined }))
  return entry
}

const indexUrl = () => edgeQueryUrl(CONFIG_COPY, {})
const pathOf = (url: string) => url.slice(url.lastIndexOf("/edge/") + 1)

function validUntil(url: string, at: number): number {
  const index = entryOf(indexUrl())
  const named = index.files?.[pathOf(url)]
  if (named === undefined) return at
  return at >= named ? Math.max(at, index.validAt) : named
}

function checkedPrices(value: unknown, laterMs: number): unknown {
  const snapshot = value as { prices?: { updatedAt: number }[]; status?: { updatedAt: number | null } } | null
  if (laterMs <= 0 || !snapshot?.prices || !snapshot.status) return value
  const { updatedAt } = snapshot.status
  return {
    ...snapshot,
    prices: snapshot.prices.map((row) => ({ ...row, updatedAt: row.updatedAt + laterMs })),
    status: { ...snapshot.status, updatedAt: updatedAt === null ? null : updatedAt + laterMs },
  }
}
const PRICES_PATH = edgeSnapshotPath("prices:getPriceSnapshot", {})

function answerWith(entry: Entry, url: string, copy: Copy) {
  const value = pathOf(url) === PRICES_PATH ? checkedPrices(copy.value, entry.validAt - entry.at) : copy.value
  const text = JSON.stringify(value)
  if (entry.answer.status !== "ready" || entry.text !== text) entry.answer = { status: "ready", value }
  entry.text = text
  entry.also = new Map(
    Object.entries(copy.also ?? {}).map(([key, answer]) => {
      const last = entry.also.get(key)
      return [key, last?.status === "ready" && JSON.stringify(last.value) === JSON.stringify(answer) ? last : { status: "ready", value: answer }]
    }),
  )
}

const old = (at: number) => Date.now() - at > COPY_MAX_AGE_MS
let indexAsked = 0

async function take(url: string, entry: Entry, source: string): Promise<void> {
  const index = url === indexUrl()
  const response = await fetch(source)
  if (!response.ok) throw new Error(String(response.status))
  const copy = (await response.json()) as Copy
  const file = source === url && entry.everyMs === undefined
  const at = file && typeof copy.at === "number" ? copy.at : Date.now()
  if (file && !index && old(at) && old(validUntil(url, at))) await read(indexUrl())
  const validAt = file && !index ? validUntil(url, at) : at
  if (old(validAt)) throw new Error("Convex stopped publishing this copy")
  Object.assign(entry, { at, validAt, ...(index ? { files: file ? copy.files : undefined } : {}) })
  answerWith(entry, url, copy)
}

async function load(url: string, entry: Entry): Promise<void> {
  if (url === indexUrl()) entry.api ??= apiQueryUrl(CONFIG_COPY, {})
  if (entry.apiSince > 0 && old(entry.apiSince)) entry.apiSince = 0
  if (entry.apiSince === 0) {
    try {
      return await take(url, entry, url)
    } catch {
      if (entry.answer.status === "ready" && !old(entry.validAt)) return
      if (!entry.api || entry.api === url) return failUnlessYoung(entry)
      entry.apiSince = Date.now()
    }
  }
  await take(url, entry, entry.api!).catch(() => failUnlessYoung(entry))
}

function read(url: string): Promise<void> {
  const entry = entryOf(url)
  return (entry.running ??= load(url, entry).finally(() => {
    entry.running = null
    notify(entry)
  }))
}

function failUnlessYoung(entry: Entry) {
  const last = entry.answer.status === "loading" ? undefined : entry.answer.value
  if (entry.answer.status !== "ready" || Date.now() - entry.validAt > COPY_MAX_AGE_MS) entry.answer = { status: "failed", value: last }
}

function notify(entry: Entry) {
  for (const listener of [...entry.listeners]) listener()
}

async function check(inUse: boolean): Promise<void> {
  const now = Date.now()
  const used = [...entries].filter(([url, { listeners, answer }]) => url !== indexUrl() && listeners.size > 0 && answer.status !== "failed")
  if (inUse) for (const [url, entry] of used) if (entry.everyMs !== undefined && now - entry.at >= entry.everyMs) void read(url)
  const files = used.filter(([, entry]) => entry.everyMs === undefined)
  const index = entryOf(indexUrl())
  if (files.length === 0 && (index.listeners.size === 0 || index.answer.status === "failed")) return
  const named = index.answer.status === "ready" && index.files !== undefined
  if (now < (named ? index.at + SAMPLE_MS + INDEX_LAG_MS : inUse ? 0 : indexAsked + SAMPLE_MS)) return
  indexAsked = now
  await read(indexUrl())
  for (const [url, entry] of files) {
    const named = index.files?.[pathOf(url)]
    if (named === undefined || named > entry.at) void read(url)
    else {
      const validAt = validUntil(url, entry.at)
      const laterMs = validAt - entry.validAt
      entry.validAt = validAt
      if (entry.answer.status === "ready" && laterMs > 0 && pathOf(url) === PRICES_PATH) answerWith(entry, url, { value: checkedPrices(entry.answer.value, laterMs) })
      else failUnlessYoung(entry)
      notify(entry)
    }
  }
}

function startClock(): () => void {
  // Both look once a minute and ask only what is due: the index once a sample on any visible tab (a price on an open screen must not look stale), a read with its own clock only while someone uses the page.
  const inUse = everyWhileInUse(() => void check(true), CHECK_MS)
  const stopIdle = everyWhileVisible(() => void check(false), CHECK_MS)
  return () => {
    inUse.stop()
    stopIdle()
  }
}

function subscribe(url: string, api: string, everyMs: number | undefined, listener: () => void): () => void {
  const entry = entryOf(url)
  Object.assign(entry, { api, everyMs })
  entry.listeners.add(listener)
  if (entry.answer.status === "loading") void read(url)
  stopClock ??= startClock()
  return () => {
    entry.listeners.delete(listener)
    if ([...entries.values()].some(({ listeners }) => listeners.size > 0)) return
    stopClock?.()
    stopClock = null
  }
}

function configAnswer(url: string, key: string): Answer {
  const { answer, also } = entryOf(url)
  return also.get(key) ?? (answer.status === "loading" ? LOADING : MISSING)
}

export function usePublicRead(name: string, args: Record<string, unknown> | null): Answer | null {
  const config = args && CONFIG_READS.has(name) ? edgeSnapshotPath(name, args) : null
  const everyMs = args && !config && EDGE_ONLY_READS.has(name) ? EDGE_ONLY_READS.get(name)! * 1_000 : undefined
  const url = config ? edgeQueryUrl(CONFIG_COPY, {}) : args && (PUBLISHED_READS.has(name) || everyMs !== undefined) ? edgeQueryUrl(name, args) : null
  const api = config ? apiQueryUrl(CONFIG_COPY, {}) : args ? apiQueryUrl(name, args) : ""
  return useSyncExternalStore(
    useCallback((listener: () => void) => (url ? subscribe(url, api, everyMs, listener) : () => undefined), [url, api, everyMs]),
    () => (!url ? null : config ? configAnswer(url, config) : entryOf(url).answer),
    () => (url ? LOADING : null),
  )
}

export async function readPublicOnce(name: string): Promise<unknown> {
  const url = edgeQueryUrl(name, {})
  const entry = entryOf(url)
  entry.api ??= apiQueryUrl(name, {})
  if (entry.answer.status !== "ready" || Date.now() - entry.validAt > SAMPLE_MS + INDEX_LAG_MS) await read(url)
  return entry.answer.status === "ready" ? entry.answer.value : undefined
}

/** Tests only: forget every copy. */
export function resetPublicReads() {
  entries.clear()
  indexAsked = 0
  stopClock?.()
  stopClock = null
}

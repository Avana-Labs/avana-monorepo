"use client"

import { useCallback, useEffect, useState } from "react"
import { CURRENCY_OPTIONS, LANGUAGE_OPTIONS, type CurrencyCode, type LanguageCode } from "@/app/components/display-preferences"

/** What the tab says of the person with each message: Ask AI offers to switch languages, or asks a name, from it. */
export type Asker = { language?: string; currency?: string; region?: string; named?: boolean }

export function askerFor(language: string | undefined, currency: string | undefined, named: boolean, region = browserRegion()): Asker {
  return { ...(language ? { language } : {}), ...(currency ? { currency } : {}), ...(region ? { region } : {}), named }
}

function browserRegion(): string | undefined {
  return typeof navigator === "undefined" ? undefined : navigator.language?.slice(0, 35) || undefined
}

type PersonalParts = {
  languageSwitch?: { language?: unknown; currency?: unknown; at?: unknown }
  nameSave?: { name?: unknown; at?: unknown }
}

export type PersonalChange = { key: string; language?: LanguageCode; currency?: CurrencyCode; name?: string }

const isLanguage = (code: unknown): code is LanguageCode => LANGUAGE_OPTIONS.some((option) => option.code === code)
const isCurrency = (code: unknown): code is CurrencyCode => CURRENCY_OPTIONS.some((option) => option.code === code)

/**
 * What the answers settled that this page applies: a yes to switching languages, or a name given. Only answers to
 * questions sent from this page, settled since it opened, and each once: a reload or another device never switches it.
 */
export function personalChanges(
  messages: ReadonlyArray<{ id: string; role: string }>,
  partsOf: (id: string) => unknown,
  sentHere: ReadonlySet<string>,
  openedAt: number,
  applied: ReadonlySet<string>,
): PersonalChange[] {
  let asked: string | undefined
  return messages.flatMap((message): PersonalChange[] => {
    if (message.role === "user") asked = message.id
    if (message.role !== "assistant" || !asked || !sentHere.has(asked)) return []
    const personal = (partsOf(message.id) as { personal?: PersonalParts } | undefined)?.personal
    const changes: PersonalChange[] = []
    const switched = personal?.languageSwitch
    if (switched && isLanguage(switched.language) && typeof switched.at === "number" && switched.at >= openedAt && !applied.has(`${message.id}:language`))
      changes.push({ key: `${message.id}:language`, language: switched.language, ...(isCurrency(switched.currency) ? { currency: switched.currency } : {}) })
    const named = personal?.nameSave
    if (named && typeof named.name === "string" && named.name.trim() && typeof named.at === "number" && named.at >= openedAt && !applied.has(`${message.id}:name`))
      changes.push({ key: `${message.id}:name`, name: named.name.trim().slice(0, 10) })
    return changes
  })
}

async function sandboxEngine() {
  return import("@sandbox/app/lib/sandbox-runtime/client")
}

/** The Sandbox identity's own name, as its Portfolio greeting reads it, and a save for it. */
export function useSandboxProfileName(sandbox: boolean): { name: string | null; loaded: boolean; save: (name: string) => Promise<void> } {
  const [state, setState] = useState<{ name: string | null; loaded: boolean }>({ name: null, loaded: false })
  const read = useCallback(async () => {
    const { runSandboxQuery } = await sandboxEngine()
    const profile = (await runSandboxQuery("wallet/profiles:getMine", {}).catch(() => null)) as { preferences?: { name?: string } } | null
    setState({ name: profile?.preferences?.name?.trim() || null, loaded: true })
  }, [])
  useEffect(() => {
    if (sandbox) void read().catch(() => setState({ name: null, loaded: true }))
  }, [read, sandbox])
  const save = useCallback(
    async (name: string) => {
      const { runSandboxMutation } = await sandboxEngine()
      await runSandboxMutation("wallet/profiles:savePreferences", { preferences: { name }, clientUpdatedAt: Date.now() })
      await read()
    },
    [read],
  )
  return { ...state, save }
}

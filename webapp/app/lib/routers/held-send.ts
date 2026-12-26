import type { Hex } from "viem"

/**
 * A send an action page follows, from the moment its wait starts until it lands, fails or is found gone. Its page
 * keeps Confirm locked the whole time, in this tab and, through the stored copy, after a reload or in another tab.
 * Past the long wait it is also held: the page shows it still pending and the wait goes on.
 */
export type HeldSend = {
  key: string
  chainId?: number
  account?: string
  hash?: Hex
  batchId?: string
  page?: string
  /** Past the long wait. */
  held?: boolean
}

/** Who looks at a page: a send of another wallet or network never locks it. */
export type SendViewer = { account?: string | null; chainId?: number | null }

/** What a send's wait holds on to: `followed` when an action page follows it. */
export type SendTicket = { key: string; followed: boolean }

/** The page's follow of one action, handed to its work: the action's wallet ties its sends to it. */
export type SendFollower = { readonly id: number }

/** What an action's work passes down to the wallet it sends with: its follower, when a page follows it. */
export type SendFollow = { follower?: SendFollower }

type Follower = { id: number; page?: string }

const STORAGE_KEY = "avana.sends-in-flight"
/** How often a stored send of another tab or an earlier load is looked up on the chain. */
const STORED_LOOK_MS = 15_000
/** How long an account shows nothing pending before a stored send without a receipt is let go. */
const STORED_GRACE_MS = 120_000

let nextId = 1
let version = 0
const followers: Follower[] = []
/** This tab's followed sends, by key. */
const live = new Map<string, HeldSend & { follower: number }>()
let stored: HeldSend[] | null = null
const quietSince = new Map<string, number>()
/** Sends tied to a follower by the wallet that sent them, by hash or batch id; null: never followed. */
const ties = new Map<string, number | null>()
const listeners = new Set<() => void>()

function publish() {
  version += 1
  for (const listener of [...listeners]) listener()
}

const currentPage = () => (typeof window === "undefined" ? undefined : window.location.pathname)
const same = (a: string | undefined, b: string | undefined) => a?.toLowerCase() === b?.toLowerCase()

function readStored(): HeldSend[] {
  if (stored) return stored
  stored = []
  try {
    const raw = typeof window === "undefined" ? null : window.localStorage.getItem(STORAGE_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    if (Array.isArray(parsed)) stored = parsed.filter((one): one is HeldSend => typeof one?.key === "string" && typeof one?.page === "string")
  } catch {
    // No storage: this tab's own sends still lock.
  }
  return stored
}

function writeStored(next: HeldSend[]) {
  stored = next
  try {
    if (next.length) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
    else window.localStorage.removeItem(STORAGE_KEY)
  } catch {
    // As above.
  }
}

function store(send: HeldSend) {
  const { held: _held, ...kept } = send
  writeStored([...readStored().filter((one) => one.key !== send.key), kept])
}

function unstore(key: string) {
  if (readStored().some((one) => one.key === key)) writeStored(readStored().filter((one) => one.key !== key))
}

/** Runs an action's sends with the page following them: past the long wait they are held instead of thrown. */
export async function followSend<T>(work: (follower: SendFollower) => Promise<T>): Promise<T> {
  return followAs(work, () => {})
}

async function followAs<T>(work: (follower: SendFollower) => Promise<T>, onChange: (follower: number) => void): Promise<T> {
  const follower: Follower = { id: nextId++, ...(currentPage() ? { page: currentPage() } : {}) }
  followers.push(follower)
  onChange(follower.id)
  try {
    return await work({ id: follower.id })
  } finally {
    followers.splice(followers.indexOf(follower), 1)
    let changed = false
    for (const [key, send] of live)
      if (send.follower === follower.id) {
        live.delete(key)
        unstore(key)
        changed = true
      }
    if (changed) publish()
  }
}

/** `followSend`, telling `onHeld` when one of its own sends is held (true, with it) and when it goes on (false). */
export async function followSendShowing<T>(work: (follower: SendFollower) => Promise<T>, onHeld: (isHeld: boolean, send?: HeldSend) => void): Promise<T> {
  let mine = 0
  let shown = false
  const unsubscribe = subscribeHeldSend(() => {
    const send = [...live.values()].find((one) => one.follower === mine && one.held)
    if (Boolean(send) === shown) return
    shown = !shown
    onHeld(shown, send)
  })
  try {
    return await followAs(work, (id) => (mine = id))
  } finally {
    unsubscribe()
  }
}

const sendId = (send: Pick<HeldSend, "hash" | "batchId">) => (send.batchId ? `batch:${send.batchId}` : `tx:${send.hash?.toLowerCase()}`)

/** The wallet that sent it ties a send to its follower (null: never followed), before its wait starts. */
export function tieSend(send: Pick<HeldSend, "hash" | "batchId">, follower: SendFollower | null) {
  ties.set(sendId(send), follower?.id ?? null)
}

/**
 * A send's wait starts. It belongs to the follower its wallet tied it to, while that follower still runs; a send no
 * wallet tied is never held, whatever else a page follows.
 */
export function beginSend(send: Omit<HeldSend, "key" | "page" | "held">): SendTicket {
  const id = sendId(send)
  const key = `${id}:${nextId++}`
  const tie = ties.get(id)
  ties.delete(id)
  const follower = tie == null ? undefined : followers.find((one) => one.id === tie)
  if (!follower) return { key, followed: false }
  const entry = { ...send, key, follower: follower.id, ...(follower.page ? { page: follower.page } : {}) }
  live.set(key, entry)
  if (entry.page) store(entry)
  publish()
  return { key, followed: true }
}

/** More of a followed send is known: its hash, its account. */
export function updateSend(ticket: SendTicket, more: Partial<Pick<HeldSend, "hash" | "account" | "chainId">>) {
  const entry = live.get(ticket.key)
  if (!entry) return
  const next = { ...entry, ...more }
  live.set(ticket.key, next)
  if (next.page) store(next)
  publish()
}

/**
 * A send past the long wait. True when a page follows it: it is held (shown still pending) and the caller keeps
 * waiting. False when nothing follows it: the caller says it is still pending instead.
 */
export function holdSend(ticket: SendTicket, more: Partial<Pick<HeldSend, "hash">> = {}): boolean {
  const entry = live.get(ticket.key)
  if (!ticket.followed || !entry) return false
  live.set(ticket.key, { ...entry, ...more, held: true })
  if (more.hash && entry.page) store({ ...entry, ...more })
  publish()
  return true
}

/** The send landed, failed or is gone: its page goes on. */
export function endSend(ticket: SendTicket) {
  const entry = live.get(ticket.key)
  if (!entry) return
  live.delete(ticket.key)
  unstore(ticket.key)
  publish()
}

/** Changes whenever any followed send does: the snapshot for `useSyncExternalStore`. */
export function heldSendVersion(): number {
  return version
}

/** This tab's newest held send, or null. */
export function heldSend(): HeldSend | null {
  return [...live.values()].findLast((one) => one.held) ?? null
}

/** Only a viewer whose wallet is known, and is the send's: with no wallet connected or before it loads, nothing locks. */
const seenBy = (send: HeldSend, viewer: SendViewer) =>
  Boolean(viewer.account) &&
  (send.chainId == null || viewer.chainId == null || send.chainId === viewer.chainId) &&
  (!send.account || same(send.account, viewer.account ?? undefined))

/** Whether any send, of any wallet, could lock `page` (or a held send of this tab's follows on): the viewer is read only then. */
export function anySendOn(page: string | undefined, following = false): boolean {
  if (following && [...live.values()].some((one) => one.held)) return true
  if (!page) return false
  return [...live.values()].some((one) => one.page === page) || readStored().some((one) => one.page === page && !live.has(one.key))
}

/**
 * The send that locks `page` for `viewer`: one of this tab's, or one stored by another tab or an earlier load that the
 * chain has not settled yet. Null when none.
 */
export function heldSendOn(page: string | undefined, viewer: SendViewer = {}): HeldSend | null {
  if (!page) return null
  const mine = [...live.values()].filter((one) => one.page === page && seenBy(one, viewer))
  const found = mine.find((one) => one.held) ?? mine[0]
  if (found) return found
  return readStored().find((one) => one.page === page && !live.has(one.key) && seenBy(one, viewer)) ?? null
}

/** A held send of a page this tab still follows, whatever page it is on now (the market changed under it). */
export function heldSendOfFollower(viewer: SendViewer = {}): HeldSend | null {
  return [...live.values()].findLast((one) => one.held && seenBy(one, viewer)) ?? null
}

type ChainReads = {
  getTransactionReceipt(args: { hash: Hex }): Promise<unknown>
  getTransactionCount(args: { address: Hex; blockTag: "latest" | "pending" }): Promise<number>
}

/** Lets go of stored sends another tab or an earlier load left: landed, or nothing of the account pending for a while. */
export async function settleStoredSends(clientOf: (chainId: number) => ChainReads | null, now = Date.now()): Promise<void> {
  const foreign = readStored().filter((one) => !live.has(one.key))
  let changed = false
  for (const send of foreign) {
    const client = send.chainId ? clientOf(send.chainId) : null
    if (!client) continue
    try {
      if (send.hash && (await client.getTransactionReceipt({ hash: send.hash }).catch(() => null))) {
        unstore(send.key)
        changed = true
        continue
      }
      if (!send.account) continue
      const address = send.account as Hex
      const [latest, pending] = await Promise.all([
        client.getTransactionCount({ address, blockTag: "latest" }),
        client.getTransactionCount({ address, blockTag: "pending" }),
      ])
      if (pending > latest) {
        quietSince.delete(send.key)
        continue
      }
      const since = quietSince.get(send.key) ?? now
      quietSince.set(send.key, since)
      if (now - since >= STORED_GRACE_MS) {
        quietSince.delete(send.key)
        unstore(send.key)
        changed = true
      }
    } catch {
      // A read that failed: the next look asks again.
    }
  }
  if (changed) publish()
}

let storedTimer: ReturnType<typeof setInterval> | null = null

function watchStored() {
  if (typeof window === "undefined") return
  const foreign = () => readStored().some((one) => !live.has(one.key))
  if (storedTimer || listeners.size === 0 || !foreign()) return
  const look = () => {
    if (listeners.size === 0 || !foreign()) {
      if (storedTimer) clearInterval(storedTimer)
      storedTimer = null
      return
    }
    void import("@/app/lib/chain/public-client").then(({ chainPublicClient }) =>
      settleStoredSends((chainId) => chainPublicClient(chainId) as unknown as ChainReads | null),
    )
  }
  storedTimer = setInterval(look, STORED_LOOK_MS)
  look()
}

if (typeof window !== "undefined")
  window.addEventListener("storage", (event) => {
    if (event.key !== STORAGE_KEY && event.key !== null) return
    stored = null
    publish()
    watchStored()
  })

export function subscribeHeldSend(listener: () => void): () => void {
  listeners.add(listener)
  watchStored()
  return () => {
    listeners.delete(listener)
  }
}

/** Forgets every send: tests only. */
export function resetHeldSends() {
  followers.length = 0
  live.clear()
  quietSince.clear()
  ties.clear()
  writeStored([])
  stored = null
  publish()
}

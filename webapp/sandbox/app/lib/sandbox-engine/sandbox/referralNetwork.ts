/**
 * The Sandbox wallet's simulated referral network: the friends it invited (when each joined, and the first action of
 * the ones who became active) and the referrers it ranks among on the leaderboard. Everything is derived from the
 * wallet address and the dates of its own history, so a tab's session shows the same network on every visit without
 * storing rows, and a Sandbox reset starts a new one. None of these addresses is a real wallet.
 */

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
/** A history shorter than this has no room for a believable invite timeline; the invites then use the last two weeks. */
const MIN_HISTORY_MS = 2 * DAY_MS
const FALLBACK_HISTORY_MS = 14 * DAY_MS

/** The invite-code alphabet of services/convex lib/referrals.ts: 8 characters, no 0, 1, i, l or o. */
const CODE_ALPHABET = "23456789abcdefghjkmnpqrstuvwxyz"
const CODE_LENGTH = 8

/** Rows the leaderboard shows, as services/convex wallet/referrals.ts does. */
const LEADERBOARD_SIZE = 50

export type InviteeAction = { kind: "supply" | "pledge" | "borrow"; amountUsd: number; at: number }

export type SandboxInvitee = {
  wallet: string
  joinedAt: number
  /** When the friend completed a first action, which makes the invite active; null while it is not. */
  activatedAt: number | null
  action: InviteeAction | null
}

export type LeaderboardRow = { rank: number; owner: string; invited: number; active: number }

/**
 * The invites, placed along the wallet's history (0 is its first action, 1 the start of this session), and what each
 * friend did first. Three of the five are active, so the "invite 3 active friends" quest is complete and the
 * leaderboard has a rank to show.
 */
const INVITES: ReadonlyArray<{
  at: number
  first: { kind: InviteeAction["kind"]; amountUsd: number; afterHours: number } | null
}> = [
  { at: 0.18, first: { kind: "supply", amountUsd: 2_400, afterHours: 5 } },
  { at: 0.36, first: { kind: "pledge", amountUsd: 12_850, afterHours: 20 } },
  { at: 0.52, first: null },
  { at: 0.7, first: { kind: "borrow", amountUsd: 1_500, afterHours: 9 } },
  { at: 0.88, first: null },
]

/** The other referrers on the leaderboard: wallets invited, and how many of those are active. */
const REFERRERS: ReadonlyArray<{ invited: number; active: number }> = [
  { invited: 36, active: 24 },
  { invited: 29, active: 19 },
  { invited: 22, active: 15 },
  { invited: 18, active: 11 },
  { invited: 13, active: 8 },
  { invited: 11, active: 6 },
  { invited: 8, active: 4 },
  { invited: 6, active: 4 },
  { invited: 7, active: 2 },
  { invited: 4, active: 2 },
  { invited: 3, active: 1 },
  { invited: 2, active: 1 },
  { invited: 2, active: 0 },
  { invited: 1, active: 0 },
]

/** FNV-1a of `text`: a stable 32-bit seed, never 0 (xorshift would stay at 0). */
function seedOf(text: string): number {
  let hash = 2166136261
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0 || 1
}

function nextState(state: number): number {
  let x = state
  x ^= x << 13
  x ^= x >>> 17
  x ^= x << 5
  return x >>> 0 || 1
}

/** A made-up but well-formed address, the same for the same label. */
export function seededAddress(label: string): string {
  let state = seedOf(label)
  let hex = ""
  while (hex.length < 40) {
    state = nextState(state)
    hex += state.toString(16).padStart(8, "0")
  }
  return `0x${hex.slice(0, 40)}`
}

/** The Sandbox wallet's invite code: always the same for the wallet, in the alphabet the app's links accept. */
export function sandboxReferralCode(wallet: string): string {
  let state = seedOf(`${wallet.toLowerCase()}:referral`)
  let code = ""
  for (let index = 0; index < CODE_LENGTH; index += 1) {
    state = nextState(state)
    code += CODE_ALPHABET[state % CODE_ALPHABET.length]
  }
  return code
}

/**
 * The friends the wallet invited, oldest first, dated inside its history (`start`, its first action, to `end`, when
 * this session began), so no invite is older than the wallet or newer than now.
 */
export function sandboxInvitees(wallet: string, start: number, end: number): SandboxInvitee[] {
  const from = end - start >= MIN_HISTORY_MS ? start : end - FALLBACK_HISTORY_MS
  const span = end - from
  return INVITES.map((invite, index) => {
    const joinedAt = Math.round(from + invite.at * span)
    const action = invite.first
      ? {
          kind: invite.first.kind,
          amountUsd: invite.first.amountUsd,
          at: Math.min(end, joinedAt + invite.first.afterHours * HOUR_MS),
        }
      : null
    return {
      wallet: seededAddress(`${wallet.toLowerCase()}:invite:${index}`),
      joinedAt,
      activatedAt: action?.at ?? null,
      action,
    }
  })
}

/**
 * When the invites complete the referral quests: the first friend joining ("Send your first invite") and the third
 * friend becoming active ("Invite 3 active friends"); null for a quest they do not complete.
 */
export function referralMilestones(invitees: readonly SandboxInvitee[]): {
  firstInviteAt: number | null
  thirdActiveAt: number | null
} {
  const joined = invitees.map((invitee) => invitee.joinedAt).sort((a, b) => a - b)
  const activated = invitees
    .map((invitee) => invitee.activatedAt)
    .filter((at): at is number => at !== null)
    .sort((a, b) => a - b)
  return { firstInviteAt: joined[0] ?? null, thirdActiveAt: activated[2] ?? null }
}

/**
 * The leaderboard as services/convex ranks it (`wallet.referrals.leaderboard`): referrers with an invite, by active
 * invited wallets and then wallets invited, ties sharing a rank, the top 50. The Sandbox wallet ranks among the seeded
 * referrers with its own counts; `me` is its place when `asking` is that wallet.
 */
export function sandboxLeaderboard(
  wallet: string,
  own: { invited: number; active: number },
  asking: string | null,
): { rows: LeaderboardRow[]; me: { rank: number; invited: number; active: number } | null } {
  const owner = wallet.toLowerCase()
  const ranked = [
    ...REFERRERS.map((counts, index) => ({ owner: seededAddress(`referrer:${index}`), ...counts })),
    { owner, ...own },
  ]
    .filter((row) => row.invited > 0)
    .sort((a, b) => b.active - a.active || b.invited - a.invited)
    .slice(0, LEADERBOARD_SIZE)
  const rows = ranked.map((row) => ({
    rank: ranked.findIndex((other) => other.active === row.active && other.invited === row.invited) + 1,
    owner: row.owner,
    invited: row.invited,
    active: row.active,
  }))
  const mine = asking?.toLowerCase() === owner ? rows.find((row) => row.owner === owner) : undefined
  return { rows, me: mine ? { rank: mine.rank, invited: mine.invited, active: mine.active } : null }
}

/**
 * The notifications drawer's words, composed from the digest's fields (services/convex lib/digest.ts, and the Sandbox
 * engine's `wallet/notifications:digest`). Every sentence is one translation key with named slots, so word order can
 * change per language; names, pairs and amounts fill the slots and are never translated.
 */

import { fixedDigits, localizeFigureLabel } from "@/app/lib/format"
import type { Digest, DigestItem } from "@/convex/lib/digest"
import { dayPartFromLocalHour } from "@/app/lib/ask-ai/greeting"
import { DEFAULT_APP_SETTINGS } from "@/app/lib/settings/app-settings"

export type { Digest, DigestItem } from "@/convex/lib/digest"

type T = (key: string) => string
type Formatters = {
  money: (usd: number) => string
  when: (at: number) => string
  /** The wallet's own Settings → Alerts level, for an item that names none (`alertLevelOf`). */
  alertBelow?: number
}

/**
 * The alert level a position's sentence, health bar and chips all name: its own (set from its row, else the wallet's
 * Settings level, which the digest already resolves), else the wallet's Settings level, never a fixed 2 (XM6).
 */
export function alertLevelOf(item: Pick<DigestItem, "alertBelow">, settingsBelow?: number): number {
  return item.alertBelow ?? settingsBelow ?? DEFAULT_APP_SETTINGS.alerts.healthFactorBelow
}

/** Fills `{slot}`s of an already translated sentence. */
export function fill(sentence: string, slots: Record<string, string>): string {
  return sentence.replace(/\{(\w+)\}/g, (whole, name: string) => slots[name] ?? whole)
}

export const pct = (value: number) => `${fixedDigits(value, 2)}%`
// A health factor in the viewer's digits ("1,85" in German), as every figure beside it.
export const hf = (value: number) => fixedDigits(value, 2)

/** The alert levels a position can take in Things to watch, safest first. */
export const POSITION_ALERT_PRESETS = [
  { below: 2, label: "Safe" },
  { below: 1.5, label: "Balanced" },
  { below: 1.25, label: "Tight" },
  { below: 1.1, label: "Risky" },
] as const

/** The same day parts as the Portfolio headline (the visitor's own clock), so the two never disagree. */
/** Past this many characters a name takes the short "Hi, {name}" instead of "Good morning, {name}". */
export const LONG_GREETING_NAME = 14

export function greeting(name: string | null, hour: number, t: T): string {
  if (name && name.length > LONG_GREETING_NAME) return fill(t("Hi, {name}"), { name })
  const part = dayPartFromLocalHour(hour)
  const evening = part === "evening" || part === "late"
  const morning = part === "morning"
  if (!name) return evening ? t("Good evening") : morning ? t("Good morning") : t("Good afternoon")
  const sentence = evening ? t("Good evening, {name}") : morning ? t("Good morning, {name}") : t("Good afternoon, {name}")
  return fill(sentence, { name })
}

/** The brief's sentences, in reading order; empty when there is nothing worth saying. */
export function briefLines(d: Digest, t: T, f: Formatters): string[] {
  const lines: string[] = []
  const { brief } = d
  if (brief.earnedUsd !== null && brief.earnedUsd >= 0.01) {
    lines.push(fill(t("In the last 24 hours your positions earned about {amount}."), { amount: f.money(brief.earnedUsd) }))
  } else if (brief.netValueUsd !== null && brief.changeUsd !== null && Math.abs(brief.changeUsd) >= 0.01) {
    const key = brief.changeUsd >= 0 ? "Your positions are worth {value}, up {change} in the last 24 hours." : "Your positions are worth {value}, down {change} in the last 24 hours."
    lines.push(fill(t(key), { value: f.money(brief.netValueUsd), change: f.money(Math.abs(brief.changeUsd)) }))
  }
  if (brief.best) lines.push(fill(t("{subject} is your best performer at {rate} APY."), { subject: brief.best.subject, rate: pct(brief.best.apyPct) }))
  for (const move of brief.rateMoves) lines.push(rateMoveLine(move, t))
  return lines
}

/** A pair as the drawer shows it: "CRV / crvUSD". */
export const pairLabel = (subject: string) => subject.replace(/\s*\/\s*/g, " / ")

const isPositionItem = (item: DigestItem) =>
  (item.kind === "liquidation-risk" || item.kind === "health-low" || item.kind === "position") && typeof item.healthFactor === "number"

/** The wallet's lowest-health position across Needs you and Things to watch; null with none. */
export function lowestHealth(d: Digest): DigestItem | null {
  let lowest: DigestItem | null = null
  for (const item of [...d.needs, ...d.watch]) {
    if (isPositionItem(item) && (lowest === null || (item.healthFactor as number) < (lowest.healthFactor as number))) lowest = item
  }
  return lowest
}

/**
 * The Summary card's template sentence, from the same numbers the cards show: what the day earned (or how the value
 * moved), the position nearest its alert (or that nothing needs the wallet), and the first rate move.
 */
export function summaryLine(d: Digest, t: T, f: Formatters, lead: string | null = null): string {
  const parts: string[] = lead ? [`${lead}.`] : []
  const { brief } = d
  if (brief.earnedUsd !== null && brief.earnedUsd >= 0.01) {
    parts.push(fill(t("You earned {amount} in the last 24 hours."), { amount: f.money(brief.earnedUsd) }))
  } else if (brief.netValueUsd !== null && brief.changeUsd !== null && Math.abs(brief.changeUsd) >= 0.01) {
    const key = brief.changeUsd >= 0 ? "Your positions are worth {value}, up {change} in the last 24 hours." : "Your positions are worth {value}, down {change} in the last 24 hours."
    parts.push(fill(t(key), { value: f.money(brief.netValueUsd), change: f.money(Math.abs(brief.changeUsd)) }))
  }
  // Positions under their alert, lowest health first. The digest carries no debt or collateral amounts, so the
  // sentence names the action (repay or deleverage) and the level to reach, never a dollar figure.
  const under = d.needs.filter(isPositionItem).sort((a, b) => (a.healthFactor as number) - (b.healthFactor as number))
  const lowest = under[0]
  const near = watchItems(d.watch, f.alertBelow).find(isPositionItem)
  const first = d.needs[0]
  if (lowest) {
    const subject = pairLabel(lowest.subject)
    const level = hf(alertLevelOf(lowest, f.alertBelow))
    parts.push(
      under.length > 1
        ? fill(t("{count} positions are under your alert. {subject} is lowest at {hf}."), { count: String(under.length), subject, hf: hf(lowest.healthFactor as number) })
        : itemCopy({ ...lowest, subject }, t, f).body,
    )
    parts.push(fill(t(isLoop(lowest) ? "Deleverage to bring it back above {level}." : "Repay some debt to bring it back above {level}."), { level }))
  } else if (near) {
    parts.push(fill(t("{subject} is nearest your {level} alert, at {hf} health."), { subject: pairLabel(near.subject), level: hf(alertLevelOf(near, f.alertBelow)), hf: hf(near.healthFactor as number) }))
  } else if (first) {
    parts.push(itemCopy({ ...first, subject: pairLabel(first.subject) }, t, f).body)
  } else {
    parts.push(t("Nothing needs you right now."))
    const move = brief.rateMoves[0]
    if (move) parts.push(rateMoveLine(move, t))
  }
  return parts.join(" ")
}

export function rateMoveLine(move: DigestItem, t: T): string {
  const up = (move.ratePct ?? 0) > (move.prevRatePct ?? 0)
  const key =
    move.side === "borrow"
      ? up
        ? "{subject} borrow rate is up to {rate} (was {prev})."
        : "{subject} borrow rate is down to {rate} (was {prev})."
      : up
        ? "{subject} deposit rate is up to {rate} (was {prev})."
        : "{subject} deposit rate is down to {rate} (was {prev})."
  return fill(t(key), { subject: move.subject, rate: pct(move.ratePct ?? 0), prev: pct(move.prevRatePct ?? 0) })
}

/** Whether an item is about a loop (its button lowers leverage) rather than a Borrow market (its button repays). */
const isLoop = (item: DigestItem) => item.positionKey?.startsWith("loop:") ?? false

export type ItemCopy = { title: string; body: string; button: string; tone: "danger" | "warning" | "neutral" | "good" }

export function itemCopy(item: DigestItem, t: T, f: Formatters): ItemCopy {
  const health = typeof item.healthFactor === "number" ? hf(item.healthFactor) : "—"
  switch (item.kind) {
    case "liquidation-risk":
      return {
        title: t("Close to liquidation"),
        body: fill(localizeFigureLabel(t("{subject} is at {hf} health. Liquidation starts at 1.00.")), { subject: item.subject, hf: health }),
        button: t(isLoop(item) ? "Deleverage" : "Repay now"),
        tone: "danger",
      }
    case "health-low":
      return {
        title: t("Below your alert level"),
        body: fill(t("{subject} is at {hf} health, under your {level} alert."), { subject: item.subject, hf: health, level: hf(alertLevelOf(item, f.alertBelow)) }),
        button: t(isLoop(item) ? "Deleverage" : "Repay now"),
        tone: "warning",
      }
    case "cooldown-ready":
      return {
        title: t("Cooldown complete"),
        body:
          item.endsAt !== undefined
            ? fill(t("{amount} of {subject} can be withdrawn. The window closes {when}."), { amount: f.money(item.amountUsd ?? 0), subject: item.subject, when: f.when(item.endsAt) })
            : fill(t("{amount} of {subject} can be withdrawn."), { amount: f.money(item.amountUsd ?? 0), subject: item.subject }),
        button: t("Withdraw now"),
        tone: "good",
      }
    case "rewards-ready":
      return { title: t("Rewards ready"), body: t("Your AVA can be redeemed for lower fees."), button: t("Redeem AVA"), tone: "good" }
    case "tx-pending":
      return { title: t("Transaction pending"), body: t("It is still waiting to be included in a block."), button: t("View receipt"), tone: "warning" }
    case "tx-failed":
      return { title: t("Transaction failed"), body: t("It did not go through. No funds moved except the gas fee."), button: t("View receipt"), tone: "danger" }
    case "earn-idle":
      return {
        title: fill(t("{subject} could earn {rate}"), { subject: item.subject, rate: pct(item.ratePct ?? 0) }),
        body: fill(t("You hold {amount} of {subject} that is not earning yet."), { amount: f.money(item.amountUsd ?? 0), subject: item.subject }),
        button: t("Deposit now"),
        tone: "neutral",
      }
    case "loop-fit":
      return {
        title: fill(t("Loop {subject} up to {rate}"), { subject: item.subject, rate: pct(item.ratePct ?? 0) }),
        body: t("You already hold the collateral for this loop."),
        button: t("View loop"),
        tone: "neutral",
      }
    case "rate-move":
      return { title: item.subject, body: rateMoveLine(item, t), button: t("View market"), tone: "neutral" }
    case "checkin":
      // The check-in as Ask AI set it ("ETH price above $1"), and its reading when it fired.
      return { title: item.subject, body: item.detail ?? t("Check-in reached"), button: t("Open chat"), tone: "neutral" }
    case "position":
    default:
      return { title: item.subject, body: fill(t("Health {hf}"), { hf: health }), button: t("View position"), tone: "neutral" }
  }
}

/** The critical banner's sentence: personal when the wallet saved a name. */
export function criticalLine(item: DigestItem, name: string | null, t: T): string {
  const health = typeof item.healthFactor === "number" ? hf(item.healthFactor) : "—"
  return name
    ? fill(t("{name}, can you look at this? Your {subject} position is at {hf} health."), { name, subject: item.subject, hf: health })
    : fill(t("Can you look at this? Your {subject} position is at {hf} health."), { subject: item.subject, hf: health })
}

/** Where a health factor sits on the bar: 1.00 at the left, 3.00 and above at the right. */
export function healthBarPosition(value: number): number {
  return Math.min(1, Math.max(0, (value - 1) / 2))
}

/** The icon row for an item: the subject's tokens, under the category the icon resolver reads. */
export function iconRowOf(item: DigestItem): { kind: string; category: "earn" | "borrow" | "loop" | "rewards" | "positions"; body: string } {
  const category =
    item.kind === "rewards-ready"
      ? "rewards"
      : item.kind === "liquidation-risk" || item.kind === "health-low" || item.kind === "position" || item.kind === "checkin"
        ? "positions"
        : item.kind === "loop-fit"
          ? "loop"
          : item.side === "borrow"
            ? "borrow"
            : "earn"
  const kind = item.kind === "liquidation-risk" ? "liquidation-risk" : item.kind === "health-low" ? "health" : item.kind === "tx-failed" ? "tx-failed" : "tx"
  return { kind, category, body: item.subject.replace("/", " / ") }
}

/** Every key this module translates, for the locale files. */
export const DIGEST_PHRASES = [
  "Check-in reached",
  "Open chat",
  "Good morning",
  "Good afternoon",
  "Good evening",
  "Good morning, {name}",
  "Good afternoon, {name}",
  "Good evening, {name}",
  "In the last 24 hours your positions earned about {amount}.",
  "Your positions are worth {value}, up {change} in the last 24 hours.",
  "Your positions are worth {value}, down {change} in the last 24 hours.",
  "{subject} is your best performer at {rate} APY.",
  "{subject} borrow rate is up to {rate} (was {prev}).",
  "{subject} borrow rate is down to {rate} (was {prev}).",
  "{subject} deposit rate is up to {rate} (was {prev}).",
  "{subject} deposit rate is down to {rate} (was {prev}).",
  "Close to liquidation",
  "{subject} is at {hf} health. Liquidation starts at 1.00.",
  "Deleverage",
  "Repay now",
  "Below your alert level",
  "{subject} is at {hf} health, under your {level} alert.",
  "Cooldown complete",
  "{amount} of {subject} can be withdrawn. The window closes {when}.",
  "{amount} of {subject} can be withdrawn.",
  "Withdraw now",
  "Rewards ready",
  "Your AVA can be redeemed for lower fees.",
  "Redeem AVA",
  "Transaction pending",
  "It is still waiting to be included in a block.",
  "View receipt",
  "Transaction failed",
  "It did not go through. No funds moved except the gas fee.",
  "{subject} could earn {rate}",
  "You hold {amount} of {subject} that is not earning yet.",
  "Deposit now",
  "Loop {subject} up to {rate}",
  "You already hold the collateral for this loop.",
  "View loop",
  "View market",
  "Health {hf}",
  "View position",
  "{name}, can you look at this? Your {subject} position is at {hf} health.",
  "Can you look at this? Your {subject} position is at {hf} health.",
  "Needs you",
  "Things to watch",
  "Nothing needs you right now.",
  "{left} of {limit} Ask AI questions left today.",
  "Alert me below",
  "Safe",
  "Balanced",
  "Tight",
  "Preview",
  "Preview alert",
  "Stop preview",
  "Dismiss",
  "Connect a wallet to see what needs you.",
  "Liquidation {hf}",
  "Your alert",
  "Summary",
  "Today",
  "Watching",
  "Earned, 24h",
  "Best position",
  "Lowest health",
  "You earned {amount} in the last 24 hours.",
  "{subject} is nearest your {level} alert, at {hf} health.",
  "{count} positions are under your alert. {subject} is lowest at {hf}.",
  "Deleverage to bring it back above {level}.",
  "Repay some debt to bring it back above {level}.",
] as const

/** How close above its alert level a healthy position still shows in Things to watch (health under alert × 1.1). */
export const WATCH_MARGIN = 1.1
/** Things to watch stays short: the positions nearest their alert, then the rest (offers, rate moves). */
export const WATCH_LIMIT = 3

/**
 * Things to watch, quiet (Josue, 22 Dec: it listed every pool): only positions drifting toward their own alert level,
 * nearest first, then any offer or rate move, three rows at most. A position comfortably above its alert says nothing.
 */
export function watchItems(watch: readonly DigestItem[], settingsBelow?: number): DigestItem[] {
  const near = watch.filter(
    (item) =>
      item.kind !== "position" ||
      (typeof item.healthFactor === "number" && item.healthFactor < alertLevelOf(item, settingsBelow) * WATCH_MARGIN),
  )
  const positions = near.filter((item) => item.kind === "position")
  const others = near.filter((item) => item.kind !== "position")
  return [...positions, ...others].slice(0, WATCH_LIMIT)
}

/** Every sentence is one translation key with named slots, so word order can change per language; names, pairs and amounts fill the slots and are never translated. */

import { fixedDigits, localizeFigureLabel } from "@/app/lib/format"
import { formatHealthFactor } from "@/app/lib/home-view-model"
import type { Digest, DigestItem } from "@/convex/lib/digest"
import { dayPartFromLocalHour } from "@/app/lib/ask-ai/greeting"
import { DEFAULT_APP_SETTINGS } from "@/app/lib/settings/app-settings"
import { vaultTokenPair } from "@/app/lib/vault-token-pair"

export type { Digest, DigestItem } from "@/convex/lib/digest"

type T = (key: string) => string
type Formatters = {
  money: (usd: number) => string
  when: (at: number) => string
  alertBelow?: number
}

/** The alert level a position's sentence, health bar and chips all name: its own (set from its row, else the wallet's Settings level, which the digest already resolves), else the wallet's Settings level, never a fixed 2. */
export function alertLevelOf(item: Pick<DigestItem, "alertBelow">, settingsBelow?: number): number {
  return item.alertBelow ?? settingsBelow ?? DEFAULT_APP_SETTINGS.alerts.healthFactorBelow
}

export function fill(sentence: string, slots: Record<string, string>): string {
  return sentence.replace(/\{(\w+)\}/g, (whole, name: string) => slots[name] ?? whole)
}

export const pct = (value: number) => `${fixedDigits(value, 2)}%`
// A health factor as every other place writes it (`formatHealthFactor`): the viewer's digits ("1,85" in German), never rounded up onto 1.00 or 1.10.
export const hf = (value: number) => formatHealthFactor(value)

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


/** A position's pair as the lists name it (`formatBorrowPairLabel`: "WETH / GHO", never "ETH/GHO"), without loading the
    lists' module into the header. A vault share symbol ("avuni-v2-USDC-GHO-F") is named by its pair too; any other subject is left as it is. */
export const pairLabel = (subject: string) => {
  const vault = vaultTokenPair(subject.trim())
  const parts = vault ?? (subject.includes("/") ? subject.trim().split(/\s*\/\s*/) : null)
  return parts ? parts.map((part) => (part === "ETH" ? "WETH" : part)).join(" / ") : subject
}

const isPositionItem = (item: DigestItem) =>
  (item.kind === "liquidation-risk" || item.kind === "health-low" || item.kind === "position") && typeof item.healthFactor === "number"

export function lowestHealth(d: Digest): DigestItem | null {
  let lowest: DigestItem | null = null
  for (const item of [...d.needs, ...d.watch]) {
    if (isPositionItem(item) && (lowest === null || (item.healthFactor as number) < (lowest.healthFactor as number))) lowest = item
  }
  return lowest
}

export function summaryLine(d: Digest, t: T, f: Formatters, lead: string | null = null): string {
  const parts: string[] = lead ? [`${lead}.`] : []
  const { brief } = d
  if (brief.earnedUsd !== null && brief.earnedUsd >= 0.01) {
    parts.push(fill(t("You earned {amount} in the last 24 hours."), { amount: f.money(brief.earnedUsd) }))
  } else if (brief.netValueUsd !== null && brief.changeUsd !== null && Math.abs(brief.changeUsd) >= 0.01) {
    const key = brief.changeUsd >= 0 ? "Your positions are worth {value}, up {change} in the last 24 hours." : "Your positions are worth {value}, down {change} in the last 24 hours."
    parts.push(fill(t(key), { value: f.money(brief.netValueUsd), change: f.money(Math.abs(brief.changeUsd)) }))
  }
  // Positions under their alert, lowest health first. The digest carries no debt or collateral amounts, so the sentence names the action (repay or deleverage) and the level to reach, never a dollar figure.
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

const isLoop = (item: DigestItem) => item.positionKey?.startsWith("loop:") ?? false

export type ItemCopy = { title: string; body: string; button: string; tone: "danger" | "warning" | "neutral" | "good" }

export function itemCopy(item: DigestItem, t: T, f: Formatters): ItemCopy {
  const health = typeof item.healthFactor === "number" ? hf(item.healthFactor) : "—"
  switch (item.kind) {
    case "liquidated":
      return {
        title: t("Position liquidated"),
        body: t("One of your borrow positions was liquidated. Open your positions to see what remains."),
        button: t("View portfolio"),
        tone: "danger",
      }
    case "liquidation-risk":
      return {
        title: t("Close to liquidation"),
        body: fill(localizeFigureLabel(t("{subject} is at {hf} health. Liquidation starts at 1.00.")), { subject: pairLabel(item.subject), hf: health }),
        button: t(isLoop(item) ? "Deleverage" : "Repay now"),
        tone: "danger",
      }
    case "health-low":
      return {
        title: t("Below your alert level"),
        body: fill(t("{subject} is at {hf} health, under your {level} alert."), { subject: pairLabel(item.subject), hf: health, level: hf(alertLevelOf(item, f.alertBelow)) }),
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
        title: fill(t("Leverage {subject} up to {rate}"), { subject: item.subject, rate: pct(item.ratePct ?? 0) }),
        body: t("You already hold the collateral for this market."),
        button: t("View market"),
        tone: "neutral",
      }
    case "rate-move":
      return { title: item.subject, body: rateMoveLine(item, t), button: t("View market"), tone: "neutral" }
    case "checkin":
      return { title: item.subject, body: item.detail ?? t("Check-in reached"), button: t("Open chat"), tone: "neutral" }
    case "position":
    default:
      return { title: pairLabel(item.subject), body: fill(t("Health {hf}"), { hf: health }), button: t("View position"), tone: "neutral" }
  }
}

export function criticalLine(item: DigestItem, name: string | null, t: T): string {
  const health = typeof item.healthFactor === "number" ? hf(item.healthFactor) : "—"
  return name
    ? fill(t("{name}, can you look at this? Your {subject} position is at {hf} health."), { name, subject: pairLabel(item.subject), hf: health })
    : fill(t("Can you look at this? Your {subject} position is at {hf} health."), { subject: pairLabel(item.subject), hf: health })
}

/** Where a health factor sits on the bar: 1.00 at the left, 3.00 and above at the right. */
export function healthBarPosition(value: number): number {
  return Math.min(1, Math.max(0, (value - 1) / 2))
}

export function iconRowOf(item: DigestItem): { kind: string; category: "earn" | "borrow" | "loop" | "rewards" | "positions"; body: string } {
  const category =
    item.kind === "rewards-ready"
      ? "rewards"
      : item.kind === "liquidated" || item.kind === "liquidation-risk" || item.kind === "health-low" || item.kind === "position" || item.kind === "checkin"
        ? "positions"
        : item.kind === "loop-fit"
          ? "loop"
          : item.side === "borrow"
            ? "borrow"
            : "earn"
  const kind = item.kind === "liquidated" ? "liquidated" : item.kind === "liquidation-risk" ? "liquidation-risk" : item.kind === "health-low" ? "health" : item.kind === "tx-failed" ? "tx-failed" : "tx"
  const vault = vaultTokenPair(item.subject.trim())
  return { kind, category, body: vault ? vault.join(" / ") : item.subject.replace("/", " / ") }
}


/** How close above its alert level a healthy position still shows in Things to watch (health under alert × 1.1). */
export const WATCH_MARGIN = 1.1
export const WATCH_LIMIT = 3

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

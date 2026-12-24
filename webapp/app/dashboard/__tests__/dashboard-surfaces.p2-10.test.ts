import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"

describe("Dashboard and Express surface tokens", () => {
  it("P2-10: aligns dashboard metric cards with hero card surfaces", () => {
    const debts = readFileSync(resolve(__dirname, "../borrow-tab/debts-table.tsx"), "utf8")
    const supplies = readFileSync(resolve(__dirname, "../borrow-tab/supplies-table.tsx"), "utf8")
    const hero = readFileSync(resolve(__dirname, "../_rewards-components/rewards-balance-hero.tsx"), "utf8")
    const token = readFileSync(resolve(__dirname, "../../components/card-surface-tokens.ts"), "utf8")

    // The hero card takes its surface from the shared stat card class (type-scale STAT_CARD_CLASS: bg-card).
    const typeScale = readFileSync(resolve(__dirname, "../../lib/ui/type-scale.ts"), "utf8")
    expect(hero).toContain("STAT_CARD_CLASS")
    expect(typeScale).toMatch(/export const STAT_CARD_CLASS = "[^"]*\bbg-card\b/)
    expect(token).toContain('"rounded-radius-card border-0 bg-card shadow-none"')
    expect(debts).toMatch(/export function CurrentLtvCard[\s\S]*DASHBOARD_SNAPSHOT_SURFACE_CLASS/)
    expect(supplies).toContain("DASHBOARD_SNAPSHOT_SURFACE_CLASS")
    expect(debts).not.toMatch(/export function CurrentLtvCard[\s\S]*bg-background/)
  })
})

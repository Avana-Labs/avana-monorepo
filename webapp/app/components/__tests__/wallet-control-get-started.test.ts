import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"
import { WALLET_CTA_LABEL, walletButtonClasses } from "@/app/components/wallet-control-shared"

const read = (file: string) => readFileSync(resolve(__dirname, "..", file), "utf8")

describe("header wallet CTA", () => {
  it.each(["desktop", "mobile"] as const)("uses the theme brand foreground on %s", (size) => {
    const { brand, pill } = walletButtonClasses(size)
    expect(brand).toMatch(/\bbg-brand\b/)
    expect(brand).toMatch(/\btext-brand-foreground\b/)
    // The connected address pill keeps its fixed width.
    expect(pill).toMatch(/w-\[/)
  })

  it("reserves the address pill's width on desktop so the 1440px+ header grid never reflows", () => {
    const { brand, pill } = walletButtonClasses("desktop")
    const width = (classes: string) => /(?:^|\s)w-\[(\d+)px\]/.exec(classes)?.[1]
    expect(width(brand)).toBeDefined()
    expect(width(brand)).toBe(width(pill))
  })

  it("keeps the mobile CTA compact", () => {
    expect(walletButtonClasses("mobile").brand).not.toMatch(/(?:^|\s)w-\[1(24|36)px\]/)
  })

  it("says Connect in the desktop header and Get Started on phones before a wallet is connected", () => {
    expect(WALLET_CTA_LABEL).toEqual({ desktop: "Connect", mobile: "Get Started" })
    for (const file of ["wallet-control.tsx", "wallet-control-connected.tsx"]) {
      expect(read(file)).toMatch(/t\(WALLET_CTA_LABEL\[size\]\)/)
    }
  })
})

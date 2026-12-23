import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"
import { WALLET_CTA_BUTTON, WALLET_CTA_LABEL, WALLET_TRIGGER_WIDTH, walletButtonClasses } from "@/app/components/wallet-control-shared"

const read = (file: string) => readFileSync(resolve(__dirname, "..", file), "utf8")
/** Every width class in a class list. */
const widths = (classes: string) => classes.split(" ").filter((name) => /(^|:)(max-)?w-/.test(name))

describe("header wallet CTA", () => {
  // B1: the CTA is the shared Button's secondary (outline) variant at sm, so the button tokens alone style it.
  it.each(["desktop", "mobile"] as const)("leaves colour, border, height and radius to the shared Button on %s", (size) => {
    expect(WALLET_CTA_BUTTON).toEqual({ variant: "outline", size: "sm" })
    const names = walletButtonClasses(size).cta.split(" ")
    expect(names.filter((name) => /(^|:)(bg-|text-|border|h-|rounded)/.test(name))).toEqual([])
  })

  it("renders Connect, Get Started and Sign in as that Button", () => {
    for (const file of ["wallet-control.tsx", "wallet-control-connected.tsx"]) {
      const source = read(file)
      expect(source).toMatch(/<Button\s+type="button"\s+\{\.\.\.WALLET_CTA_BUTTON\}/)
      expect(source).not.toMatch(/\bbrand\b/)
    }
    expect(read("wallet-control.tsx")).toMatch(/buttonVariants\(\{ \.\.\.WALLET_CTA_BUTTON, className: cta \}\)/)
  })

  // Every state is as wide as its content, so no empty run sits between the header icons and the control; the cap is
  // 160px on desktop (Japanese "サンドボックス" fits) and 124px on phones below 640px.
  it("caps the wallet control's width without fixing it", () => {
    expect(WALLET_TRIGGER_WIDTH).toEqual({ desktop: "max-w-[160px]", mobile: "max-w-[124px] sm:max-w-[160px]" })
  })

  it.each(["desktop", "mobile"] as const)("gives Connect, the connected wallet and the Sandbox chip that cap on %s", (size) => {
    const { base, cta, chip, pill } = walletButtonClasses(size)
    for (const classes of [base, cta, chip, pill]) expect(widths(classes)).toEqual(WALLET_TRIGGER_WIDTH[size].split(" "))
  })

  it("wraps the desktop control in the same cap, ending at the header's edge", () => {
    expect(read("wallet-control.tsx")).toMatch(
      /cn\("inline-flex h-8 shrink-0 items-center justify-end", WALLET_TRIGGER_WIDTH\.desktop\)/,
    )
  })

  // H16: a connected wallet is its avatar, short address and chevron, with no box or border, cyan on hover and while
  // open, ending where the Connect button ends.
  it.each(["desktop", "mobile"] as const)("draws a connected wallet without a box on %s", (size) => {
    const names = walletButtonClasses(size).pill.split(" ")
    expect(names.filter((name) => /^(border|bg-)/.test(name))).toEqual([])
    expect(names).toEqual(
      expect.arrayContaining(["hover:text-brand", "data-[state=open]:text-brand", "text-foreground", "justify-end"]),
    )
  })

  it("says Connect wallet in the header on every screen before a wallet is connected", () => {
    expect(WALLET_CTA_LABEL).toEqual({ desktop: "Connect wallet", mobile: "Connect wallet" })
    for (const file of ["wallet-control.tsx", "wallet-control-connected.tsx"]) {
      expect(read(file)).toMatch(/t\(WALLET_CTA_LABEL\[size\]\)/)
    }
  })
})

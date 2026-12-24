import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"
import { WALLET_CTA_BUTTON, WALLET_CTA_LABEL, WALLET_TRIGGER_WIDTH, walletButtonClasses } from "@/app/components/wallet-control-shared"

const read = (file: string) => readFileSync(resolve(__dirname, "..", file), "utf8")
/** Every width class in a class list. */
const widths = (classes: string) => classes.split(" ").filter((name) => /(^|:)(max-)?w-/.test(name))

describe("header wallet CTA", () => {
  // B1: the CTA is the shared Button's secondary (outline) variant, so its colour, border and radius are the button
  // tokens'. Josue, 23 Dec: "ours was better, just needed to get beefy": 36px tall with 14px words, phones and desktop.
  it.each(["desktop", "mobile"] as const)("draws Connect as the shared gray Button, a 36px round pill, on %s", (size) => {
    expect(WALLET_CTA_BUTTON).toEqual({ variant: "outline", size: "sm" })
    const names = walletButtonClasses(size).cta.split(" ")
    // Its shape is the Sandbox | Sepolia switch's full round pill (Josue, 23 Dec), over the variant's own radius.
    expect(names).toEqual(expect.arrayContaining(["h-9", "!rounded-full", "text-[14px]", "font-medium"]))
    expect(names.filter((name) => /(^|:)(bg-|border|rounded)|brand/.test(name))).toEqual([])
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

  it("gives Connect, the connected wallet and the Sandbox chip that cap on desktop", () => {
    const { base, cta, chip, pill } = walletButtonClasses("desktop")
    for (const classes of [base, cta, chip, pill]) expect(widths(classes)).toEqual(WALLET_TRIGGER_WIDTH.desktop.split(" "))
  })

  // On a phone a signed-in wallet and the Sandbox are the avatar alone, in a 36px round frame (header B).
  it("gives Connect the cap and the wallet a round avatar frame on mobile", () => {
    const { base, cta, chip, pill } = walletButtonClasses("mobile")
    for (const classes of [base, cta]) expect(widths(classes)).toEqual(WALLET_TRIGGER_WIDTH.mobile.split(" "))
    for (const classes of [chip, pill]) {
      expect(classes.split(" ")).toEqual(expect.arrayContaining(["size-9", "rounded-full", "border", "border-border"]))
    }
  })

  it("wraps the desktop control in the same cap, ending at the header's edge", () => {
    expect(read("wallet-control.tsx")).toMatch(
      /cn\("inline-flex h-9 shrink-0 items-center justify-end", WALLET_TRIGGER_WIDTH\.desktop\)/,
    )
  })

  // H16: a connected wallet is its avatar, short address and chevron, with no box or border, cyan on hover and while
  // open, ending where the Connect button ends.
  it("draws a connected wallet without a box on desktop", () => {
    const names = walletButtonClasses("desktop").pill.split(" ")
    expect(names.filter((name) => /^(border|bg-)/.test(name))).toEqual([])
    expect(names).toEqual(
      expect.arrayContaining(["hover:text-brand", "data-[state=open]:text-brand", "text-foreground", "justify-end"]),
    )
  })

  it("says Connect wallet in the header on every screen before a wallet is connected", () => {
    expect(WALLET_CTA_LABEL).toEqual({ desktop: "Connect wallet", mobile: "Connect wallet" })
    for (const file of ["wallet-control.tsx", "wallet-control-connected.tsx"]) {
      expect(read(file)).toMatch(/t\((?:connecting \? "Connecting…" : )?WALLET_CTA_LABEL\[size\]\)/)
    }
    // While the wallet's pop-up opens the button reads "Connecting…" at the same width (F6, 23 Dec).
    expect(read("wallet-control-connected.tsx")).toContain('connecting ? "Connecting…" : WALLET_CTA_LABEL[size]')
  })
})

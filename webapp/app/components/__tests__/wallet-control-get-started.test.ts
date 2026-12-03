import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"
import { WALLET_CTA_LABEL, WALLET_TRIGGER_WIDTH, walletButtonClasses } from "@/app/components/wallet-control-shared"

const read = (file: string) => readFileSync(resolve(__dirname, "..", file), "utf8")
/** Every width class in a class list. */
const widths = (classes: string) => classes.split(" ").filter((name) => /(^|:)w-/.test(name))

describe("header wallet CTA", () => {
  it.each(["desktop", "mobile"] as const)("uses the theme brand foreground on %s", (size) => {
    const { brand } = walletButtonClasses(size)
    expect(brand).toMatch(/\bbg-brand\b/)
    expect(brand).toMatch(/\btext-brand-foreground\b/)
  })

  // H16: one width for every state, so connecting never moves the header: 136px on desktop, 124px on phones below 640px.
  it("pins the wallet control's one shared width", () => {
    expect(WALLET_TRIGGER_WIDTH).toEqual({ desktop: "w-[136px]", mobile: "w-[124px] sm:w-[136px]" })
  })

  it.each(["desktop", "mobile"] as const)("gives Connect, the connected wallet and the Sandbox chip that width on %s", (size) => {
    const { base, brand, chip, pill } = walletButtonClasses(size)
    for (const classes of [base, brand, chip, pill]) expect(widths(classes)).toEqual(WALLET_TRIGGER_WIDTH[size].split(" "))
  })

  it("reserves the same width around the desktop control, which ends at the header's edge", () => {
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

  it("keeps the Connect button as tall as the header's icon buttons", () => {
    expect(walletButtonClasses("desktop").brand.split(" ")).toEqual(expect.arrayContaining(["h-8", "px-3", "rounded-md"]))
    expect(walletButtonClasses("mobile").brand.split(" ")).toEqual(expect.arrayContaining(["h-9", "rounded-full"]))
  })

  it("says Connect in the desktop header and Get Started on phones before a wallet is connected", () => {
    expect(WALLET_CTA_LABEL).toEqual({ desktop: "Connect", mobile: "Get Started" })
    for (const file of ["wallet-control.tsx", "wallet-control-connected.tsx"]) {
      expect(read(file)).toMatch(/t\(WALLET_CTA_LABEL\[size\]\)/)
    }
  })
})

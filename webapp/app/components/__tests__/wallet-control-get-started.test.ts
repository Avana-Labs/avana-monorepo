import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"
import { WALLET_CTA_LABEL, walletButtonClasses } from "@/app/components/wallet-control-shared"

const read = (file: string) => readFileSync(resolve(__dirname, "..", file), "utf8")

describe("header wallet CTA", () => {
  it.each(["desktop", "mobile"] as const)("uses the theme brand foreground on %s", (size) => {
    const { brand, chip } = walletButtonClasses(size)
    expect(brand).toMatch(/\bbg-brand\b/)
    expect(brand).toMatch(/\btext-brand-foreground\b/)
    // The Sandbox's chip keeps its fixed width.
    expect(chip).toMatch(/w-\[/)
  })

  it("reserves the wallet control's width on desktop so the 1440px+ header grid never reflows", () => {
    const wrapper = /"(inline-flex h-8 w-\[112px\][^"]*)"/.exec(read("wallet-control.tsx"))?.[1]
    expect(wrapper?.split(" ")).toEqual(expect.arrayContaining(["w-[112px]", "xl:w-[136px]", "shrink-0", "justify-end"]))
    const width = (classes: string) => /(?:^|\s)w-\[(\d+)px\]/.exec(classes)?.[1]
    expect(width(walletButtonClasses("desktop").chip)).toBe("112")
  })

  // H15: a connected wallet is its avatar and short address, with no box or border, cyan on hover and while open.
  it.each(["desktop", "mobile"] as const)("draws a connected wallet without a box on %s", (size) => {
    const names = walletButtonClasses(size).pill.split(" ")
    expect(names.filter((name) => /^(border|bg-)/.test(name))).toEqual([])
    expect(names).toEqual(expect.arrayContaining(["hover:text-brand", "data-[state=open]:text-brand", "text-foreground"]))
    expect(names.some((name) => /^max-w-/.test(name))).toBe(true)
  })

  // H15: the Connect button is a small one, as tall as the header's icon buttons and as wide as its label.
  it("keeps the desktop Connect button compact, at the end of the reserved width", () => {
    const { brand } = walletButtonClasses("desktop")
    expect(brand.split(" ")).toEqual(expect.arrayContaining(["h-8", "px-3", "rounded-md", "max-w-full"]))
    expect(brand).not.toMatch(/(?:^|\s)(?:xl:)?w-\[/)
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

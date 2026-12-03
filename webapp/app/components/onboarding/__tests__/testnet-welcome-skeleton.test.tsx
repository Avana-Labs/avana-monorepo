import { cleanup, render } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (key: string) => key, language: "en" }),
}))

import { TestnetWelcome, TestnetWelcomeSkeleton } from "../testnet-welcome"

afterEach(cleanup)

/** The card's boxes, top to bottom: the pill, the title, the line under it, the grant rows, the button, the terms. */
function boxes(card: Element) {
  const [pill, title, subtitle, list, button, terms] = Array.from(card.children)
  const rows = Array.from(list!.children)
  return {
    card: card.className,
    pill: pill!.className.replace(/\b(bg-brand|text-brand-foreground|skeleton-shimmer|w-36)\b/g, "").replace(/\s+/g, " ").trim(),
    // The pill's line is set by its first item, the 18px chain icon.
    pillLead: [pill!.firstElementChild!.getAttribute("width") ?? "", pill!.firstElementChild!.className],
    title: [title!.className, title!.textContent],
    subtitle: [subtitle!.className.replace(/\btext-muted-foreground\b/, "").trim(), subtitle!.textContent],
    list: list!.className,
    rows: rows.map((row) => [
      row.className,
      row.children[0]!.className.replace(/\binvisible\b/, "").trim(),
      row.children[1]!.className.replace(/\btext-foreground\b/, "").trim(),
      row.children[1]!.textContent,
    ]),
    button: [button!.className.includes("h-14"), button!.className.includes("inline-flex"), button!.textContent],
    terms: [terms!.className.replace(/\btext-muted-foreground\b/, "").trim(), terms!.textContent],
  }
}

// T1 (3 Dec 2026): the onboarding card's skeleton reserved one line for the welcome's sentence and one for the terms,
// which wrap to two on a phone and in the 460px card, and its grant rows and pill were drawn at guessed heights, so the
// card grew when it replaced the skeleton. The skeleton now draws the card's own lines, rows and button, with the words
// laid out but not shown.
describe("testnet welcome skeleton", () => {
  it("draws the card's lines, rows and button at the card's own boxes", () => {
    const card = boxes(
      render(<TestnetWelcome mode="ethereum-sepolia" onEnter={() => {}} />).getByTestId("testnet-welcome"),
    )
    cleanup()
    const skeleton = render(<TestnetWelcomeSkeleton />).getByTestId("testnet-welcome-skeleton")
    const shell = boxes(skeleton)

    expect(shell.card).toBe(card.card)
    expect(shell.pill).toBe(card.pill)
    expect(shell.title).toEqual(card.title)
    expect(shell.subtitle).toEqual(card.subtitle)
    expect(shell.list.replace(/\s+/g, " ")).toBe(card.list.replace(/\s+/g, " "))
    expect(shell.rows).toEqual(card.rows)
    expect(shell.button).toEqual([true, true, "Enter the testnet"])
    expect(card.button).toEqual([true, true, "Enter the testnet"])
    expect(shell.terms).toEqual(card.terms)
  })

  it("never shows the welcome's words, only their boxes", () => {
    const skeleton = render(<TestnetWelcomeSkeleton />).getByTestId("testnet-welcome-skeleton")
    expect(skeleton.querySelector("h1")).toBeNull()
    for (const text of Array.from(skeleton.querySelectorAll(".skeleton-shimmer"))) {
      expect(text.getAttribute("aria-hidden") ?? text.closest("[aria-hidden]")?.getAttribute("aria-hidden")).toBe("true")
    }
    for (const words of Array.from(skeleton.querySelectorAll("span.skeleton-shimmer"))) {
      if (words.textContent) expect(words.className).toMatch(/\btext-transparent\b/)
    }
    // The pill's lead keeps the chain icon's 18px box.
    expect(skeleton.firstElementChild!.firstElementChild!.className).toBe("size-[18px] shrink-0")
  })
})

// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { describe, expect, test } from "vitest"
import { VOICE_VOCABULARY, voicePrompt, voiceReply } from "../../convex/askAIVoice"
import { heardText, MAX_VOICE_BEFORE, precedingText, withoutPreceding, writtenNames } from "../../convex/lib/askAI/voiceWords"

describe("the server's transcript writes Avana's names as the app does", () => {
  test("tickers the speech model writes in capitals come back in the app's case", () => {
    expect(writtenNames("What is the deposit APY for USDE?")).toBe("What is the deposit APY for USDe?")
    expect(writtenNames("What does WSTETH earn?")).toBe("What does wstETH earn?")
    expect(writtenNames("What is the rate for TBTC?")).toBe("What is the rate for tBTC?")
    expect(writtenNames("Quel est le rendement si je dépose de l'USDC sur Aave V9 ?")).toBe("Quel est le rendement si je dépose de l'USDC sur Avana ?")
    expect(writtenNames("USDC on Aave v3 and Aave V4")).toBe("USDC on Aave v3 and Aave V4")
    expect(writtenNames("RETH, CBETH, CBBTC and STKGHO")).toBe("rETH, cbETH, cbBTC and stkGHO")
    expect(writtenNames("usdc usdt usds gho weth wbtc")).toBe("USDC USDT USDS GHO WETH WBTC")
    expect(writtenNames("AAVE, avana, UNISWAP, SEPOLIA")).toBe("Aave, Avana, Uniswap, Sepolia")
    expect(writtenNames("lps, Apy, apr and ltv")).toBe("LPs, APY, APR and LTV")
  })

  test("its mishearings of Umbrella and Spoke are fixed", () => {
    expect(writtenNames("Que rapporte le GHO dans Ambrello ?")).toBe("Que rapporte le GHO dans Umbrella ?")
    expect(writtenNames("Stake in Ambrella")).toBe("Stake in Umbrella")
    expect(writtenNames("Quel SPOC a le taux le plus bas ?")).toBe("Quel Spoke a le taux le plus bas ?")
    expect(writtenNames("Which Spock pays most? Compare the Spocks.")).toBe("Which Spoke pays most? Compare the Spokes.")
  })

  test("everyday words and words that hold a ticker stay as they are", () => {
    for (const same of [
      "Prendi i soldi dai tuoi depositi",
      "La uni est fermée",
      "Send me the link",
      "Ethereum and the method",
      "A ghost spoke to me",
      "He spoke about umbrellas",
      "Il ombrello è rosso",
      "Ave Maria",
      "ETH and stETH",
      "wstETH-USDC",
    ])
      expect(writtenNames(same)).toBe(same)
  })

  test("text in other scripts is left alone", () => {
    expect(writtenNames("GHOの借入金利は？")).toBe("GHOの借入金利は？")
    expect(writtenNames("Какой APY у usde?")).toBe("Какой APY у USDe?")
  })
})

describe("a phrase after a pause goes on the dictation's sentence", () => {
  test("the earlier text is one line, at most its last MAX_VOICE_BEFORE characters, starting on a whole word", () => {
    expect(precedingText(undefined)).toBe("")
    expect(precedingText("  What is\nthe rate?\u0000 ")).toBe("What is the rate?")
    const long = `${"borrow GHO ".repeat(40)}for USDC`
    const tail = precedingText(long)
    expect(tail.length).toBeLessThanOrEqual(MAX_VOICE_BEFORE)
    expect(long.endsWith(tail)).toBe(true)
    expect(tail.startsWith("borrow ") || tail.startsWith("GHO ")).toBe(true)
    const japanese = "借".repeat(MAX_VOICE_BEFORE + 50)
    expect(precedingText(japanese)).toHaveLength(MAX_VOICE_BEFORE)
  })

  test("the prompt ends with the earlier text, and has none when there is none", () => {
    expect(voicePrompt("")).toBe(VOICE_VOCABULARY)
    expect(voicePrompt("What is the borrow rate for USDC?")).toBe(`${VOICE_VOCABULARY}\n\nWhat is the borrow rate for USDC?`)
  })

  test("a reply that is the earlier text, or its end, is not speech", () => {
    const before = "What is the borrow rate for USDC?"
    expect(withoutPreceding("What is the borrow rate for USDC?", before)).toBe("")
    expect(withoutPreceding("what is the borrow rate for usdc", before)).toBe("")
    expect(withoutPreceding("the borrow rate for USDC?", before)).toBe("")
    expect(withoutPreceding("GHOの借入金利は？", "GHOの借入金利は？")).toBe("")
  })

  test("a reply that writes the earlier text again keeps only the new words", () => {
    const before = "What is the borrow rate for USDC?"
    expect(withoutPreceding("What is the borrow rate for USDC right now?", before)).toBe("right now?")
    expect(withoutPreceding("right now?", before)).toBe("right now?")
    // Short replies that happen to match a word or two are speech.
    expect(withoutPreceding("USDC?", before)).toBe("USDC?")
    expect(withoutPreceding("for USDC", before)).toBe("for USDC")
    expect(withoutPreceding("Yes.", "")).toBe("Yes.")
  })

  test("the reply as it goes back: no echo of the vocabulary or the earlier text, names in the app's case", () => {
    expect(voiceReply(`${VOICE_VOCABULARY}`, "")).toBe("")
    expect(voiceReply("Words that may come up: Avana, Earn", "What is")).toBe("")
    expect(voiceReply(" What is the borrow rate for USDC? ", "What is the borrow rate for USDC?")).toBe("")
    expect(voiceReply("right now?", "What is the borrow rate for USDC?")).toBe("right now?")
    expect(voiceReply("What does WSTETH earn?", "")).toBe("What does wstETH earn?")
    expect(heardText("Quel SPOC a le taux le plus bas ?")).toBe("Quel Spoke a le taux le plus bas ?")
  })
})

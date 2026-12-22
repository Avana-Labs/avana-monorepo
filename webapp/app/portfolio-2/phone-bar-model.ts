import { actionPagePath } from "@/app/lib/action-system/contracts"

/*
 * The Portfolio's phone bar (C23, Josue 7 and 21 Dec 2026): one bar pinned at the bottom with the open tab's main
 * action and Manage, as on every detail page. No row carries a button on a phone. An action the wallet cannot take yet
 * is left out; one position opens its action on it, several open the action page's own picker.
 */

export type PortfolioTabId = "wallet" | "lend" | "borrow" | "loop"

/** One action of the bar: its English name (its icon's too) and its page. */
export type PhoneBarAction = { key: string; label: string; href: string }

export type PhoneBarModel = { main: PhoneBarAction; more: PhoneBarAction[] }

export type PhoneBarInput = {
  /** The wallet's Borrow accounts: each one's market, and its first debt when it owes. */
  accounts: readonly { marketId: string; debt?: { marketId: string; debtId?: string } }[]
  /** The markets of the LPs the wallet could pledge. */
  pledgeable: readonly string[]
  /** The wallet's open loops. */
  loops: readonly { marketId: string; positionId: string }[]
  /** The markets the wallet can open a loop in. */
  loopable: readonly string[]
  /** The Lend markets the wallet has a deposit in. */
  deposits: readonly string[]
  /** The Lend markets a wallet token can be deposited in. */
  depositable: readonly string[]
}

const returnHref = (tab: PortfolioTabId) => `/portfolio?tab=${tab}`

/** The only entry of a list, or nothing when it holds none or several (the action page then asks which). */
function only<T>(list: readonly T[]): T | undefined {
  return list.length === 1 ? list[0] : undefined
}

function borrowBar(input: PhoneBarInput): PhoneBarModel {
  const back = returnHref("borrow")
  const account = only(input.accounts)
  const market: Record<string, string> = account ? { market: account.marketId } : {}
  const owing = input.accounts.flatMap((entry) => (entry.debt ? [entry.debt] : []))
  const debt = only(owing)
  // Pledge opens on the one LP or account it can mean; with a choice, on the page's own list.
  const pledgeTarget = input.accounts.length === 0 ? only(input.pledgeable) : input.pledgeable.length === 0 ? account?.marketId : undefined
  const more: PhoneBarAction[] = []
  if (owing.length > 0)
    more.push({
      key: "repay",
      label: "Repay",
      href: actionPagePath("borrow", "repay", {
        ...(debt ? { market: debt.marketId, ...(debt.debtId ? { debt: debt.debtId } : {}) } : {}),
        return: back,
      }),
    })
  if (input.accounts.length > 0 || input.pledgeable.length > 0)
    more.push({
      key: "pledge",
      label: "Pledge",
      href: actionPagePath("borrow", "supply", { ...(pledgeTarget ? { market: pledgeTarget } : {}), return: back }),
    })
  if (input.accounts.length > 0)
    more.push(
      { key: "remove", label: "Remove", href: actionPagePath("borrow", "remove", { ...market, return: back }) },
      { key: "collect", label: "Collect", href: actionPagePath("borrow", "claim", { ...market, return: back }) },
    )
  return {
    main: { key: "borrow", label: "Borrow", href: actionPagePath("borrow", "borrow", { ...market, return: back }) },
    more,
  }
}

function loopBar(input: PhoneBarInput): PhoneBarModel {
  const back = returnHref("loop")
  const loop = only(input.loops)
  const position: Record<string, string> = loop ? { market: loop.marketId, position: loop.positionId } : {}
  // No loop yet and one market to open: Loop opens that market.
  const fresh = input.loops.length === 0 ? only(input.loopable) : undefined
  const more: PhoneBarAction[] =
    input.loops.length === 0
      ? []
      : [
          { key: "deleverage", label: "Deleverage", href: actionPagePath("loop", "deleverage", { ...position, return: back }) },
          { key: "close", label: "Close", href: actionPagePath("loop", "close", { ...position, return: back }) },
        ]
  return {
    main: {
      key: "loop",
      label: "Loop",
      href: actionPagePath("loop", "loop", { ...(fresh ? { market: fresh } : position), return: back }),
    },
    more,
  }
}

function earnBar(input: PhoneBarInput): PhoneBarModel {
  const back = returnHref("lend")
  const token = only(input.depositable)
  const deposit = only(input.deposits)
  return {
    main: {
      key: "deposit",
      label: "Deposit",
      href: actionPagePath("lend", "deposit", { ...(token ? { market: token } : {}), return: back }),
    },
    more:
      input.deposits.length === 0
        ? []
        : [
            {
              key: "withdraw",
              label: "Withdraw",
              href: actionPagePath("lend", "withdraw", { ...(deposit ? { market: deposit } : {}), return: back }),
            },
          ],
  }
}

function walletBar(input: PhoneBarInput): PhoneBarModel {
  const token = only(input.depositable)
  return {
    main: { key: "swap", label: "Swap", href: "/swap" },
    more:
      input.depositable.length === 0
        ? []
        : [
            {
              key: "deposit",
              label: "Deposit",
              href: actionPagePath("lend", "deposit", { ...(token ? { market: token } : {}), return: returnHref("wallet") }),
            },
          ],
  }
}

/** The open tab's bar: its main action, then what the wallet's positions let it manage. */
export function portfolioPhoneBar(tab: PortfolioTabId, input: PhoneBarInput): PhoneBarModel {
  if (tab === "borrow") return borrowBar(input)
  if (tab === "loop") return loopBar(input)
  if (tab === "lend") return earnBar(input)
  return walletBar(input)
}

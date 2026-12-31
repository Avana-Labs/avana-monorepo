import { actionPagePath } from "@/app/lib/action-system/contracts"
import { SWAP_HREF } from "@/app/lib/action-system/swap-address"

export type PortfolioTabId = "wallet" | "lend" | "borrow" | "loop"

export type PhoneBarAction = { key: string; label: string; href: string }

export type PhoneBarModel = { main: PhoneBarAction; more: PhoneBarAction[] }

export type PhoneBarInput = {
  accounts: readonly { marketId: string; debt?: { marketId: string; debtId?: string } }[]
  pledgeable: readonly string[]
  loops: readonly { marketId: string; positionId: string }[]
  loopable: readonly string[]
  deposits: readonly string[]
  depositable: readonly string[]
}

const returnHref = (tab: PortfolioTabId) => `/portfolio?tab=${tab}`

function only<T>(list: readonly T[]): T | undefined {
  return list.length === 1 ? list[0] : undefined
}

function borrowBar(input: PhoneBarInput): PhoneBarModel {
  const back = returnHref("borrow")
  const account = only(input.accounts)
  const market: Record<string, string> = account ? { market: account.marketId } : {}
  const owing = input.accounts.flatMap((entry) => (entry.debt ? [entry.debt] : []))
  const debt = only(owing)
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
      // With an account open it adds more LP to it, as the row's menu says; with none it is the first pledge.
      label: input.accounts.length > 0 ? "Pledge more" : "Pledge",
      href: actionPagePath("borrow", "supply", { ...(pledgeTarget ? { market: pledgeTarget } : {}), return: back }),
    })
  if (input.accounts.length > 0)
    more.push(
      { key: "remove", label: "Remove", href: actionPagePath("borrow", "remove", { ...market, return: back }) },
      { key: "collect", label: "Collect fees", href: actionPagePath("borrow", "claim", { ...market, return: back }) },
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
      label: "Leverage",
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
    main: { key: "swap", label: "Swap", href: SWAP_HREF },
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

export function portfolioPhoneBar(tab: PortfolioTabId, input: PhoneBarInput): PhoneBarModel {
  if (tab === "borrow") return borrowBar(input)
  if (tab === "loop") return loopBar(input)
  if (tab === "lend") return earnBar(input)
  return walletBar(input)
}

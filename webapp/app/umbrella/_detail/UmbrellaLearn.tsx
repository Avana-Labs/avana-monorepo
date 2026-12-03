"use client"

import { LearnSection, type LearnCard } from "@/app/components/learn-section"
import { AlertTriangle, Coins, Hourglass, Umbrella } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"

/**
 * "Learn Umbrella": four explainer cards in the Learn section Umbrella shares with Portfolio's "Learn Avana"
 * (`app/components/learn-section`), the last section of the page's main column as Learn Avana is on Portfolio. The copy
 * follows the contracts (contracts/design/umbrella.md, the stake token's cooldown and the rewards controller's emission
 * curve). The cooldown, the unstake window and the staking target are set per reserve and shown on the page, so no card
 * names a figure.
 */
export function UmbrellaLearn() {
  const { t } = useTranslation()
  const cards: readonly LearnCard[] = [
    {
      title: t("Covering bad debt"),
      body: t(
        "Your stake backs one Aave Hub asset against bad debt from Avana's borrowing Spokes. When a liquidation leaves a deficit, the Avana Deficits Offset pays first, then what the borrower has left. Stake covers the eligible rest in that same liquidation.",
      ),
      icon: Umbrella,
    },
    {
      title: t("Cooldown and unstake"),
      body: t(
        "Start a cooldown before you unstake: your stake keeps earning and can still be slashed while it runs. When it ends, unstake during the unstake window, or start a new cooldown if the window closes. Each reserve sets both periods, shown on this page.",
      ),
      icon: Hourglass,
    },
    {
      title: t("Earning rewards"),
      body: t(
        "Staked supply keeps earning Aave's supply interest, and reward emissions come on top. Emissions rise as total stake nears the reserve's staking target and ease off above it, so the Reward APR changes with stake. Claim your rewards at any time.",
      ),
      icon: Coins,
    },
    {
      title: t("Slashing risk"),
      body: t(
        "When the offset and the borrower's leftover don't cover a deficit, the reserve's stake is slashed for the rest. Every staker in that reserve loses the same percentage, including stake in cooldown, and other reserves are not touched. Any deficit the stake cannot cover stays recorded on Aave's Hub.",
      ),
      icon: AlertTriangle,
    },
  ]
  return <LearnSection title={t("Learn Umbrella")} cards={cards} />
}

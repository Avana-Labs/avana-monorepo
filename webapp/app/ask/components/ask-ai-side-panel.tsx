"use client"

import { Component, useContext, useEffect, useId, useState, type ReactNode } from "react"
import { cn } from "@/lib/utils"
import { ChevronRight, MoreHorizontal, X } from "lucide-react"
import { formatChartValue } from "@/app/components/charts/format"
import { HealthFactorPositionBar } from "@/app/components/action-page/action-health-factor-bar"
import { AskAiCheckinRows } from "@/app/components/site-chrome/settings-sections"
import { ActionTokenIcon } from "@/app/components/action-page/action-token-icon"
import { healthFactorBarTone } from "@/app/lib/action-system/health-factor-ui"
import { useSessionActivityRows } from "@/app/lib/activity/use-session-activity-rows"
import { useAvanaIdentity } from "@/app/lib/avana-session/avana-sessions-provider"
import { AvanaIdentityContext } from "@/app/lib/avana-session/avana-sessions-context"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useSiweAuth } from "@/app/lib/siwe/use-siwe-auth"
import { setAppSettings, useAppSettings } from "@/app/lib/settings/app-settings"
import { loopsOutsideBorrow } from "@/app/portfolio-2/loop-groups"
import { usePortfolioFigures } from "@/app/portfolio-2/use-portfolio-figures"
import { Dialog } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { SheetContent } from "@/components/ui/sheet"
import { Switch } from "@/components/ui/switch"
import { AskAIProposalPreview, type AskAIProposal } from "./ask-ai-action-proposal"
import { useAskAIContextUsage } from "./ask-ai-environment-store"

/** Puts a question in the Ask AI composer (the thread listens), without sending it. */
export const ASK_AI_COMPOSE_EVENT = "ask-ai:compose"
export function composeAskAI(prompt: string) {
  window.dispatchEvent(new CustomEvent<string>(ASK_AI_COMPOSE_EVENT, { detail: prompt }))
}

/** Opens the header's settings menu (the thread list's Check-ins row points here). */
export const ASK_AI_OPEN_SETTINGS_EVENT = "ask-ai:open-settings"

const SWITCH_CLASS = "data-[state=checked]:bg-brand data-[state=unchecked]:bg-muted-foreground/30"
const ROW_CLASS =
  "flex min-h-11 lg:min-h-8 w-full items-center gap-2.5 rounded-md px-2 text-left text-[13px] text-foreground transition hover:bg-muted/70"

const usd = (value: number) => formatChartValue("usd", value)
/** Key figures in a narrow column: $617.7K, not a clipped $617,670.40. */
const compactUsd = (value: number) =>
  Math.abs(value) >= 10_000
    ? new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: "USD",
        notation: "compact",
        maximumFractionDigits: 1,
      }).format(value)
    : usd(value)
const hfText = (hf: number | null) => (hf != null && Number.isFinite(hf) ? hf.toFixed(2) : "∞")

/** A suggestion's token icon, or a blank of the same size so the rows line up. */
function PromptIcon({ prompt }: { prompt: string }) {
  const symbol = promptSymbol(prompt)
  return symbol ? <ActionTokenIcon symbol={symbol} size="sm" /> : <span aria-hidden className="size-7 shrink-0" />
}

function Section({ title, children }: { title?: string; children: ReactNode }) {
  return (
    // S41: plain sections like the Claude app's right panel: a small grey title, rows, a thin divider between sections.
    <section className="border-t border-border/40 px-2 py-3 first:border-t-0 first:pt-1">
      {title ? <h3 className="mb-1 px-2 text-[12px] font-normal text-muted-foreground">{title}</h3> : null}
      <div className="flex flex-col">{children}</div>
    </section>
  )
}

type PositionRow = { key: string; symbol: string; usd: number; side: "borrow" | "supply" }

/** The wallet's figures, positions, suggested prompts and recent activity, from the portfolio's own hooks. */
/** Below half a cent a row reads "$0.00": interest dust left after a full repay is not a position (B1z14). */
const DUST_USD = 0.005

export function usePositionSummary() {
  const { walletId } = useAvanaIdentity()
  const { figures, lend, borrow, loops } = usePortfolioFigures(walletId)
  const debts: PositionRow[] = borrow.groups.flatMap((group) =>
    group.accounts.flatMap((block) =>
      block.debts
        .filter((debt) => debt.borrowedUsd >= DUST_USD)
        .map((debt, i) => ({
          key: `b:${block.accountId}:${i}`,
          symbol: debt.debtAssetSymbol,
          usd: debt.borrowedUsd,
          side: "borrow" as const,
        })),
    ),
  )
  // Loops' debt the Borrow accounts do not hold (the Sandbox's loops), as Borrowed counts it.
  const withDebt = new Set(
    borrow.groups.flatMap((group) =>
      group.accounts.filter((block) => block.borrowedUsd > 0).map((block) => block.accountId),
    ),
  )
  for (const [i, debt] of loopsOutsideBorrow(loops.rows, withDebt).debts.entries())
    if (debt.usd >= DUST_USD) debts.push({ key: `l:${i}`, symbol: debt.symbol, usd: debt.usd, side: "borrow" })
  const supplies: PositionRow[] = (lend.data?.investments ?? [])
    .filter((item) => item.suppliedUsd >= DUST_USD)
    .map((item) => ({ key: `s:${item.id}`, symbol: item.symbol, usd: item.suppliedUsd, side: "supply" as const }))
  // Debts first (what the health factor hangs on), then the largest supplies.
  const byUsd = (rows: PositionRow[]) => [...rows].sort((a, b) => b.usd - a.usd)
  // Every position (Josue): debts first, then supplies, each by size.
  const positions = [...byUsd(debts), ...byUsd(supplies)]
  return { walletId, figures, positions, debts, supplies }
}

export function positionQuestion(row: PositionRow) {
  return row.side === "borrow" ? `How safe is my ${row.symbol} borrow?` : `How is my ${row.symbol} supply doing?`
}

export function suggestedPrompts({
  debts,
  supplies,
  healthFactor,
}: {
  debts: PositionRow[]
  supplies: PositionRow[]
  healthFactor: number | null
}): string[] {
  const prompts: string[] = []
  const topDebt = [...debts].sort((a, b) => b.usd - a.usd)[0]
  const topSupply = [...supplies].sort((a, b) => b.usd - a.usd)[0]
  // A question, not a fixed "Repay 100 WBTC": a set amount can be far above the debt or the wallet.
  if (topDebt) prompts.push(`How do I repay my ${topDebt.symbol} debt?`)
  if (topDebt && healthFactor != null && Number.isFinite(healthFactor)) prompts.push("Raise my health factor")
  if (topSupply) prompts.push(`What am I earning on ${topSupply.symbol}?`)
  if (!topDebt && !topSupply) prompts.push("Supply 100 GHO", "Where can I earn the most?")
  // A question, not a fixed "Stake 100 GHO": it stays true after a stake (#35).
  prompts.push("How does Umbrella staking work?")
  return [...new Set(prompts)].slice(0, 4)
}

/** Whether a wallet session is mounted: a guest's Ask AI has none (product-runtime-providers.tsx). */
export function useHasAvanaSession() {
  return useContext(AvanaIdentityContext) !== null
}

/** "Your position": the panel on lg+, the sheet on phones. Tapping a row or a suggestion fills the composer. */
/** The token a suggestion acts on ("How do I repay my USDC debt?" → USDC), for its icon. */
function promptSymbol(prompt: string) {
  return (
    prompt.match(/\b([A-Z][A-Za-z0-9]{1,6})\b(?=\s*(?:in|\?|$))/)?.[1] ?? prompt.match(/\b([A-Z]{2,6})\b/)?.[1] ?? null
  )
}

/** What Ask AI reads and acts through: shown so a user knows where its answers and actions come from. */
const CONNECTORS = [
  { name: "Aave v4", symbol: "AAVE", note: "Markets and positions" },
  { name: "Uniswap v4", symbol: "UNI", note: "Pools and LP" },
  { name: "CoW Swap", symbol: "COW", note: "Swaps" },
  { name: "Balancer", symbol: "BAL", note: "LP collateral" },
] as const

/**
 * The right panel's first section (B1z15, Josue 15 Dec 2026): the connectors Ask AI uses, the voice input switch and
 * the chat's context use, which moved here from the input box. The chat-settings menu no longer repeats the header's
 * network switch or offers a model choice.
 */
/** "12.3K" tokens: the Context row reads real use, which rounds to "0%" for most chats. */
function compactTokens(n: number) {
  return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n)
}

function EnvironmentSection() {
  const { t } = useTranslation()
  const settings = useAppSettings()
  const voiceId = useId()
  const memoryId = useId()
  const usage = useAskAIContextUsage()
  const used = usage ? usage.input + usage.output : 0
  const pctUsed = usage && usage.total > 0 ? Math.min(100, Math.round((used / usage.total) * 100)) : 0
  return (
    <>
      <Section title={t("Environment")}>
        {CONNECTORS.map((connector) => (
          <div
            key={connector.name}
            className="flex min-h-10 items-center gap-3 px-2 text-[13px]"
            data-testid="ask-ai-connector"
          >
            <ActionTokenIcon symbol={connector.symbol} size="sm" />
            <span className="min-w-0 flex-1 truncate text-foreground">{connector.name}</span>
            <span className="shrink-0 truncate text-[12px] text-muted-foreground">{t(connector.note)}</span>
          </div>
        ))}
      </Section>
      <Section title={t("Settings")}>
        <div className="flex min-h-10 items-center gap-3 px-2 text-[13px]">
          <label htmlFor={voiceId} className="min-w-0 flex-1 truncate text-foreground">
            {t("Voice input")}
          </label>
          <Switch
            id={voiceId}
            checked={settings.askAiVoice}
            onCheckedChange={(askAiVoice) => setAppSettings({ askAiVoice })}
            className={SWITCH_CLASS}
            data-testid="ask-ai-voice-switch"
          />
        </div>
        <div className="flex min-h-10 items-center gap-3 px-2 text-[13px]">
          <label htmlFor={memoryId} className="min-w-0 flex-1 truncate text-foreground">
            {t("Memory")}
          </label>
          <Switch
            id={memoryId}
            checked={settings.askAiMemory}
            onCheckedChange={(askAiMemory) => setAppSettings({ askAiMemory })}
            className={SWITCH_CLASS}
            data-testid="ask-ai-memory-switch"
          />
        </div>
        <div className="px-2 pb-1 pt-1" data-testid="ask-ai-context">
          <div className="flex items-baseline justify-between text-[13px]">
            <span className="text-foreground">{t("Context")}</span>
            <span className="tabular-nums text-[12px] text-muted-foreground">{usage ? `${compactTokens(used)} / ${compactTokens(usage.total)}` : "0"}</span>
          </div>
          <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-foreground/[0.06]">
            <span
              className="block h-full rounded-full bg-foreground/50 transition-[width] duration-700"
              style={{ width: `${used > 0 ? Math.max(1, pctUsed) : 0}%` }}
            />
          </div>
        </div>
      </Section>
    </>
  )
}

export function AskAIPositionContent({ onAsk }: { onAsk?: (prompt: string) => void }) {
  const { t } = useTranslation()
  if (!useHasAvanaSession()) {
    const ask = (prompt: string) => {
      composeAskAI(prompt)
      onAsk?.(prompt)
    }
    return (
      <div className="flex flex-col pb-3" data-testid="ask-ai-position">
        <EnvironmentSection />
        <Section title={t("Your position")}>
          <p className="px-2 text-[13px] text-muted-foreground">{t("Connect a wallet to see your position here.")}</p>
        </Section>
        <Section title={t("Suggested")}>
          {suggestedPrompts({ debts: [], supplies: [], healthFactor: null }).map((prompt) => (
            <button
              key={prompt}
              type="button"
              className={ROW_CLASS}
              onClick={() => ask(prompt)}
              data-testid="ask-ai-suggested"
            >
              <PromptIcon prompt={prompt} />
              <span className="min-w-0 flex-1 truncate">{t(prompt)}</span>
              <ChevronRight aria-hidden className="size-4 text-muted-foreground" />
            </button>
          ))}
        </Section>
      </div>
    )
  }
  return <SessionPositionContent onAsk={onAsk} />
}

function SessionPositionContent({ onAsk }: { onAsk?: (prompt: string) => void }) {
  const { t } = useTranslation()
  const { walletId, figures, positions, debts, supplies } = usePositionSummary()
  const ask = (prompt: string) => {
    composeAskAI(prompt)
    onAsk?.(prompt)
  }
  const hf = figures.lowestHealthFactor
  const hasDebt = figures.borrowedUsd >= DUST_USD
  const tone = healthFactorBarTone(hasDebt ? hf : null)
  return (
    <div className="flex flex-col pb-3" data-testid="ask-ai-position">
      {/* S41 (Josue): the figures first, untitled; then Environment, Settings, every position, Suggested. */}
      <Section>
        {walletId ? (
          <div className="px-2">
            {hasDebt ? (
              <div className="pb-3">
                <div className="flex items-baseline justify-between">
                  <span className="text-[13px] text-muted-foreground">{t("Health factor")}</span>
                  <span
                    className={cn("text-[22px] font-medium tabular-nums", tone.text)}
                    data-testid="ask-ai-position-hf"
                  >
                    {hfText(hf)}
                  </span>
                </div>
                <HealthFactorPositionBar value={hf} className="mt-2" heightClassName="h-1.5" />
              </div>
            ) : null}
            <dl className="grid grid-cols-3 gap-2 text-[13px]">
              {[
                [t("Net value"), figures.netValueUsd],
                [t("Supplied"), figures.suppliedUsd],
                [t("Borrowed"), figures.borrowedUsd],
              ].map(([label, value]) => (
                <div key={label as string} className="min-w-0">
                  <dt className="truncate text-muted-foreground">{label}</dt>
                  <dd className="truncate text-[16px] font-medium tabular-nums text-foreground">
                    {compactUsd(value as number)}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        ) : (
          <p className="px-2 text-[13px] text-muted-foreground">{t("Connect a wallet to see your position here.")}</p>
        )}
      </Section>
      <EnvironmentSection />
      {positions.length > 0 ? (
        <Section title={t("Your positions")}>
          {positions.map((row) => (
            <div key={row.key} className="flex min-h-10 items-center gap-2.5 px-2 text-[13px]" data-testid="ask-ai-position-row">
              <ActionTokenIcon symbol={row.symbol} size="sm" />
              <span className="min-w-0 flex-1 truncate text-foreground">
                {row.symbol} <span className="text-muted-foreground">· {row.side === "borrow" ? t("Borrowed") : t("Supplied")}</span>
              </span>
              <span className="shrink-0 whitespace-nowrap tabular-nums text-muted-foreground">{usd(row.usd)}</span>
            </div>
          ))}
        </Section>
      ) : null}
      <Section title={t("Suggested")}>
        {suggestedPrompts({ debts, supplies, healthFactor: hf }).map((prompt) => (
          <button
            key={prompt}
            type="button"
            className={ROW_CLASS}
            onClick={() => ask(prompt)}
            data-testid="ask-ai-suggested"
          >
            <PromptIcon prompt={prompt} />
            <span className="min-w-0 flex-1 truncate">{t(prompt)}</span>
            <ChevronRight aria-hidden className="size-4 text-muted-foreground" />
          </button>
        ))}
      </Section>
      <RecentActionsBoundary>
        <RecentActions />
      </RecentActionsBoundary>
    </div>
  )
}

/** A failed Activity read (an older backend) hides Recent actions instead of taking down Ask AI. */
class RecentActionsBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? null : this.props.children
  }
}

function RecentActions() {
  const { t } = useTranslation()
  const activity = useSessionActivityRows().rows.slice(0, 3)
  if (activity.length === 0) return null
  return (
    <Section title={t("Recent actions")}>
      {activity.map((row) => (
        <div
          key={row.id}
          className="flex min-h-11 items-center gap-3 px-2 text-[13px]"
          data-testid="ask-ai-recent-action"
        >
          <span className="min-w-0 flex-1">
            <span className="block truncate text-foreground">{row.primaryLabel}</span>
            <span className="block truncate text-[12px] text-muted-foreground">{row.secondaryLabel}</span>
          </span>
          <span className="shrink-0 tabular-nums text-muted-foreground">
            {row.amountUsd != null ? usd(row.amountUsd) : (row.tokenAmountLabel ?? "")}
          </span>
        </div>
      ))}
    </Section>
  )
}

/** Phones: a compact HF · Net value chip under the header; it opens the same content in the shared sheet. */
export function AskAIPositionChip({ className }: { className?: string }) {
  return useHasAvanaSession() ? <SessionPositionChip className={className} /> : null
}

function SessionPositionChip({ className }: { className?: string }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const { walletId, figures } = usePositionSummary()
  if (!walletId) return null
  const hasDebt = figures.borrowedUsd >= DUST_USD
  const tone = healthFactorBarTone(hasDebt ? figures.lowestHealthFactor : null)
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn(
          "inline-flex h-8 items-center gap-2 rounded-full bg-muted/60 px-3 text-[13px] text-foreground transition hover:bg-muted",
          className,
        )}
        data-testid="ask-ai-position-chip"
      >
        {hasDebt ? (
          <>
            <span className="text-muted-foreground">{t("HF")}</span>
            <span className={cn("font-medium tabular-nums", tone.text)}>{hfText(figures.lowestHealthFactor)}</span>
            <span aria-hidden className="text-muted-foreground">
              ·
            </span>
          </>
        ) : null}
        <span className="tabular-nums">{compactUsd(figures.netValueUsd)}</span>
        <ChevronRight aria-hidden className="size-3.5 text-muted-foreground" />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <SheetContent title={t("Your position")}>
          <AskAIPositionContent onAsk={() => setOpen(false)} />
        </SheetContent>
      </Dialog>
    </>
  )
}

/**
 * The Ask AI header's gear: the wallet's check-ins. The network is the header's own switch and voice input lives in the
 * right panel's Environment, so neither is repeated here; the model choice was dropped (B1z15).
 */
export function AskAISettingsMenu({ hiddenTrigger = false }: { hiddenTrigger?: boolean } = {}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const { isSignedIn } = useSiweAuth()
  useEffect(() => {
    const onOpen = () => setOpen(true)
    window.addEventListener(ASK_AI_OPEN_SETTINGS_EVENT, onOpen)
    return () => window.removeEventListener(ASK_AI_OPEN_SETTINGS_EVENT, onOpen)
  }, [])
  if (!isSignedIn) return null
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={t("Check-ins")}
          title={t("Check-ins")}
          className={cn(
            "inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
            hiddenTrigger && "pointer-events-none size-0 overflow-hidden opacity-0",
          )}
          tabIndex={hiddenTrigger ? -1 : undefined}
          data-testid="ask-ai-settings"
        >
          <MoreHorizontal className="size-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-[min(320px,calc(100vw-24px))] p-3" id="ask-ai-panel-settings">
        <div id="ask-ai-panel-checkins" className="-mx-3 [&_label]:text-[13px]">
          <AskAiCheckinRows />
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Ask AI's right column (lg+): "Your position". A proposed action slides over it, prefilled. */
export function AskAISidePanel({
  proposal,
  onCloseProposal,
  className = "",
}: {
  proposal: AskAIProposal | null
  onCloseProposal: () => void
  className?: string
}) {
  const { t } = useTranslation()
  return (
    <aside
      aria-label={t("Your position")}
      className={cn("relative flex w-[320px] shrink-0 flex-col overflow-hidden border-l border-border/40", className)}
      data-testid="ask-ai-side-panel"
    >
      <div className="min-h-0 overflow-y-auto pt-3">
        <AskAIPositionContent />
      </div>
      <div
        className={`absolute inset-0 z-10 flex flex-col bg-background transition-transform duration-200 ease-out ${
          proposal ? "translate-x-0" : "pointer-events-none translate-x-full"
        }`}
        aria-hidden={!proposal}
      >
        {proposal ? (
          <>
            <div className="flex h-12 shrink-0 items-center justify-end px-2">
              <button
                type="button"
                aria-label={t("Close")}
                onClick={onCloseProposal}
                className="inline-flex size-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                data-testid="ask-ai-proposal-panel-close"
              >
                <X className="size-4" />
              </button>
            </div>
            <div
              className="min-h-0 flex-1 overflow-y-auto px-3 pb-4 [&_[data-testid=action-page-close-row]]:hidden [&_[data-testid=action-page-shell]]:!min-h-0 [&_[data-testid=action-page-shell]]:!px-0 [&_[data-testid=action-page-shell]]:!pt-0 [&_[data-testid=action-page-shell]]:bg-transparent"
              data-ask-ai-proposal-dialog=""
              data-testid="ask-ai-proposal-panel"
            >
              <AskAIProposalPreview proposal={proposal} />
            </div>
          </>
        ) : null}
      </div>
    </aside>
  )
}

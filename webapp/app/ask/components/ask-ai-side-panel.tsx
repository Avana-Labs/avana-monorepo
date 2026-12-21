"use client"

import { useContext, useEffect, useId, useState, type HTMLAttributes, type ReactNode } from "react"
import { cn } from "@/lib/utils"
import {
  BookOpen,
  Brain,
  ChartLine,
  ChevronRight,
  FlaskConical,
  Gauge,
  HandCoins,
  HeartPulse,
  Landmark,
  Mic,
  MoreHorizontal,
  PiggyBank,
  Plug,
  Repeat,
  Sparkles,
  TrendingUp,
  Umbrella,
  Wallet,
  X,
  type LucideIcon,
} from "lucide-react"
import { formatChartValue } from "@/app/components/charts/format"
import { HealthFactorPositionBar } from "@/app/components/action-page/action-health-factor-bar"
import { AskAiCheckinRows } from "@/app/components/site-chrome/settings-sections"
import { healthFactorBarTone } from "@/app/lib/action-system/health-factor-ui"
import { useAvanaIdentity } from "@/app/lib/avana-session/avana-sessions-provider"
import { AvanaIdentityContext } from "@/app/lib/avana-session/avana-sessions-context"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useIsSandbox } from "@/app/lib/network-mode/client"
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
import { ASK_AI_AMOUNT_MASK } from "./ask-ai-financial-result-card"
import { useOptionalDisplayPreferences } from "@/app/components/display-preferences"

/** Puts a question in the Ask AI composer (the thread listens), without sending it. */
export const ASK_AI_COMPOSE_EVENT = "ask-ai:compose"
export function composeAskAI(prompt: string) {
  window.dispatchEvent(new CustomEvent<string>(ASK_AI_COMPOSE_EVENT, { detail: prompt }))
}

/** Opens the header's settings menu (the thread list's Check-ins row points here). */
export const ASK_AI_OPEN_SETTINGS_EVENT = "ask-ai:open-settings"

const SWITCH_CLASS = "data-[state=checked]:bg-brand data-[state=unchecked]:bg-muted-foreground/30"
// Claude-style panel rows (S42): a 16px muted icon, a 14px label, the value right-aligned and muted, 36px tall.
const ROW_BASE = "flex w-full min-w-0 items-center gap-2.5 rounded-lg px-2 text-left text-[14px] leading-5 text-foreground"
const ROW_CLASS = `${ROW_BASE} min-h-11 lg:min-h-9 transition-colors hover:bg-muted/70 focus-visible:bg-muted/70 focus-visible:outline-none`
const STATIC_ROW_CLASS = `${ROW_BASE} min-h-9`
const ROW_ICON_CLASS = "size-4 shrink-0 text-muted-foreground"
const ROW_VALUE_CLASS = "ml-auto shrink-0 truncate text-[13px] tabular-nums text-muted-foreground"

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

/** The panel's wallet figures under Settings → Hide balances: dots, as on Portfolio. Health factors stay. */
function useWalletAmount() {
  const hidden = useOptionalDisplayPreferences()?.showDollarAmounts === false
  return (value: number) => (hidden ? ASK_AI_AMOUNT_MASK : compactUsd(value))
}

/** A suggestion's icon, by what it asks: every row starts with the same 16px muted icon, so the rows line up. */
function PromptIcon({ prompt }: { prompt: string }) {
  const Icon = /\brepay\b/i.test(prompt)
    ? HandCoins
    : /\bhealth\b/i.test(prompt)
      ? HeartPulse
      : /\bumbrella\b/i.test(prompt)
        ? Umbrella
        : /\b(earn|earning|supply)\b/i.test(prompt)
          ? TrendingUp
          : Sparkles
  return <Icon aria-hidden className={ROW_ICON_CLASS} />
}

function Section({ title, children }: { title?: string; children: ReactNode }) {
  return (
    // S42: sections like the Claude app's right panel: a readable title, 36px rows, a thin divider between sections.
    <section className="border-t border-border/50 px-3 py-3 first:border-t-0 first:pt-0">
      {title ? (
        <h3 className="flex h-8 items-center px-2 text-[13px] font-medium leading-5 text-foreground">{title}</h3>
      ) : null}
      <div className="flex flex-col">{children}</div>
    </section>
  )
}

/** One panel row: icon, label, and the value on the right. */
function PanelRow({
  icon: Icon,
  label,
  value,
  className,
  ...props
}: {
  icon: LucideIcon
  label: ReactNode
  value?: ReactNode
  className?: string
} & Omit<HTMLAttributes<HTMLDivElement>, "children">) {
  return (
    <div className={cn(STATIC_ROW_CLASS, className)} {...props}>
      <Icon aria-hidden className={ROW_ICON_CLASS} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {value != null ? <span className={ROW_VALUE_CLASS}>{value}</span> : null}
    </div>
  )
}

type PositionGroup = { key: string; label: string; count: number; usd: number }
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)

type PositionRow = { key: string; symbol: string; usd: number; side: "borrow" | "supply" }

/** The wallet's figures, positions, suggested prompts and recent activity, from the portfolio's own hooks. */
/** Below half a cent a row reads "$0.00": interest dust left after a full repay is not a position (B1z14). */
const DUST_USD = 0.005

export function usePositionSummary() {
  const { walletId } = useAvanaIdentity()
  const { figures, lend, borrow, loops, wallet, umbrella } = usePortfolioFigures(walletId)
  const sandbox = useIsSandbox()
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
  for (const [i, debt] of loopsOutsideBorrow(loops.rows, withDebt, !sandbox).debts.entries())
    if (debt.usd >= DUST_USD) debts.push({ key: `l:${i}`, symbol: debt.symbol, usd: debt.usd, side: "borrow" })
  const supplies: PositionRow[] = (lend.data?.investments ?? [])
    .filter((item) => item.suppliedUsd >= DUST_USD)
    .map((item) => ({ key: `s:${item.id}`, symbol: item.symbol, usd: item.suppliedUsd, side: "supply" as const }))
  // Debts first (what the health factor hangs on), then the largest supplies.
  const byUsd = (rows: PositionRow[]) => [...rows].sort((a, b) => b.usd - a.usd)
  // Every position (Josue): debts first, then supplies, each by size.
  const positions = [...byUsd(debts), ...byUsd(supplies)]
  // Josue (16 Dec): four plain rows, not every position. Borrow is the Borrow accounts' debt; Loop is each loop's equity.
  const borrowDebts = debts.filter((row) => row.key.startsWith("b:"))
  const loopRows = loops.rows.filter((row) => row.position.collateralValueUsd >= DUST_USD)
  const groups: PositionGroup[] = [
    { key: "wallet", label: "Wallet", count: wallet.holdings.length, usd: sum(wallet.holdings.map((h) => h.valueUsd)) },
    { key: "lend", label: "Lend", count: supplies.length, usd: sum(supplies.map((row) => row.usd)) },
    { key: "borrow", label: "Borrow", count: borrowDebts.length, usd: sum(borrowDebts.map((row) => row.usd)) },
    {
      key: "loop",
      label: "Loop",
      count: loopRows.length,
      usd: sum(loopRows.map((row) => row.position.collateralValueUsd - row.position.debtValueUsd)),
    },
    // The wallet's Umbrella stakes (17 Dec: a 100 GHO stake had no row here).
    { key: "umbrella", label: "Umbrella", count: umbrella.rows.length, usd: umbrella.totalUsd },
  ]
  return { walletId, figures, positions, debts, supplies, groups }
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

/**
 * Where Ask AI's answers come from: the sources its Convex agent really reads (services/convex/convex/askAIAgent.ts,
 * lib/askAI/providers/liveAdapters.ts, askAITools.ts, askAIRag.ts). Positions come from the Sandbox tab's own summary
 * in Sandbox and from the connected wallet's live read elsewhere: the same figures this panel and Portfolio show.
 */
const SOURCES = [
  { name: "Aave MCP", note: "Markets, rates", icon: Plug },
  { name: "DeFi Llama", note: "Pool yields", icon: ChartLine },
  { name: "Avana docs", note: "Knowledge", icon: BookOpen },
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
  const positionSource = useIsSandbox()
    ? { name: "Sandbox engine", note: "Your positions", icon: FlaskConical }
    : { name: "Wallet", note: "Your positions", icon: Wallet }
  const used = usage ? usage.input + usage.output : 0
  const pctUsed = usage && usage.total > 0 ? Math.min(100, Math.round((used / usage.total) * 100)) : 0
  return (
    <>
      <Section title={t("Environment")}>
        {[...SOURCES, positionSource].map((source) => (
          <PanelRow
            key={source.name}
            icon={source.icon}
            label={t(source.name)}
            value={t(source.note)}
            data-testid="ask-ai-connector"
          />
        ))}
      </Section>
      <Section title={t("Settings")}>
        <div className={STATIC_ROW_CLASS}>
          <Mic aria-hidden className={ROW_ICON_CLASS} />
          <label htmlFor={voiceId} className="min-w-0 flex-1 truncate">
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
        <div className={STATIC_ROW_CLASS}>
          <Brain aria-hidden className={ROW_ICON_CLASS} />
          <label htmlFor={memoryId} className="min-w-0 flex-1 truncate">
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
        <div data-testid="ask-ai-context">
          <PanelRow
            icon={Gauge}
            label={t("Context")}
            value={usage ? `${compactTokens(used)} / ${compactTokens(usage.total)}` : "0"}
          />
          {/* Lined up under the label, not the icon. */}
          <div className="mb-1 ml-[34px] mr-2 h-1 overflow-hidden rounded-full bg-foreground/[0.06]">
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
          <p className="px-2 py-2 text-[13px] leading-5 text-muted-foreground">
            {t("Connect a wallet to see your position here.")}
          </p>
        </Section>
        <SuggestedSection prompts={suggestedPrompts({ debts: [], supplies: [], healthFactor: null })} onAsk={ask} />
      </div>
    )
  }
  return <SessionPositionContent onAsk={onAsk} />
}

function SuggestedSection({ prompts, onAsk }: { prompts: string[]; onAsk: (prompt: string) => void }) {
  const { t } = useTranslation()
  return (
    <Section title={t("Suggested")}>
      {prompts.map((prompt) => (
        <button
          key={prompt}
          type="button"
          className={cn(ROW_CLASS, "group/suggested")}
          onClick={() => onAsk(prompt)}
          data-testid="ask-ai-suggested"
        >
          <PromptIcon prompt={prompt} />
          <span className="min-w-0 flex-1 truncate">{t(prompt)}</span>
          <ChevronRight
            aria-hidden
            className="size-4 shrink-0 text-muted-foreground opacity-60 transition-opacity group-hover/suggested:opacity-100"
          />
        </button>
      ))}
    </Section>
  )
}

const POSITION_GROUP_ICONS: Record<string, LucideIcon> = {
  wallet: Wallet,
  lend: PiggyBank,
  borrow: Landmark,
  loop: Repeat,
  umbrella: Umbrella,
}

function SessionPositionContent({ onAsk }: { onAsk?: (prompt: string) => void }) {
  const { t } = useTranslation()
  const { walletId, figures, groups, debts, supplies } = usePositionSummary()
  const amount = useWalletAmount()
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
          // S42: one quiet card: the health factor large over a thin bar, then Net value / Supplied / Borrowed.
          <div className="rounded-xl border border-border/60 bg-card px-4 py-3.5">
            {hasDebt ? (
              <div className="pb-3.5">
                <span className="text-[13px] leading-5 text-muted-foreground">{t("Health factor")}</span>
                <div
                  className={cn("mt-0.5 text-[30px] font-medium leading-9 tracking-[-0.02em] tabular-nums", tone.text)}
                  data-testid="ask-ai-position-hf"
                >
                  {hfText(hf)}
                </div>
                <HealthFactorPositionBar value={hf} className="mt-2.5" heightClassName="h-1" />
              </div>
            ) : null}
            <dl className={cn("grid grid-cols-3 gap-3", hasDebt && "border-t border-border/50 pt-3")}>
              {[
                [t("Net value"), figures.netValueUsd],
                [t("Supplied"), figures.suppliedUsd],
                [t("Borrowed"), figures.borrowedUsd],
              ].map(([label, value]) => (
                <div key={label as string} className="min-w-0">
                  <dt className="truncate text-[12px] leading-4 text-muted-foreground">{label}</dt>
                  <dd className="mt-1 truncate text-[15px] font-medium leading-5 tabular-nums text-foreground">
                    {amount(value as number)}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        ) : (
          <p className="px-2 py-2 text-[13px] leading-5 text-muted-foreground">
            {t("Connect a wallet to see your position here.")}
          </p>
        )}
      </Section>
      <EnvironmentSection />
      {walletId ? (
        <Section title={t("Your positions")}>
          {groups.map((group) => (
            <PanelRow
              key={group.key}
              icon={POSITION_GROUP_ICONS[group.key] ?? Wallet}
              label={
                <>
                  {t(group.label)} <span className="text-muted-foreground">· {group.count}</span>
                </>
              }
              value={amount(group.usd)}
              data-testid="ask-ai-position-row"
            />
          ))}
        </Section>
      ) : null}
      <SuggestedSection prompts={suggestedPrompts({ debts, supplies, healthFactor: hf })} onAsk={ask} />
    </div>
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
  const amount = useWalletAmount()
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
        <span className="tabular-nums">{amount(figures.netValueUsd)}</span>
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
      <div className="min-h-0 overflow-y-auto pt-4">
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

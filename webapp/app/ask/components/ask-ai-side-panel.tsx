"use client"

import { useContext, useEffect, useId, useState, type HTMLAttributes, type ReactNode } from "react"
import { cn } from "@/lib/utils"
import {
  BookOpen,
  Brain,
  ChartLine,
  ChevronRight,
  Droplets,
  FlaskConical,
  Gauge,
  Landmark,
  Mic,
  MoreHorizontal,
  PiggyBank,
  Plug,
  Repeat,
  Umbrella,
  Wallet,
  X,
  type LucideIcon,
} from "lucide-react"
import { formatChartValue } from "@/app/components/charts/format"
import { fixedDigits, formatPointsValue, formatTokenAmount } from "@/app/lib/format"
import { AskAiCheckinRows } from "@/app/components/site-chrome/settings-sections"
import { healthFactorBarTone } from "@/app/lib/action-system/health-factor-ui"
import { AvanaIdentityContext } from "@/app/lib/avana-session/avana-sessions-context"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { useSiweAuth } from "@/app/lib/siwe/use-siwe-auth"
import { setAppSettings, useAppSettings } from "@/app/lib/settings/app-settings"
import { FitFigure } from "@/app/lib/ui/fit-figure"
import { DUST_USD, usePositionSummary, type PositionRow } from "@/app/portfolio-2/use-position-summary"
import { Dialog } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { SheetContent } from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { AskAIProposalPreview, type AskAIProposal } from "./ask-ai-action-proposal"
import { useAskAIContextUsage } from "./ask-ai-environment-store"
import { ASK_AI_AMOUNT_MASK } from "./ask-ai-financial-result-card"
import { AskAIQuotaCard, readAskAIQuota, type AskAIQuota } from "./ask-ai-quota-card"
import { useOptionalDisplayPreferences } from "@/app/components/display-preferences"

/** Puts a question in the Ask AI composer (the thread listens), without sending it. */
export const ASK_AI_COMPOSE_EVENT = "ask-ai:compose"
export function composeAskAI(prompt: string) {
  window.dispatchEvent(new CustomEvent<string>(ASK_AI_COMPOSE_EVENT, { detail: prompt }))
}

/** Opens the header's settings menu (the thread list's Check-ins row points here). */
export const ASK_AI_OPEN_SETTINGS_EVENT = "ask-ai:open-settings"

const SWITCH_CLASS = "data-[state=checked]:bg-brand data-[state=unchecked]:bg-muted-foreground/30"
// Side-panel rows (S42): a 16px muted icon, a 14px label, the value right-aligned and muted, 36px tall.
const ROW_BASE = "flex w-full min-w-0 items-center gap-2.5 rounded-lg px-2 text-left text-[14px] leading-5 text-foreground"
// On a short desktop window the rows and gaps tighten so the whole column fits without scrolling (Josue, 21 Dec).
const STATIC_ROW_CLASS = `${ROW_BASE} min-h-9 lg:[@media(max-height:900px)]:min-h-7`
const ROW_ICON_CLASS = "size-4 shrink-0 text-muted-foreground"
const ROW_VALUE_CLASS = "ml-auto min-w-0 text-right text-[13px] tabular-nums text-muted-foreground"

const usd = (value: number) => formatChartValue("usd", value)
const hfText = (hf: number | null) => (hf != null && Number.isFinite(hf) ? fixedDigits(hf, 2) : "∞")

/** The panel's wallet figures under Settings → Hide balances: dots, as on Portfolio. Health factors stay. */
function useWalletAmount() {
  const hidden = useOptionalDisplayPreferences()?.showDollarAmounts === false
  return (value: number) => (hidden ? ASK_AI_AMOUNT_MASK : usd(value))
}

function Section({ title, children }: { title?: string; children: ReactNode }) {
  return (
    // S42: sections like a chat app's right panel: a readable title, 36px rows, a thin divider between sections.
    <section className="border-t border-border/50 px-3 py-3 first:border-t-0 first:pt-0 lg:[@media(max-height:900px)]:py-1.5">
      {title ? (
        <h3 className="flex h-8 items-center px-2 text-[13px] font-medium leading-5 text-foreground lg:[@media(max-height:900px)]:h-7">{title}</h3>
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
      <span className="shrink-0 whitespace-nowrap">{label}</span>
      {value != null ? <span className={ROW_VALUE_CLASS}>{value}</span> : null}
    </div>
  )
}

export { usePositionSummary } from "@/app/portfolio-2/use-position-summary"

export function positionQuestion(row: PositionRow) {
  return row.side === "borrow" ? `How safe is my ${row.symbol} borrow?` : `How is my ${row.symbol} deposit doing?`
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
  { name: "DefiLlama", note: "Pool yields", icon: ChartLine },
  { name: "Avana docs", note: "Knowledge", icon: BookOpen },
] as const

/**
 * The right panel's first section (B1z15, Josue 15 Dec 2026): the connectors Ask AI uses, the voice input switch and
 * the chat's context use, which moved here from the input box. The chat-settings menu no longer repeats the header's
 * network switch or offers a model choice.
 */
/** "12.3K" tokens: the Context row reads real use, which rounds to "0%" for most chats. */
function compactTokens(n: number) {
  return n >= 1_000 ? formatTokenAmount(n, undefined, { compact: true }) : formatPointsValue(n)
}

function EnvironmentSection() {
  const { t } = useTranslation()
  const settings = useAppSettings()
  const voiceId = useId()
  const memoryId = useId()
  const usage = useAskAIContextUsage()
  const positionSource = useIsSandbox()
    ? { name: "Sandbox engine", note: "Your positions", icon: FlaskConical }
    : // The network the positions are read on, as "Sandbox engine" names Sandbox's (Josue, 23 Dec; was "Wallet").
      { name: "Ethereum Sepolia", note: "Your positions", icon: Wallet }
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
          <label htmlFor={voiceId} className="min-w-0 flex-1">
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
          <label htmlFor={memoryId} className="min-w-0 flex-1">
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

/**
 * The day's messages left, when they reset and Need Help?, at the top of the right panel so the limit is in plain
 * sight (Josue, 23 Dec). The live count when the page has it, else the last one this device saw.
 */
function UsageSection({ quota }: { quota?: AskAIQuota | null }) {
  const [saved, setSaved] = useState<AskAIQuota | null>(null)
  useEffect(() => setSaved(readAskAIQuota()), [])
  const shown = quota ?? saved
  if (!shown) return null
  return (
    <Section>
      <div data-testid="ask-ai-usage">
        <AskAIQuotaCard quota={shown} className="max-w-none" />
      </div>
    </Section>
  )
}

export function AskAIPositionContent({ quota }: { quota?: AskAIQuota | null } = {}) {
  const { t } = useTranslation()
  if (!useHasAvanaSession()) {
    return (
      <div className="flex flex-col pb-3" data-testid="ask-ai-position">
        <UsageSection quota={quota} />
        <EnvironmentSection />
        <Section title={t("Your position")}>
          <p className="px-2 py-2 text-[13px] leading-5 text-muted-foreground">
            {t("Connect a wallet to see your position here.")}
          </p>
        </Section>
      </div>
    )
  }
  return <SessionPositionContent quota={quota} />
}

const POSITION_GROUP_ICONS: Record<string, LucideIcon> = {
  wallet: Wallet,
  lps: Droplets,
  lend: PiggyBank,
  borrow: Landmark,
  loop: Repeat,
  umbrella: Umbrella,
}

function SessionPositionContent({ quota }: { quota?: AskAIQuota | null }) {
  const { t } = useTranslation()
  const { walletId, pending, groups } = usePositionSummary()
  const amount = useWalletAmount()
  return (
    <div className="flex flex-col pb-3" data-testid="ask-ai-position">
      {/* Usage first, where the health card was (it moved to Notifications, Josue 23 Dec); then Environment, Settings
          and every position. */}
      <UsageSection quota={quota} />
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
              value={pending ? <Skeleton className="h-4 w-14" /> : <FitFigure value={amount(group.usd)} />}
              data-testid="ask-ai-position-row"
            />
          ))}
        </Section>
      ) : null}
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
  const { walletId, figures, pending } = usePositionSummary()
  const amount = useWalletAmount()
  if (!walletId) return null
  const hasDebt = !pending && figures.borrowedUsd >= DUST_USD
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
        {pending ? <Skeleton className="h-4 w-16" /> : <span className="tabular-nums">{amount(figures.netValueUsd)}</span>}
        <ChevronRight aria-hidden className="size-3.5 text-muted-foreground rtl:-scale-x-100" />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <SheetContent title={t("Your position")}>
          <AskAIPositionContent />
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
  quota,
  className = "",
}: {
  proposal: AskAIProposal | null
  onCloseProposal: () => void
  /** The day's message count, shown at the panel's top. */
  quota?: AskAIQuota | null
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
        <AskAIPositionContent quota={quota} />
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

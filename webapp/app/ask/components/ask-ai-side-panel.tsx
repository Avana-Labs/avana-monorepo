"use client"

import { useId, type ReactNode } from "react"
import { cn } from "@/lib/utils"
import {
  BadgeDollarSign,
  CalendarClock,
  CircleDollarSign,
  ChartLine,
  Database,
  Globe,
  HeartPulse,
  Landmark,
  Mic,
  Sparkles,
  Wallet,
  X,
} from "lucide-react"
import { formatChartValue } from "@/app/components/charts/format"
import { AskAiCheckinRows, MODEL_LABELS, Segmented } from "@/app/components/site-chrome/settings-sections"
import { truncateAddress } from "@/app/components/wallet-control-shared"
import { useAvanaIdentity } from "@/app/lib/avana-session/avana-sessions-provider"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useNetworkMenu } from "@/app/lib/network-mode/use-network-menu"
import { useSiweAuth } from "@/app/lib/siwe/use-siwe-auth"
import { useGetStarted } from "@/app/lib/web3/get-started-intent"
import { ASK_AI_MODEL_OPTIONS, setAppSettings, useAppSettings } from "@/app/lib/settings/app-settings"
import { usePortfolioFigures } from "@/app/portfolio-2/use-portfolio-figures"
import { Switch } from "@/components/ui/switch"
import { AskAIProposalPreview, type AskAIProposal } from "./ask-ai-action-proposal"

const SWITCH_CLASS = "data-[state=checked]:bg-brand data-[state=unchecked]:bg-muted-foreground/30"

function PanelSection({ title, children, id }: { title: string; children: ReactNode; id?: string }) {
  return (
    <section id={id} className="border-b border-border/60 px-4 py-3 last:border-b-0">
      <h3 className="mb-1 text-[12px] font-medium text-muted-foreground">{title}</h3>
      <div className="flex flex-col">{children}</div>
    </section>
  )
}

function PanelRow({ icon, label, htmlFor, children }: { icon: ReactNode; label: string; htmlFor?: string; children?: ReactNode }) {
  return (
    <div className="flex min-h-9 items-center gap-2.5 text-[13px]">
      <span aria-hidden className="inline-flex size-4 shrink-0 items-center justify-center text-muted-foreground [&_svg]:size-4">
        {icon}
      </span>
      <label htmlFor={htmlFor} className="min-w-0 flex-1 truncate text-foreground">
        {label}
      </label>
      <div className="flex shrink-0 items-center gap-2 text-muted-foreground">{children}</div>
    </div>
  )
}

function SwitchPanelRow({ icon, label, checked, onChange }: { icon: ReactNode; label: string; checked: boolean; onChange: (v: boolean) => void }) {
  const id = useId()
  return (
    <PanelRow icon={icon} label={label} htmlFor={id}>
      <Switch id={id} checked={checked} onCheckedChange={onChange} className={SWITCH_CLASS} />
    </PanelRow>
  )
}

function EnvironmentSection() {
  const { t } = useTranslation()
  const network = useNetworkMenu()
  const { walletId, walletAddress } = useAvanaIdentity()
  const { figures } = usePortfolioFigures(walletId)
  const choices = network.options.filter((option) => !option.unavailable)
  const current = choices.find((option) => option.code === network.current)
  const next = choices.find((option) => option.code !== network.current)
  const hf = figures.lowestHealthFactor
  return (
    <PanelSection title={t("Environment")}>
      <PanelRow icon={<Globe />} label={t("Network")}>
        <span className="tabular-nums">{current?.label ?? network.current}</span>
        {next ? (
          <button
            type="button"
            disabled={network.switching}
            onClick={() => network.select(next.code)}
            className="rounded-md border border-border px-2 py-0.5 text-[12px] text-foreground hover:bg-muted disabled:opacity-50"
            data-testid="ask-ai-panel-switch-network"
          >
            {t("Switch")}
          </button>
        ) : null}
      </PanelRow>
      <PanelRow icon={<Wallet />} label={t("Wallet")}>
        <span className="font-mono text-[12px]">{walletAddress ? truncateAddress(walletAddress) : "—"}</span>
      </PanelRow>
      <PanelRow icon={<HeartPulse />} label={t("Health factor")}>
        <span className="tabular-nums">{hf != null && Number.isFinite(hf) ? hf.toFixed(2) : "∞"}</span>
      </PanelRow>
      <PanelRow icon={<BadgeDollarSign />} label={t("Net value")}>
        <span className="tabular-nums">{formatChartValue("usd", figures.netValueUsd)}</span>
      </PanelRow>
    </PanelSection>
  )
}

function AskAISettingsSection() {
  const { t } = useTranslation()
  const settings = useAppSettings()
  const { isSignedIn } = useSiweAuth()
  const getStarted = useGetStarted()
  return (
    <PanelSection title={t("Ask AI")} id="ask-ai-panel-settings">
      <PanelRow icon={<Sparkles />} label={t("Model")}>
        <Segmented
          ariaLabel={t("Model")}
          value={settings.askAiModel}
          options={ASK_AI_MODEL_OPTIONS}
          labelOf={(option) => t(MODEL_LABELS[option])}
          onChange={(askAiModel) => setAppSettings({ askAiModel })}
        />
      </PanelRow>
      <SwitchPanelRow
        icon={<Mic />}
        label={t("Voice input")}
        checked={settings.askAiVoice}
        onChange={(askAiVoice) => setAppSettings({ askAiVoice })}
      />
      {isSignedIn ? (
        <div id="ask-ai-panel-checkins" className="-mx-3 [&_label]:text-[13px]">
          <AskAiCheckinRows />
        </div>
      ) : (
        // Check-ins watch a signed-in wallet only (Sandbox included): the row's button connects one.
        <PanelRow icon={<CalendarClock />} label={t("Check-ins")}>
          <button
            type="button"
            onClick={() => getStarted()}
            className="rounded-full bg-brand px-3 py-1 text-[12px] font-medium text-white transition hover:opacity-90"
            data-testid="ask-ai-checkins-connect"
          >
            {t("Connect wallet")}
          </button>
        </PanelRow>
      )}
    </PanelSection>
  )
}

function ConnectedSection() {
  const { t } = useTranslation()
  const settings = useAppSettings()
  return (
    <PanelSection title={t("Connected")}>
      <PanelRow icon={<Landmark />} label={t("Markets")} />
      <PanelRow icon={<ChartLine />} label={t("Your positions")} />
      <PanelRow icon={<CircleDollarSign />} label={t("Prices")} />
      <SwitchPanelRow
        icon={<Database />}
        // The Aave MCP server Ask AI reads live Aave data from; a product name, kept in English in every language.
        label={t("Aave MCP")}
        checked={settings.askAiAaveData}
        onChange={(askAiAaveData) => setAppSettings({ askAiAaveData })}
      />
    </PanelSection>
  )
}

/**
 * Ask AI's right panel, laid out like a desktop agent's environment panel: Environment, the Ask AI settings (moved
 * here from the header's Settings), and the sources Ask AI reads. A proposed action slides over it, prefilled.
 */
export function AskAISidePanel({
  proposal,
  onCloseProposal,
  onClose,
  className = "",
}: {
  proposal: AskAIProposal | null
  onCloseProposal: () => void
  /** Phones: the panel is a sheet with its own Close. */
  onClose?: () => void
  className?: string
}) {
  const { t } = useTranslation()
  return (
    <aside
      aria-label={t("Ask AI")}
      className={cn("relative flex w-[300px] shrink-0 flex-col overflow-hidden border-l border-border/40 bg-muted/20", className)}
      data-testid="ask-ai-side-panel"
    >
      {onClose ? (
        <div className="flex h-12 shrink-0 items-center justify-end px-2">
          <button
            type="button"
            aria-label={t("Close")}
            onClick={onClose}
            className="inline-flex size-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        </div>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <EnvironmentSection />
        <AskAISettingsSection />
        <ConnectedSection />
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
              className="min-h-0 flex-1 overflow-y-auto pb-4 [&_[data-testid=action-page-close-row]]:hidden [&_[data-testid=action-page-shell]]:!min-h-0 [&_[data-testid=action-page-shell]]:!pt-0 [&_[data-testid=action-page-shell]]:bg-transparent"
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

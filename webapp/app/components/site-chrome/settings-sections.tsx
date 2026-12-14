"use client"

import { useEffect, useId, useState, type ReactNode } from "react"
import { ChevronRight } from "@/app/components/icons"
import { Switch } from "@/components/ui/switch"
import { CURRENCY_OPTIONS, useDisplayPreferences, type CurrencyCode } from "@/app/components/display-preferences"
import { useTheme, type Theme } from "@/app/components/theme-provider"
import { PriceFreshnessNotice } from "@/app/components/prices/price-freshness-notice"
import { api } from "@/convex/_generated/api"
import { sharedMutation, useSharedQuery } from "@/app/lib/convex/shared-client-query"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useNetworkMenu, networkMenuLabel } from "@/app/lib/network-mode/use-network-menu"
import {
  ASK_AI_MODEL_OPTIONS,
  AUTO_SLIPPAGE_BPS,
  HEALTH_FACTOR_ALERT_OPTIONS,
  MAX_DEADLINE_MINUTES,
  MAX_SLIPPAGE_BPS,
  MIN_DEADLINE_MINUTES,
  setAppSettings,
  useAppSettings,
  type AskAiModel,
  type HealthFactorAlert,
} from "@/app/lib/settings/app-settings"
import { useHydrated, useSiweAuth } from "@/app/lib/siwe/use-siwe-auth"
import { cn } from "@/lib/utils"
import type { Address } from "viem"
import { ResourceLinkRows } from "./resource-links"
import { RouterApprovals } from "./router-approvals"

/** Labels picked by lookup, so every key handed to `t()` is a literal. */
const THEME_LABELS: Record<Theme, string> = { light: "Light", dark: "Dark", system: "System" }
const MODEL_LABELS: Record<AskAiModel, string> = { auto: "Auto", fast: "Fast", thorough: "Thorough" }
/** An existing key whose form is "Auto" in several locales by design; looked up as is. */
const AUTO_LABEL = MODEL_LABELS.auto

/** The network Ask AI reads positions from: the app's own network, so this is the app's network switch. */
function AskAiReadsNetworkRow() {
  const { t } = useTranslation()
  const network = useNetworkMenu()
  const id = useId()
  return (
    <Row label={t("Reads from")} htmlFor={id}>
      <select id={id} value={network.current} onChange={(event) => network.select(event.target.value)} className={SELECT_CLASS}>
        {network.options.map((option) => (
          <option key={option.code} value={option.code} disabled={option.unavailable}>
            {option.label}
          </option>
        ))}
      </select>
    </Row>
  )
}

/** The wallet's Ask AI check-ins, each with Pause/Resume and Delete; they are created by asking Ask AI. */
function AskAiCheckinRows() {
  const { t } = useTranslation()
  const { isSignedIn } = useSiweAuth()
  const checkins = useSharedQuery(api.askAICheckins.mine, isSignedIn ? {} : "skip")
  if (!isSignedIn || !checkins?.length) return null
  const update = (id: (typeof checkins)[number]["id"], change: "pause" | "resume" | "delete") =>
    void sharedMutation(api.askAICheckins.update, { id, change })
  return (
    <div data-testid="ask-ai-checkins">
      {checkins.map((checkin) => (
        <Row key={checkin.id} label={checkin.description}>
          <button type="button" className="px-2 text-[12px] text-muted-foreground hover:text-foreground" onClick={() => update(checkin.id, checkin.paused ? "resume" : "pause")}>
            {checkin.paused ? t("Resume") : t("Pause")}
          </button>
          <button type="button" className="px-2 text-[12px] text-muted-foreground hover:text-foreground" onClick={() => update(checkin.id, "delete")}>
            {t("Delete")}
          </button>
        </Row>
      ))}
    </div>
  )
}

/** The revoke list of old router approvals, for a signed-in wallet only. */
function SignedInRouterApprovals() {
  const { authedWallet, isSignedIn } = useSiweAuth()
  return isSignedIn && authedWallet ? <RouterApprovals wallet={authedWallet as Address} /> : null
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="py-2 first:pt-1">
      <h3 className="px-3 pb-1 pt-1 text-[13px] font-medium text-foreground">{title}</h3>
      <div>{children}</div>
    </section>
  )
}

function Row({ label, hint, htmlFor, children }: { label: string; hint?: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="flex min-h-9 items-center justify-between gap-3 px-3 py-1">
      <div className="min-w-0">
        <label htmlFor={htmlFor} className="block text-[13px] text-muted-foreground">
          {label}
        </label>
        {hint ? <p className="mb-0 mt-0.5 text-[11px] leading-snug text-muted-foreground/80">{hint}</p> : null}
      </div>
      <div className="flex shrink-0 items-center">{children}</div>
    </div>
  )
}

function SwitchRow({
  label,
  hint,
  checked,
  onChange,
  disabled,
}: {
  label: string
  hint?: string
  checked: boolean
  onChange: (value: boolean) => void
  disabled?: boolean
}) {
  const id = useId()
  return (
    <Row label={label} hint={hint} htmlFor={id}>
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={onChange}
        disabled={disabled}
        className="data-[state=checked]:bg-brand data-[state=unchecked]:bg-muted-foreground/30"
      />
    </Row>
  )
}

function Segmented<T extends string>({
  value,
  options,
  labelOf,
  onChange,
  ariaLabel,
}: {
  value: T
  options: readonly T[]
  labelOf: (option: T) => string
  onChange: (option: T) => void
  ariaLabel: string
}) {
  return (
    <div role="radiogroup" aria-label={ariaLabel} className="flex rounded-md border border-border p-0.5">
      {options.map((option) => (
        <button
          key={option}
          type="button"
          role="radio"
          aria-checked={option === value}
          onClick={() => onChange(option)}
          className={cn(
            "rounded-[5px] px-2 py-0.5 text-[12px] transition-colors",
            option === value ? "bg-hover text-foreground" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {labelOf(option)}
        </button>
      ))}
    </div>
  )
}

const SELECT_CLASS =
  "h-7 rounded-md border border-border bg-background px-2 text-[12px] text-foreground outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
const NUMBER_INPUT_CLASS =
  "h-7 w-16 rounded-md border border-border bg-background px-2 text-end text-[12px] tabular-nums text-foreground outline-none focus-visible:ring-2 focus-visible:ring-brand/40 aria-[invalid=true]:border-destructive"

function DisplayNameRow() {
  const { t } = useTranslation()
  const { authedWallet, isSignedIn } = useSiweAuth()
  const profile = useSharedQuery(api.wallet.profiles.getMine, isSignedIn && authedWallet ? {} : "skip") as
    | { preferences?: { name?: string } }
    | null
    | undefined
  const saved = profile?.preferences?.name ?? ""
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(saved)
  const [saving, setSaving] = useState(false)
  const id = useId()

  if (!isSignedIn) {
    return (
      <Row label={t("Display name")}>
        <span className="text-[12px] text-muted-foreground">{t("Sign in to set")}</span>
      </Row>
    )
  }

  if (!editing) {
    return (
      <Row label={t("Display name")}>
        <button
          type="button"
          onClick={() => {
            setDraft(saved)
            setEditing(true)
          }}
          className="flex items-center gap-1 text-[13px] text-foreground hover:text-brand"
        >
          <span className="max-w-[140px] truncate">{saved || t("Not set")}</span>
          <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden />
        </button>
      </Row>
    )
  }

  const save = async () => {
    setSaving(true)
    try {
      await sharedMutation(api.wallet.profiles.savePreferences, { preferences: { name: draft.trim().slice(0, 32) } })
      setEditing(false)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex items-center gap-2 px-3 py-1.5">
      <label htmlFor={id} className="sr-only">
        {t("Display name")}
      </label>
      <input
        id={id}
        autoFocus
        maxLength={32}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") void save()
          if (event.key === "Escape") {
            event.stopPropagation()
            setEditing(false)
          }
        }}
        className="h-7 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
      />
      <button
        type="button"
        disabled={saving}
        onClick={() => void save()}
        className="h-7 rounded-md bg-brand px-2.5 text-[12px] text-brand-foreground disabled:opacity-60"
      >
        {t("Save")}
      </button>
    </div>
  )
}

function SlippageRow() {
  const { t } = useTranslation()
  const settings = useAppSettings()
  const [draft, setDraft] = useState(settings.slippageBps != null ? String(settings.slippageBps / 100) : "")
  useEffect(() => {
    setDraft(settings.slippageBps != null ? String(settings.slippageBps / 100) : "")
  }, [settings.slippageBps])
  const parsed = Number.parseFloat(draft)
  const bps = Number.isFinite(parsed) ? Math.round(parsed * 100) : NaN
  const invalid = draft.trim() !== "" && !(bps >= 1 && bps <= MAX_SLIPPAGE_BPS)
  const id = useId()
  const auto = settings.slippageBps == null

  return (
    <Row label={t("Max slippage")} htmlFor={id}>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          aria-pressed={auto}
          onClick={() => setAppSettings({ slippageBps: null })}
          className={cn(
            "h-7 rounded-md border px-2 text-[12px]",
            auto ? "border-brand/50 text-brand" : "border-border text-muted-foreground hover:text-foreground",
          )}
        >
          {t(AUTO_LABEL)}
        </button>
        <span className="relative">
          <input
            id={id}
            inputMode="decimal"
            placeholder={String(AUTO_SLIPPAGE_BPS / 100)}
            aria-invalid={invalid}
            value={draft}
            onChange={(event) => setDraft(event.target.value.replace(/[^0-9.]/g, ""))}
            onBlur={() => {
              if (draft.trim() === "") setAppSettings({ slippageBps: null })
              else if (!invalid) setAppSettings({ slippageBps: bps })
            }}
            className={cn(NUMBER_INPUT_CLASS, "pe-5")}
          />
          <span className="pointer-events-none absolute end-2 top-1/2 -translate-y-1/2 text-[12px] text-muted-foreground">%</span>
        </span>
      </div>
    </Row>
  )
}

function DeadlineRow() {
  const { t } = useTranslation()
  const settings = useAppSettings()
  const [draft, setDraft] = useState(String(settings.deadlineMinutes))
  useEffect(() => setDraft(String(settings.deadlineMinutes)), [settings.deadlineMinutes])
  const value = Number.parseInt(draft, 10)
  const invalid = !(value >= MIN_DEADLINE_MINUTES && value <= MAX_DEADLINE_MINUTES)
  const id = useId()
  return (
    <Row label={t("Transaction deadline")} htmlFor={id}>
      <div className="flex items-center gap-1.5">
        <input
          id={id}
          inputMode="numeric"
          aria-invalid={invalid}
          value={draft}
          onChange={(event) => setDraft(event.target.value.replace(/[^0-9]/g, ""))}
          onBlur={() => {
            if (invalid) setDraft(String(settings.deadlineMinutes))
            else setAppSettings({ deadlineMinutes: value })
          }}
          className={NUMBER_INPUT_CLASS}
        />
        <span className="text-[12px] text-muted-foreground">{t("minutes")}</span>
      </div>
    </Row>
  )
}

function VersionLine() {
  const network = useNetworkMenu()
  const version = process.env.NEXT_PUBLIC_AVANA_APP_VERSION
  const commit = process.env.NEXT_PUBLIC_AVANA_COMMIT
  const parts = ["Avana", networkMenuLabel(network.options, network.current), version ? `v${version}` : "", commit ?? ""]
  return <p className="mb-0 px-3 pb-2 pt-3 text-[11px] text-muted-foreground">{parts.filter(Boolean).join(" · ")}</p>
}

/**
 * The Settings sections (Account, Transactions, Alerts, Resources, Ask AI) and the version line. The desktop gear
 * panel and the mobile menu's Settings sheet render the same sections.
 */
export function SettingsSections() {
  const { t } = useTranslation()
  const hydrated = useHydrated()
  const settings = useAppSettings()
  const { theme, setTheme } = useTheme()
  const { currency, setCurrency, showDollarAmounts, setShowDollarAmounts } = useDisplayPreferences()
  const currencyId = useId()
  const thresholdId = useId()

  return (
    <div className="divide-y divide-border">
      <PriceFreshnessNotice className="px-3 py-2" />
      <Section title={t("Account")}>
        <DisplayNameRow />
        <Row label={t("Currency")} htmlFor={currencyId}>
          <select
            id={currencyId}
            value={currency}
            onChange={(event) => setCurrency(event.target.value as CurrencyCode)}
            className={SELECT_CLASS}
          >
            {CURRENCY_OPTIONS.map((option) => (
              <option key={option.code} value={option.code}>
                {option.label}
              </option>
            ))}
          </select>
        </Row>
        <Row label={t("Appearance")}>
          <Segmented
            ariaLabel={t("Appearance")}
            value={hydrated ? theme : "light"}
            options={["light", "dark", "system"] as const}
            labelOf={(option) => t(THEME_LABELS[option])}
            onChange={setTheme}
          />
        </Row>
        <SwitchRow label={t("Hide balances")} checked={!showDollarAmounts} onChange={(hide) => setShowDollarAmounts(!hide)} />
        <SwitchRow
          label={t("Compact numbers")}
          checked={settings.compactNumbers}
          onChange={(compactNumbers) => setAppSettings({ compactNumbers })}
        />
      </Section>

      <Section title={t("Transactions")}>
        <SlippageRow />
        <DeadlineRow />
        <SwitchRow
          label={t("One approval per token")}
          hint={t(
            "Approve the Avana routers once per token; then each action is one transaction with no signature. Off: sign a permit for each action.",
          )}
          checked={settings.oneApprovalPerToken}
          onChange={(oneApprovalPerToken) => setAppSettings({ oneApprovalPerToken })}
        />
        {settings.oneApprovalPerToken ? null : <SignedInRouterApprovals />}
      </Section>

      <Section title={t("Alerts")}>
        <Row label={t("Health factor below")} htmlFor={thresholdId}>
          <select
            id={thresholdId}
            value={String(settings.alerts.healthFactorBelow)}
            onChange={(event) =>
              setAppSettings({ alerts: { healthFactorBelow: Number(event.target.value) as HealthFactorAlert } })
            }
            className={SELECT_CLASS}
          >
            {HEALTH_FACTOR_ALERT_OPTIONS.map((option) => (
              <option key={option} value={String(option)}>
                {option}
              </option>
            ))}
          </select>
        </Row>
        <SwitchRow
          label={t("Liquidation risk")}
          checked={settings.alerts.liquidationRisk}
          onChange={(liquidationRisk) => setAppSettings({ alerts: { liquidationRisk } })}
        />
        <SwitchRow
          label={t("Rewards ready to claim")}
          checked={settings.alerts.rewardsReady}
          onChange={(rewardsReady) => setAppSettings({ alerts: { rewardsReady } })}
        />
        <SwitchRow
          label={t("Rate changes on my positions")}
          checked={settings.alerts.rateChanges}
          onChange={(rateChanges) => setAppSettings({ alerts: { rateChanges } })}
        />
        <SwitchRow
          label={t("Transaction updates")}
          checked={settings.alerts.transactionUpdates}
          onChange={(transactionUpdates) => setAppSettings({ alerts: { transactionUpdates } })}
        />
      </Section>

      <Section title={t("Resources")}>
        <ResourceLinkRows />
      </Section>

      <Section title={t("Ask AI")}>
        <Row label={t("Model")}>
          <Segmented
            ariaLabel={t("Model")}
            value={settings.askAiModel}
            options={ASK_AI_MODEL_OPTIONS}
            labelOf={(option) => t(MODEL_LABELS[option])}
            onChange={(askAiModel) => setAppSettings({ askAiModel })}
          />
        </Row>
        <SwitchRow
          // The Aave MCP server Ask AI reads live Aave data from; a product name, kept in English in every language.
          label={t("Aave MCP")}
          checked={settings.askAiAaveData}
          onChange={(askAiAaveData) => setAppSettings({ askAiAaveData })}
        />
        <SwitchRow label={t("Voice input")} checked={settings.askAiVoice} onChange={(askAiVoice) => setAppSettings({ askAiVoice })} />
        <AskAiReadsNetworkRow />
        <AskAiCheckinRows />
      </Section>

      <VersionLine />
    </div>
  )
}

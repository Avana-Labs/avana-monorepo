"use client"

import { useEffect, useId, useState, type ReactNode } from "react"
import { Check, ChevronDown, ChevronRight } from "@/app/components/icons"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { CURRENCY_OPTIONS, useDisplayPreferences, type CurrencyCode } from "@/app/components/display-preferences"
import { CurrencyFlag } from "@/app/components/currency-flag"
import { filterPickerRows, LocalePickerRowText, useCurrencyPickerRows, type LocalePickerRow } from "@/app/components/locale-picker-rows"
import { PanelSearch } from "@/app/lib/ui/panel-search"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { PriceFreshnessNotice } from "@/app/components/prices/price-freshness-notice"
import { api } from "@/convex/_generated/api"
import { useTabRead } from "@/app/lib/convex/tab-state"
import { useMutation, useQuery } from "convex/react"
import { sharedMutation } from "@/app/lib/convex/shared-client-query"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useNetworkMenu, networkMenuLabel } from "@/app/lib/network-mode/use-network-menu"
import {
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
import { useSiweAuth } from "@/app/lib/siwe/use-siwe-auth"
import { fixedDigits, formatPercent } from "@/app/lib/format"
import { decimalDraft, localizeDecimalInput, readDecimalDraft } from "@/app/lib/action-system/amount-input"
import { cn } from "@/lib/utils"
import { checkinLabel } from "@/app/lib/ask-ai/checkin-label"
import type { Address } from "viem"
import { ResourceLinkRows } from "./resource-links"
import { RouterApprovals } from "./router-approvals"

export const MODEL_LABELS: Record<AskAiModel, string> = { auto: "Auto", fast: "Fast", thorough: "Thorough" }
const AUTO_LABEL = MODEL_LABELS.auto

export function AskAiCheckinRows() {
  const { t } = useTranslation()
  const checkins = useQuery(api.askAICheckins.mine, {})
  const updateCheckin = useMutation(api.askAICheckins.update)
  if (!checkins?.length) return null
  const update = (id: (typeof checkins)[number]["id"], change: "pause" | "resume" | "delete") =>
    void updateCheckin({ id, change }).catch(() => undefined)
  return (
    <div data-testid="ask-ai-checkins">
      {checkins.map((checkin) => (
        <Row key={checkin.id} label={checkinLabel(checkin.description)}>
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

/** A label and at most one short hint line, each cut to one line: a row never stacks 3 lines . */
function Row({
  label,
  hint,
  hintDanger = false,
  htmlFor,
  children,
}: {
  label: string
  hint?: string
  hintDanger?: boolean
  htmlFor?: string
  children: ReactNode
}) {
  return (
    <div className="flex min-h-9 items-center justify-between gap-3 px-3 py-1">
      <div className="min-w-0">
        <label htmlFor={htmlFor} title={label} className="block truncate text-[13px] text-muted-foreground">
          {label}
        </label>
        {hint ? (
          <p
            title={hint}
            role={hintDanger ? "alert" : undefined}
            className={cn("mb-0 mt-0.5 truncate text-[11px] leading-snug", hintDanger ? "text-danger" : "text-muted-foreground/80")}
          >
            {hint}
          </p>
        ) : null}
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

const NUMBER_INPUT_CLASS =
  "h-7 w-16 rounded-md border border-border bg-background px-2 text-end text-[12px] tabular-nums text-foreground outline-none focus-visible:ring-2 focus-visible:ring-brand/40 aria-[invalid=true]:border-destructive"

/** The wallet profile keeps the first 10 characters of a name (services/convex wallet/profiles.ts), so the field stops there. */
const DISPLAY_NAME_MAX = 10

export function DisplayNameRow() {
  const { t } = useTranslation()
  const { authedWallet, isSignedIn } = useSiweAuth()
  const profile = useTabRead(api.wallet.profiles.getMine, isSignedIn && authedWallet ? {} : "skip") as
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

  // The stored name is still being read: never "Not set", and no field to open.
  if (profile === undefined && !editing) {
    return (
      <Row label={t("Display name")}>
        <Skeleton className="h-4 w-16 rounded-xs" data-testid="display-name-loading" />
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
          <span>{saved || t("Not set")}</span>
          <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden />
        </button>
      </Row>
    )
  }

  const limit = t("Up to {count} characters").replace("{count}", String(DISPLAY_NAME_MAX))
  const save = async () => {
    const name = draft.trim().slice(0, DISPLAY_NAME_MAX)
    if (name === saved) {
      setEditing(false)
      return
    }
    setSaving(true)
    try {
      await sharedMutation(api.wallet.profiles.savePreferences, { preferences: { name } })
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
      <div className="relative min-w-0 flex-1">
        <input
          id={id}
          autoFocus
          aria-describedby={`${id}-limit`}
          placeholder={limit}
          maxLength={DISPLAY_NAME_MAX}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") void save()
            if (event.key === "Escape") {
              event.stopPropagation()
              setEditing(false)
            }
          }}
          className="h-7 w-full rounded-md border border-border bg-background pl-2 pr-12 text-[13px] outline-none placeholder:text-[12px] focus-visible:ring-2 focus-visible:ring-brand/40"
        />
        {/* The field stops at the limit, so it says so (a longer name was cut with no word). */}
        <span aria-hidden className="pointer-events-none absolute inset-y-0 right-2 flex items-center text-[11px] tabular-nums text-muted-foreground">
          {`${draft.length}/${DISPLAY_NAME_MAX}`}
        </span>
        <span id={`${id}-limit`} className="sr-only">
          {limit}
        </span>
      </div>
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

export function SlippageRow() {
  const { t } = useTranslation()
  const settings = useAppSettings()
  // In the viewer's decimal mark ("0,5" in Portuguese); "0.5" and "0,5" both read as one half.
  const saved = settings.slippageBps != null ? localizeDecimalInput(String(settings.slippageBps / 100)) : ""
  const [draft, setDraft] = useState(saved)
  useEffect(() => setDraft(saved), [saved])
  const parsed = readDecimalDraft(draft)
  const bps = Number.isFinite(parsed) ? Math.round(parsed * 100) : NaN
  const invalid = draft.trim() !== "" && !(bps >= 1 && bps <= MAX_SLIPPAGE_BPS)
  const message = !invalid
    ? undefined
    : bps > MAX_SLIPPAGE_BPS
      ? t("Maximum {amount}").replace("{amount}", formatPercent(MAX_SLIPPAGE_BPS / 100, { dp: 0 }))
      : t("Minimum {amount}").replace("{amount}", formatPercent(0.01))
  const id = useId()
  const auto = settings.slippageBps == null

  return (
    <Row label={t("Max slippage")} hint={message} hintDanger={invalid} htmlFor={id}>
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
            placeholder={localizeDecimalInput(String(AUTO_SLIPPAGE_BPS / 100))}
            aria-invalid={invalid}
            value={draft}
            onChange={(event) => setDraft(decimalDraft(event.target.value, draft))}
            onBlur={() => {
              if (draft.trim() === "") setAppSettings({ slippageBps: null })
              else if (!invalid) {
                setAppSettings({ slippageBps: bps })
                setDraft(localizeDecimalInput(String(bps / 100)))
              } else setDraft(saved)
            }}
            className={cn(NUMBER_INPUT_CLASS, "pe-5")}
          />
          <span className="pointer-events-none absolute end-2 top-1/2 -translate-y-1/2 text-[12px] text-muted-foreground">%</span>
        </span>
      </div>
    </Row>
  )
}

export function DeadlineRow() {
  const { t } = useTranslation()
  const settings = useAppSettings()
  const [draft, setDraft] = useState(String(settings.deadlineMinutes))
  useEffect(() => setDraft(String(settings.deadlineMinutes)), [settings.deadlineMinutes])
  // Whole minutes: "2,5" and "2.5" round to 3, never read as 25.
  const value = Math.round(readDecimalDraft(draft))
  const invalid = !(value >= MIN_DEADLINE_MINUTES && value <= MAX_DEADLINE_MINUTES)
  const message = !invalid
    ? undefined
    : value > MAX_DEADLINE_MINUTES
      ? t("Maximum {amount}").replace("{amount}", `${MAX_DEADLINE_MINUTES} ${t("minutes")}`)
      : t("Minimum {amount}").replace("{amount}", `${MIN_DEADLINE_MINUTES} ${t("minutes")}`)
  const id = useId()
  return (
    <Row label={t("Transaction deadline")} hint={message} hintDanger={invalid} htmlFor={id}>
      <div className="flex items-center gap-1.5">
        <input
          id={id}
          inputMode="decimal"
          aria-invalid={invalid}
          value={draft}
          onChange={(event) => setDraft(decimalDraft(event.target.value, draft))}
          onBlur={() => {
            if (invalid) setDraft(String(settings.deadlineMinutes))
            else {
              setAppSettings({ deadlineMinutes: value })
              setDraft(String(value))
            }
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

export function SettingsSections({ slim = false }: { slim?: boolean }) {
  const { t } = useTranslation()
  const settings = useAppSettings()
  const { language, currency, setCurrency, showDollarAmounts, setShowDollarAmounts } = useDisplayPreferences()
  const currencyId = useId()
  const currencyRows = useCurrencyPickerRows(language, "size-4 shrink-0")

  return (
    <div className="divide-y divide-border">
      <PriceFreshnessNotice className="px-3 py-2" />
      <Section title={t("Account")}>
        <DisplayNameRow />
        {/* The header's own dropdown, with each currency's flag (not a browser select). Appearance is gone:
            the header's theme button already does it. */}
        {slim ? null : (
          <Row label={t("Currency")} htmlFor={currencyId}>
            <SettingsPicker
              id={currencyId}
              label={t("Currency")}
              value={currency}
              options={CURRENCY_OPTIONS.map((option) => ({
                value: option.code,
                label: option.label,
                icon: <CurrencyFlag code={option.code} className="size-4 shrink-0" />,
              }))}
              onSelect={(code) => setCurrency(code as CurrencyCode)}
              searchRows={currencyRows}
            />
          </Row>
        )}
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
          label={t("Exact approvals")}
          hint={t("Exact amount, no permit")}
          checked={settings.oneApprovalPerToken}
          onChange={(oneApprovalPerToken) => setAppSettings({ oneApprovalPerToken })}
        />
        {settings.oneApprovalPerToken ? null : <SignedInRouterApprovals />}
      </Section>

      <AlertSettings />

      {slim ? null : (
        <Section title={t("Resources")}>
          <ResourceLinkRows />
        </Section>
      )}

      <VersionLine />
    </div>
  )
}

/** The Alerts section (health factor and the notification switches). */
function AlertSettings() {
  const { t } = useTranslation()
  const settings = useAppSettings()
  const thresholdId = useId()
  return (
    <Section title={t("Alerts")}>
      <Row label={t("Health factor below")} htmlFor={thresholdId}>
        <SettingsPicker
          id={thresholdId}
          label={t("Health factor below")}
          value={String(settings.alerts.healthFactorBelow)}
          options={HEALTH_FACTOR_ALERT_OPTIONS.map((option) => ({ value: String(option), label: fixedDigits(option, 2) }))}
          onSelect={(value) => setAppSettings({ alerts: { healthFactorBelow: Number(value) as HealthFactorAlert } })}
        />
      </Row>
      <SwitchRow
        label={t("Liquidation risk")}
        checked={settings.alerts.liquidationRisk}
        onChange={(liquidationRisk) => setAppSettings({ alerts: { liquidationRisk } })}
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
  )
}

/** A settings value picked from the header's own dropdown (rounded panel, hover rows, a ✓ on the current one), not a browser select. */
function SettingsPicker({
  id,
  label,
  value,
  options,
  onSelect,
  searchRows,
}: {
  id: string
  label: string
  value: string
  options: ReadonlyArray<{ value: string; label: string; icon?: ReactNode }>
  onSelect: (value: string) => void
  /** A long list (currencies): a search row, and each row's code, sign and name. */
  searchRows?: readonly LocalePickerRow[]
}) {
  const { t } = useTranslation()
  const [query, setQuery] = useState("")
  const current = options.find((option) => option.value === value) ?? options[0]
  const shown = searchRows ? filterPickerRows(searchRows, query) : null
  return (
    <DropdownMenu modal={false} onOpenChange={(open) => (open ? setQuery("") : undefined)}>
      <DropdownMenuTrigger asChild>
        <button
          id={id}
          type="button"
          aria-label={`${label}: ${current?.label ?? ""}`}
          className="group/picker inline-flex h-8 min-w-[84px] items-center justify-between gap-2 rounded-full border border-border bg-background pl-2.5 pr-2 text-[13px] text-foreground transition-colors hover:bg-hover data-[state=open]:bg-hover"
        >
          <span className="flex items-center gap-1.5">
            {current?.icon}
            <span className="tabular-nums">{current?.label}</span>
          </span>
          {/* Turned by this trigger's own open state only: the open Settings drawer around it carries data-state=open too,
              which kept the closed chevron pointing up. */}
          <ChevronDown className="size-3.5 text-muted-foreground transition-transform duration-200 group-data-[state=open]/picker:rotate-180" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={6}
        className={cn(
          "max-h-[min(360px,var(--radix-dropdown-menu-content-available-height))] overflow-y-auto rounded-lg border border-border bg-background p-1 text-foreground shadow-lg",
          shown ? "w-72" : "w-40",
        )}
      >
        {shown ? (
          <>
            <div className="sticky -top-1 z-10 -mx-1 -mt-1 mb-1 bg-background">
              <PanelSearch value={query} onChange={setQuery} placeholder={t("Search")} autoFocus />
            </div>
            {shown.length === 0 ? (
              <p className="px-3 py-4 text-center text-[13px] text-muted-foreground">{t("No results found")}</p>
            ) : null}
            {shown.map((row) => (
              <DropdownMenuItem
                key={row.id}
                onSelect={() => onSelect(row.id)}
                className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 text-[14px] text-foreground outline-none data-[highlighted]:bg-hover focus:bg-hover"
              >
                {row.icon}
                <LocalePickerRowText row={row} />
                {row.id === value ? <Check className="size-4 shrink-0 text-brand" aria-label={t("Selected")} /> : null}
              </DropdownMenuItem>
            ))}
          </>
        ) : null}
        {shown ? null : options.map((option) => (
          <DropdownMenuItem
            key={option.value}
            onSelect={() => onSelect(option.value)}
            className="flex cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-2 text-[14px] text-foreground outline-none data-[highlighted]:bg-hover focus:bg-hover"
          >
            <span className="flex items-center gap-2">
              {option.icon}
              <span className="tabular-nums">{option.label}</span>
            </span>
            {option.value === value ? <Check className="size-4 text-brand" aria-label={t("Selected")} /> : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

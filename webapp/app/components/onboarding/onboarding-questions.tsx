"use client"

/* eslint-disable @next/next/no-img-element -- small local logos at fixed boxes, as the onboarding card's token icons */
import { playDistortionWave } from "@/app/lib/motion/distortion-wave"
import { useState } from "react"
import { useMutation } from "convex/react"
import { api } from "@/convex/_generated/api"
import { Check, ChevronDown, LoaderCircle } from "@/app/components/icons"
import {
  CURRENCY_OPTIONS,
  LANGUAGE_OPTIONS,
  useOptionalLocaleDisplayPreferences,
  type CurrencyCode,
} from "@/app/components/display-preferences"
import { CurrencyFlag } from "@/app/components/currency-flag"
import { useThemeOptional } from "@/app/components/theme-provider"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { DEX_SOURCES, MAX_NAME_LENGTH } from "@/app/lib/onboarding/dex-sources"
import type { LpGreeting } from "@/app/lib/onboarding/last-lp-line"
import { cn } from "@/lib/utils"
import { ONBOARDING_CARD_BOX_CLASS, ONBOARDING_PRIMARY_CLASS, ONBOARDING_SECONDARY_CLASS } from "./testnet-welcome"
import styles from "./onboarding-flow.module.css"
import { localIconSrc } from "@/app/lib/local-asset-icons"

/**
 * The two questions of the first onboarding (removed on 2 Dec 2026, back on 21 Dec 2026 for the wait while a wallet's
 * LP positions arrive): the wallet's name, language, currency and theme, then the DEXs it uses.
 *
 * Each is a card in the funding screen's card box, where the grant's rows were, with the buttons under it, so the block
 * stays as high as on every other step (S7-04). The question itself is the page's title (Josue, 24 Dec 2026).
 */
export const PERSONALIZE_TITLE = "Let's make Avana yours"
export const DEX_SOURCES_TITLE = "Which DEXs do you use the most?"

/** A question's card: the funding screen's card box, padded as the grant's rows are. */
const QUESTION_CARD_CLASS = cn(ONBOARDING_CARD_BOX_CLASS, "px-4 py-4", styles.reveal)
const FIELD_LABEL = "block text-[13px] font-medium text-muted-foreground"
const FIELD_CONTROL =
  "mt-2 h-12 w-full rounded-2xl border border-border bg-background px-4 text-[15px] text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-brand"

/**
 * A labelled dropdown field that mirrors the header's language and currency pickers (the same DropdownMenu, rounded
 * rows, CurrencyFlag, and a check on the active option) instead of a browser-native select.
 */
function PickerField({
  label,
  value,
  options,
  onSelect,
  withFlag = false,
}: {
  label: string
  value: string
  options: ReadonlyArray<{ code: string; label: string }>
  onSelect: (code: string) => void
  withFlag?: boolean
}) {
  const current = options.find((option) => option.code === value) ?? options[0]!
  return (
    <div>
      <span className={FIELD_LABEL}>{label}</span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" className={`${FIELD_CONTROL} flex items-center justify-between gap-2 text-left`}>
            <span className="flex min-w-0 items-center gap-2">
              {withFlag ? <CurrencyFlag code={current.code as CurrencyCode} className="size-5 shrink-0" /> : null}
              <span className="truncate">{current.label}</span>
            </span>
            <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          side="bottom"
          sideOffset={8}
          avoidCollisions={false}
          className="max-h-[var(--radix-dropdown-menu-content-available-height)] w-[var(--radix-dropdown-menu-trigger-width)] overflow-y-auto rounded-2xl border border-border bg-background/98 p-2 text-foreground shadow-2xl backdrop-blur dark:border-white/10 dark:bg-[#121212]/98 dark:text-white"
        >
          {options.map((option) => (
            <DropdownMenuItem
              key={option.code}
              onSelect={() => onSelect(option.code)}
              className="flex cursor-pointer items-center justify-between gap-2 rounded-[14px] px-3 py-2.5 text-[14px] text-foreground hover:bg-hover focus:bg-hover dark:text-white"
            >
              <span className="flex items-center gap-2">
                {withFlag ? <CurrencyFlag code={option.code as CurrencyCode} className="size-5" /> : null}
                {option.label}
              </span>
              {option.code === value ? <Check className="size-4 text-brand" /> : null}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

/**
 * The steps' action row under the card, as the done screen's: a primary "Continue", always leftmost so it never shifts
 * between steps, and an optional "Back".
 */
function StepActions({
  onContinue,
  onBack,
  saving = false,
  disabled = false,
}: {
  onContinue: () => void
  onBack?: () => void
  saving?: boolean
  disabled?: boolean
}) {
  const { t } = useTranslation()
  return (
    <div className="mt-5 flex flex-wrap items-center gap-3">
      <button className={cn(ONBOARDING_PRIMARY_CLASS, "mt-0")} disabled={saving || disabled} onClick={(event) => {
          // Each step hands over to the next inside the cyan wave (Josue, 22 Dec).
          void playDistortionWave(event.currentTarget)
          onContinue()
        }} type="button">
        {saving ? <LoaderCircle className="me-2 size-4 animate-spin" /> : null}
        {t("Continue")}
      </button>
      {onBack ? (
        <button className={ONBOARDING_SECONDARY_CLASS} disabled={saving} onClick={onBack} type="button">
          {t("Back")}
        </button>
      ) : null}
    </div>
  )
}

/**
 * The first question: a short display name, the language and currency, and the light or dark theme. Language, currency
 * and theme apply app-wide at once through the shared providers (this screen itself changes as you pick), and all four
 * are saved to services/convex on Continue, so they follow the wallet. The name is required and capped at 10 characters.
 */
export function PersonalizeStep({
  existing,
  onContinue,
}: {
  existing: LpGreeting | null
  onContinue: (answers: LpGreeting) => void
}) {
  const { t } = useTranslation()
  const savePreferences = useMutation(api.wallet.profiles.savePreferences)
  const prefs = useOptionalLocaleDisplayPreferences()
  const themeCtx = useThemeOptional()
  const setTheme = themeCtx?.setTheme ?? (() => {})
  const [name, setName] = useState(existing?.name ?? "")
  const [saving, setSaving] = useState(false)
  const trimmedName = name.trim().slice(0, MAX_NAME_LENGTH)
  const canContinue = trimmedName.length > 0

  const language = prefs?.language ?? "EN"
  const currency = prefs?.currency ?? "USD"
  const isDark = themeCtx?.resolvedTheme === "dark"

  const submit = async () => {
    if (!canContinue) return
    setSaving(true)
    try {
      await savePreferences({
        preferences: { name: trimmedName, language, currency, theme: isDark ? "dark" : "light" },
      })
    } catch {
      // Best-effort: a save that fails must never trap the user on this screen.
    } finally {
      setSaving(false)
      onContinue({ name: trimmedName })
    }
  }

  return (
    <>
      <div className={QUESTION_CARD_CLASS} data-testid="onboarding-personalize">
        <div className="space-y-4">
          <div>
            <label className={FIELD_LABEL} htmlFor="onboarding-name">
              {t("What should we call you?")}
            </label>
            <input
              id="onboarding-name"
              className={FIELD_CONTROL}
              value={name}
              maxLength={MAX_NAME_LENGTH}
              onChange={(event) => setName(event.target.value)}
              placeholder={t("Your name")}
              autoComplete="off"
              required
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <PickerField
              label={t("Language")}
              value={language}
              options={LANGUAGE_OPTIONS}
              onSelect={(code) => prefs?.setLanguage(code as typeof language)}
            />
            <PickerField
              label={t("Currency")}
              value={currency}
              options={CURRENCY_OPTIONS}
              onSelect={(code) => prefs?.setCurrency(code as typeof currency)}
              withFlag
            />
          </div>
          <div>
            <span className={FIELD_LABEL}>{t("Appearance")}</span>
            <div className="mt-2 inline-flex rounded-full border border-border bg-surface p-1">
              <button
                type="button"
                onClick={() => setTheme("light")}
                aria-pressed={!isDark}
                className={`rounded-full px-5 py-2 text-[14px] font-medium transition-colors ${
                  isDark ? "text-muted-foreground" : "bg-foreground text-background"
                }`}
              >
                {t("Light")}
              </button>
              <button
                type="button"
                onClick={() => setTheme("dark")}
                aria-pressed={isDark}
                className={`rounded-full px-5 py-2 text-[14px] font-medium transition-colors ${
                  isDark ? "bg-foreground text-background" : "text-muted-foreground"
                }`}
              >
                {t("Dark")}
              </button>
            </div>
          </div>
        </div>
      </div>
      <StepActions onContinue={() => void submit()} saving={saving} disabled={!canContinue} />
    </>
  )
}

/** A DEX's logo left of its name. */
function DexLogo({ icon }: { icon: string }) {
  return (
    <img
      src={localIconSrc(`/asset-icons/${icon}.png`)}
      alt=""
      width={22}
      height={22}
      className="size-[22px] shrink-0 rounded-full object-contain"
    />
  )
}

/**
 * The second question: the DEXs the wallet provides liquidity on, any number of them. Saved to the wallet's
 * `dexSources` on Continue. Optional: picking none also goes on.
 */
export function LiquiditySourceStep({
  existing,
  onBack,
  onContinue,
}: {
  existing: LpGreeting | null
  onBack: () => void
  onContinue: (answers: LpGreeting) => void
}) {
  const savePreferences = useMutation(api.wallet.profiles.savePreferences)
  const [selected, setSelected] = useState<Set<string>>(() => new Set(existing?.dexSources ?? []))
  const [saving, setSaving] = useState(false)

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const submit = async () => {
    const dexSources = DEX_SOURCES.filter((dex) => selected.has(dex.id)).map((dex) => dex.id)
    setSaving(true)
    try {
      await savePreferences({ preferences: { dexSources } })
    } catch {
      // Best-effort: never trap the user on this screen.
    } finally {
      setSaving(false)
      onContinue({ dexSources })
    }
  }

  return (
    <>
      <div className={QUESTION_CARD_CLASS} data-testid="onboarding-dex-sources">
        <div className="grid w-full grid-cols-2 gap-3">
          {DEX_SOURCES.map((dex) => {
            const active = selected.has(dex.id)
            return (
              <button
                key={dex.id}
                type="button"
                aria-pressed={active}
                onClick={() => toggle(dex.id)}
                className={`relative flex h-14 items-center justify-center gap-2 rounded-2xl border px-3 text-[15px] font-medium transition-colors ${
                  active
                    ? "border-brand bg-brand/10 text-foreground"
                    : "border-border text-muted-foreground hover:border-foreground/30 hover:text-foreground"
                }`}
              >
                {active ? (
                  <span className="absolute right-2 top-2 flex size-5 items-center justify-center rounded-full bg-brand text-white">
                    <Check className="size-3.5" strokeWidth={3} />
                  </span>
                ) : null}
                <DexLogo icon={dex.icon} />
                <span className="min-w-0 truncate">{dex.label}</span>
              </button>
            )
          })}
        </div>
      </div>
      <StepActions onContinue={() => void submit()} onBack={onBack} saving={saving} />
    </>
  )
}

"use client"

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react"
import { cn } from "@/lib/utils"
import { PillChevron, assetPillClass } from "@/app/components/action-page/asset-pill"
import { ActionMetricHelp } from "@/app/components/action-page/action-metric-help"
import { ActionTokenIcon, ActionTokenPairIcon } from "@/app/components/action-page/action-token-icon"
import { SwapStyleField } from "@/app/components/action-page/swap-style-field"
import { KEYBOARD_FIELD_RING_CLASS, keyboardFieldRingProps } from "@/app/lib/ui/keyboard-field-ring"
import { FIELD_LABEL_BESIDE_ASIDE_CLASS, PercentChips, QuickPickIcons, fractionAmount, parseBalanceNumber } from "@/app/components/action-page/field-quick-chips"
import {
  ACTION_FIELD_RADIUS_CLASS,
  ACTION_SECONDARY_SURFACE_CLASS,
} from "@/app/components/action-page/action-surface-tokens"
import { ActionMainButton } from "@/app/components/action-page/action-main-button"
import type { MainButtonState } from "@/app/lib/action-system/main-button"
import { AnimatedTextValue } from "@/app/components/action-page/action-live-value"
import dynamic from "next/dynamic"
import { boundedAmount, groupDecimalInput } from "@/app/lib/action-system/amount-input"
import { useAmountInput } from "@/app/components/action-page/use-amount-input"
import {
  closePendingAmountSource,
  freshPendingSelection,
  isFreshPendingAmount,
  openPendingAmountSource,
  pendingAmountsVersion,
  readPendingAmount,
  subscribePendingAmounts,
  takePendingAmount,
  usePendingAmountKey,
  type PendingSelection,
} from "@/app/components/action-page/pending-amount"
import { translateDetailLine } from "@/app/lib/lend-system/market-labels"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useMediaQuery } from "@/app/lib/use-media-query"
import type { HomeBorrowToken } from "@/app/lib/borrow-system/home-contracts"
import { ScopedMorphIcon } from "@/app/components/morph"

// The asset picker and the phone's asset sheet: Radix Dialog and its focus and scroll locks (about 22 KiB gzip) load after the page is idle, not before the first paint (bundle analysis).
const loadTokenPicker = () => import("@/app/components/home/token-picker-dialog")
const loadAssetSheet = () => import("@/app/components/action-page/asset-menu-sheet")
const TokenPickerDialog = dynamic(() => loadTokenPicker().then((mod) => mod.TokenPickerDialog), { ssr: false })
const AssetMenuSheet = dynamic(() => loadAssetSheet().then((mod) => mod.AssetMenuSheet), { ssr: false })
let pickersPreloaded = false
function preloadAssetPickers() {
  if (pickersPreloaded || typeof window === "undefined") return
  pickersPreloaded = true
  const start = () => void Promise.all([loadTokenPicker(), loadAssetSheet()]).catch(() => (pickersPreloaded = false))
  if ("requestIdleCallback" in window) window.requestIdleCallback(start, { timeout: 4000 })
  else setTimeout(start, 1500)
}

// The amount text scales down as the number grows so it always stays fully visible, rather than clipping under the asset pill.
const MAX_AMOUNT_FONT_PX = 32
const MIN_AMOUNT_FONT_PX = 15

// Fixed-HEIGHT asset-selector pill: a size-6 icon fits inside the stable h-9
// box rather than driving its height, so the pill no longer grows tall when an
// asset is picked. Width hugs the content (no min-width / justify-between) so
// short tickers don't leave a large gap before the chevron. Shared by every
// variant in the selector slot — and mirrored in home-swap-action.tsx — so the
// box is consistent across the homepage, action pages, and detail pages.
const ASSET_PILL_CLASS = assetPillClass({ empty: false })

function useFitAmountFontSize(text: string) {
  const containerRef = useRef<HTMLDivElement & HTMLLabelElement>(null)
  const mirrorRef = useRef<HTMLSpanElement>(null)
  const [fontPx, setFontPx] = useState(MAX_AMOUNT_FONT_PX)

  useEffect(() => {
    const container = containerRef.current
    const mirror = mirrorRef.current
    if (!container || !mirror) return

    const recompute = () => {
      const available = container.clientWidth - 2 // small safety margin
      const natural = mirror.scrollWidth // measured at MAX_AMOUNT_FONT_PX
      if (available <= 0 || natural <= 0) return
      const next =
        natural <= available
          ? MAX_AMOUNT_FONT_PX
          : Math.max(MIN_AMOUNT_FONT_PX, Math.floor((MAX_AMOUNT_FONT_PX * available) / natural))
      setFontPx(next)
    }

    recompute()
    const observer = new ResizeObserver(recompute)
    observer.observe(container)
    return () => observer.disconnect()
  }, [text])

  return { containerRef, mirrorRef, fontPx }
}

const AMOUNT_MIRROR_CLASS =
  "pointer-events-none invisible absolute left-0 top-0 whitespace-nowrap font-normal leading-none tracking-[-0.04em]"

export type ActionAssetOption = {
  id: string
  label: string
  symbol: string
  borrowSymbol?: string
  sublabel?: string
  balanceLabel?: string
  balanceUsdLabel?: string
}

type ActionAmountCardProps = {
  label: string
  amount: string
  onAmountChange: (value: string) => void
  approxUsdLabel: string
  /** The decimal places the token holds; a longer amount is cut to them. 18 when left out. */
  amountDecimals?: number
  assetLabel: string
  unitLabel?: string
  assetSymbol?: string
  borrowSymbol?: string
  balanceLabel?: string
  balanceValue?: string
  onMax?: () => void
  onPercent?: (fraction: number) => void
  readOnly?: boolean
  holdInputHeight?: boolean
  /** Values not read yet: grey bars where the amount and its USD value go, never "0" or "$0.00" (empty-states spec). */
  loading?: boolean
  /** Only the USD line is still being read (a quote for the typed amount): a grey bar there, the field stays typeable. */
  usdLoading?: boolean
  receiveWeth?: boolean
  onReceiveWethChange?: (value: boolean) => void
  showReceiveWethToggle?: boolean
  footer?: ReactNode
  assetOptions?: ActionAssetOption[]
  selectedAssetId?: string
  onAssetSelect?: (id: string) => void
  variant?: "card" | "inset" | "raised"
  hideAssetSelector?: boolean
  assetPickerVariant?: "menu" | "dialog"
  pickerTokens?: HomeBorrowToken[]
  assetPickerDisabled?: boolean
  onAssetPickerBlocked?: () => void
  allowAssetSwitchWhenReadOnly?: boolean
  pendingSource?: boolean
}

export function ActionAmountCard({
  label,
  amount,
  onAmountChange,
  approxUsdLabel,
  amountDecimals,
  assetLabel,
  unitLabel,
  assetSymbol,
  borrowSymbol: secondSymbol,
  balanceLabel,
  balanceValue,
  onMax,
  onPercent,
  readOnly = false,
  holdInputHeight = true,
  loading = false,
  usdLoading = false,
  receiveWeth = false,
  onReceiveWethChange,
  showReceiveWethToggle = false,
  footer,
  assetOptions,
  selectedAssetId,
  onAssetSelect,
  variant = "card",
  hideAssetSelector = false,
  assetPickerVariant = "menu",
  pickerTokens,
  assetPickerDisabled = false,
  onAssetPickerBlocked,
  allowAssetSwitchWhenReadOnly = false,
  pendingSource = false,
}: ActionAmountCardProps) {
  const { t } = useTranslation()
  const pairOfLabel = /^(\S+) \/ (\S+)/.exec(assetLabel)
  const symbol = assetSymbol ?? pairOfLabel?.[1] ?? assetLabel.split(" ").slice(-1)[0] ?? "Asset"
  const displayAmount = groupDecimalInput(amount)
  const inputRef = useRef<HTMLInputElement>(null)
  const onAmountInput = useAmountInput(inputRef, displayAmount, (typed) => onAmountChange(boundedAmount(typed, amount, amountDecimals)))
  usePendingAmountHandover({ label, amount, onAmountChange, inputRef, source: pendingSource, editable: !readOnly && !loading })
  const fit = useFitAmountFontSize(displayAmount || "0")
  const isAssetPlaceholder = /^asset$/i.test(assetLabel.trim())
  // A pool's pill is its two icons only, never "LP" or the pair's name; screen readers hear the pair.
  const borrowSymbol = secondSymbol ?? pairOfLabel?.[2]
  const iconsOnly = Boolean(borrowSymbol)
  const displayAssetLabel = isAssetPlaceholder ? t("Select token") : assetLabel
  const optionTokens: HomeBorrowToken[] | undefined =
    assetPickerVariant === "menu" &&
    assetOptions &&
    assetOptions.every((option) => !option.borrowSymbol && !option.symbol.includes("/"))
      ? assetOptions.map((option) => ({
          id: option.id,
          name: option.label,
          symbol: option.symbol,
          subtitle: option.sublabel ? translateDetailLine(option.sublabel, t) : "",
          borrowApr: 0,
          balanceLabel: option.balanceLabel,
          balanceUsdLabel: option.balanceUsdLabel,
          visual: { symbol: option.symbol, shortLabel: option.symbol.slice(0, 2), bgClassName: "bg-muted", textClassName: "text-foreground" },
        }))
      : undefined
  const dialogTokens = assetPickerVariant === "dialog" ? pickerTokens : optionTokens
  const useDialogPicker = Boolean(
    dialogTokens &&
      (dialogTokens.length > 1 || (dialogTokens.length === 1 && dialogTokens[0]!.id !== selectedAssetId)),
  )
  const switchable = Boolean(
    !hideAssetSelector &&
    onAssetSelect &&
    (!readOnly || allowAssetSwitchWhenReadOnly) &&
    (useDialogPicker
      ? true
      : assetOptions &&
        (assetOptions.length > 1 || (assetOptions.length === 1 && assetOptions[0]!.id !== selectedAssetId))),
  )
  const gated = assetPickerDisabled
  const gatedClickable = gated && Boolean(onAssetPickerBlocked)
  const [menuOpen, setMenuOpen] = useState(false)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [pickerMounted, setPickerMounted] = useState(false)
  const [sheetMounted, setSheetMounted] = useState(false)
  if (dialogOpen && !pickerMounted) setPickerMounted(true)
  if (menuOpen && !sheetMounted) setSheetMounted(true)
  useEffect(() => preloadAssetPickers(), [])
  const menuRef = useRef<HTMLDivElement>(null)
  // On mobile the inline "menu" selector opens as a bottom-sheet (matching the
  // dialog picker and the search sheet); the anchored popover stays on desktop.
  const isDesktop = useMediaQuery("(min-width: 640px)", true, true)
  const useMenuSheet = switchable && !useDialogPicker && !isDesktop

  useEffect(() => {
    // The mobile sheet is a Radix Dialog and manages its own dismissal; only the anchored desktop popover needs the manual outside-click/escape handling.
    if (!menuOpen || useMenuSheet) return undefined

    const handlePointer = (event: PointerEvent) => {
      if (menuRef.current?.contains(event.target as Node)) return
      setMenuOpen(false)
    }

    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false)
    }

    const timeoutId = window.setTimeout(() => {
      document.addEventListener("pointerdown", handlePointer)
      document.addEventListener("keydown", handleKey)
    }, 0)

    return () => {
      window.clearTimeout(timeoutId)
      document.removeEventListener("pointerdown", handlePointer)
      document.removeEventListener("keydown", handleKey)
    }
  }, [menuOpen, useMenuSheet])

  const selectOption = (id: string) => {
    onAssetSelect!(id)
    setMenuOpen(false)
  }
  const renderAssetOption = (option: ActionAssetOption) => (
    <button
      key={option.id}
      type="button"
      role="option"
      aria-selected={option.id === selectedAssetId}
      onMouseDown={(event) => event.preventDefault()}
      onPointerDown={(event) => {
        event.stopPropagation()
        selectOption(option.id)
      }}
      onClick={(event) => {
        event.stopPropagation()
        selectOption(option.id)
      }}
      className={cn(
        "flex w-full items-center gap-2 rounded-radius-md px-2.5 py-2.5 text-left text-[14px] transition-colors hover:bg-hover",
        option.id === selectedAssetId && "bg-surface-inset",
      )}
    >
      {option.borrowSymbol ? (
        <ActionTokenPairIcon collateralSymbol={option.symbol} borrowSymbol={option.borrowSymbol} size="md" />
      ) : (
        <ActionTokenIcon symbol={option.symbol} />
      )}
      {/* One line per field: the pair name never wraps letter by letter, and a long venue
          sublabel ("Aerodrome Slipstream · Full range") sits muted underneath, truncated. */}
      <span className="flex min-w-0 flex-1 flex-col leading-snug">
        <span className="truncate whitespace-nowrap text-foreground" title={option.label}>
          {option.label}
        </span>
        {option.sublabel ? (
          <span className="min-w-0 truncate text-[13px] text-muted-foreground" title={option.sublabel}>
            {translateDetailLine(option.sublabel, t)}
          </span>
        ) : null}
      </span>
    </button>
  )

  // Wallet balance shown beside the "$0.00" line. Clicking it fills the max amount (replaces the separate "Max" button).
  const balanceDisplay = balanceValue?.replace(/\s+[A-Za-z][\w.]*$/, "") ?? balanceValue
  const balanceInline =
    balanceValue != null ? (
      onMax ? (
        <button
          type="button"
          onClick={onMax}
          title={t("Use max")}
          className="-my-1 max-w-full shrink-0 truncate py-1 text-[13px] text-muted-foreground transition-colors hover:text-foreground"
        >
          {t(balanceLabel ?? "Balance")}: <span className="text-foreground">{balanceDisplay}</span>
        </button>
      ) : (
        <div className="max-w-full shrink-0 truncate text-[13px] text-muted-foreground">
          {t(balanceLabel ?? "Balance")}: <span className="text-foreground">{balanceDisplay}</span>
        </div>
      )
    ) : null

  // Uniswap's hover chips: 25/50/75/Max of the balance on an amount you type, quick-pick tokens on a token you choose.
  const balanceNumber = parseBalanceNumber(balanceValue)
  const quickPicks =
    switchable && !useDialogPicker && readOnly
      ? (assetOptions ?? []).filter((option) => option.id !== selectedAssetId && !option.borrowSymbol && !option.symbol.includes("/"))
      : []
  const aside =
    onMax && !readOnly && !loading && balanceNumber > 0 ? (
      <PercentChips onPercent={onPercent ?? ((fraction) => onAmountChange(fractionAmount(balanceNumber, fraction)))} onMax={onMax} />
    ) : quickPicks.length > 1 ? (
      <QuickPickIcons items={quickPicks} onPick={(id) => onAssetSelect?.(id)} />
    ) : null

  const amountRow = (
    <div className="mt-1.5 flex items-center justify-between gap-3 max-[360px]:flex-col max-[360px]:items-start">
      {readOnly && !loading ? (
        <div
          ref={fit.containerRef}
          className={cn("relative min-w-0 flex-1 overflow-hidden", holdInputHeight && "flex min-h-10 items-center")}
        >
          <div
            title={displayAmount || "0"}
            style={{ fontSize: `${fit.fontPx}px` }}
            className={cn(
              "truncate font-normal leading-none tracking-[-0.04em]",
              amount && amount !== "0" ? "text-foreground" : "text-muted-foreground/60",
            )}
          >
            {displayAmount || "0"}
          </div>
          <span
            ref={fit.mirrorRef}
            aria-hidden
            className={AMOUNT_MIRROR_CLASS}
            style={{ fontSize: `${MAX_AMOUNT_FONT_PX}px` }}
          >
            {displayAmount || "0"}
          </span>
        </div>
      ) : (
        <div ref={fit.containerRef} className="relative min-w-0 flex-1 overflow-hidden max-[360px]:w-full">
          {loading ? (
            <div
              aria-hidden
              data-testid="action-amount-skeleton"
              className="h-[1em] w-24 max-w-full animate-pulse rounded-md bg-muted"
              style={{ fontSize: `${fit.fontPx}px` }}
            />
          ) : (
            <input
              type="text"
              inputMode="decimal"
              aria-label={t("{label} amount").replace("{label}", t(label))}
              // Numbers-only: numeric keypad on mobile (never the alphabet), and no OS autofill/spellcheck that could inject letters.
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              ref={inputRef}
              value={displayAmount}
              onChange={onAmountInput}
              style={{ fontSize: `${fit.fontPx}px` }}
              className={cn(
                "w-full border-0 bg-transparent p-0 font-normal leading-none tracking-[-0.04em] outline-none placeholder:text-muted-foreground/60",
                amount && amount !== "0" ? "text-foreground" : "text-muted-foreground/60",
              )}
              placeholder="0"
            />
          )}
          <span
            ref={fit.mirrorRef}
            aria-hidden
            className={AMOUNT_MIRROR_CLASS}
            style={{ fontSize: `${MAX_AMOUNT_FONT_PX}px` }}
          >
            {displayAmount || "0"}
          </span>
        </div>
      )}
      {!hideAssetSelector ? (
        <div className="relative shrink-0 max-[360px]:self-end" ref={switchable ? menuRef : undefined}>
          {unitLabel ? (
            <div className={cn(ASSET_PILL_CLASS, "cursor-default", !unitLabel.trim() && "invisible")}>
              <span>{unitLabel}</span>
            </div>
          ) : switchable || gated ? (
            <button
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                if (gated) {
                  onAssetPickerBlocked?.()
                  return
                }
                if (useDialogPicker) setDialogOpen(true)
                else setMenuOpen((open) => !open)
              }}
              // Deterministic across SSR/client: the options are a role="listbox" in both the desktop popover and the mobile sheet, so don't key this off the client-only viewport query (that caused a hydration mismatch).
              aria-haspopup={!gated && !useDialogPicker ? "listbox" : undefined}
              aria-expanded={!gated && !useDialogPicker ? menuOpen : undefined}
              // No token picked yet: the pill's own words ("Select token"), never "current Asset".
              aria-label={
                isAssetPlaceholder
                  ? displayAssetLabel
                  : t("Change asset, current {asset}").replace("{asset}", assetLabel)
              }
              disabled={(readOnly && !allowAssetSwitchWhenReadOnly) || (gated && !gatedClickable)}
              className={cn(
                assetPillClass({ empty: isAssetPlaceholder && !borrowSymbol, locked: gated }),
                gated && !(isAssetPlaceholder && !borrowSymbol) && "opacity-60",
                gated && !gatedClickable ? "cursor-default" : "cursor-pointer",
              )}
            >
              <span className="inline-flex min-w-0 items-center gap-2">
                {borrowSymbol ? (
                  <ActionTokenPairIcon collateralSymbol={symbol} borrowSymbol={borrowSymbol} size="pill" />
                ) : isAssetPlaceholder ? null : (
                  <ScopedMorphIcon>
                    <ActionTokenIcon symbol={symbol} size="pill" />
                  </ScopedMorphIcon>
                )}
                {iconsOnly ? null : <span className="truncate">{displayAssetLabel}</span>}
              </span>
              <PillChevron onBrand={isAssetPlaceholder && !borrowSymbol && !gated} />
            </button>
          ) : (
            <div className={cn(isAssetPlaceholder && !borrowSymbol ? assetPillClass({ empty: true, locked: true }) : ASSET_PILL_CLASS, "cursor-default")}>
              {borrowSymbol ? (
                <ActionTokenPairIcon collateralSymbol={symbol} borrowSymbol={borrowSymbol} size="pill" />
              ) : isAssetPlaceholder ? null : (
                <ScopedMorphIcon>
                  <ActionTokenIcon symbol={symbol} size="pill" />
                </ScopedMorphIcon>
              )}
              <span className={iconsOnly ? "sr-only" : "truncate"}>{displayAssetLabel}</span>
              {/* The empty pill reads like every other "Select token": same arrow, greyed until a pool picks the token. */}
              {isAssetPlaceholder && !borrowSymbol ? <PillChevron /> : null}
            </div>
          )}
          {switchable && !gated && !useDialogPicker && menuOpen && !useMenuSheet ? (
            <div
              role="listbox"
              aria-label={t("Select token")}
              className="absolute right-0 top-full z-50 mt-2 max-h-56 w-[min(20rem,calc(100vw-2rem))] min-w-[min(16rem,calc(100vw-2rem))] overflow-auto rounded-radius-lg border border-border bg-popover p-1 shadow-elev-3"
            >
              {assetOptions!.map((option) => renderAssetOption(option))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )

  const usdRow = readOnly && !loading && !approxUsdLabel && !balanceInline ? null : (
    <div className="mt-1 flex items-center justify-between gap-3 text-[13px]">
      <div className="min-w-0 truncate text-muted-foreground">
        {loading || usdLoading ? (
          <span
            aria-hidden
            data-testid="action-usd-skeleton"
            className="inline-block h-3.5 w-14 animate-pulse rounded bg-muted align-middle"
          />
        ) : (
          <AnimatedTextValue text={approxUsdLabel} />
        )}
      </div>
      {balanceInline}
    </div>
  )

  const assetPickerDialog =
    useDialogPicker && switchable && dialogTokens && (dialogOpen || pickerMounted) ? (
      <TokenPickerDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        selectedTokenId={selectedAssetId ?? null}
        tokens={dialogTokens}
        onSelect={(tokenId) => {
          onAssetSelect!(tokenId)
          setDialogOpen(false)
        }}
      />
    ) : null

  const menuSheet =
    useMenuSheet && (menuOpen || sheetMounted) ? (
      <AssetMenuSheet open={menuOpen} onOpenChange={setMenuOpen} title={t("Select a token")}>
        {assetOptions?.map((option) => renderAssetOption(option))}
      </AssetMenuSheet>
    ) : null

  if (variant === "inset" || variant === "raised") {
    return (
      <>
        <SwapStyleField
          label={t(label)}
          tone={variant === "raised" ? "raised" : "inset"}
          aside={aside}
          data-testid="action-amount-card"
        >
          {amountRow}
          {usdRow}
          {showReceiveWethToggle ? (
            <div className="mt-3 flex items-center justify-between border-t border-border/60 pt-3 text-[14px]">
              <div className="flex items-center gap-1.5 text-muted-foreground">
                <span>{t("Receive WETH")}</span>
                <ActionMetricHelp topic="Receive WETH" text="Get wrapped ETH (WETH) instead of native ETH." />
              </div>
              <button
                type="button"
                role="switch"
                aria-label={t("Receive WETH")}
                aria-checked={receiveWeth}
                onClick={() => onReceiveWethChange?.(!receiveWeth)}
                className={cn(
                  "relative inline-flex h-6 w-11 items-center rounded-full transition-colors",
                  receiveWeth ? "bg-foreground" : "bg-muted",
                )}
              >
                <span
                  className={cn(
                    "inline-block size-5 rounded-full bg-background transition-transform",
                    receiveWeth ? "translate-x-5 rtl:-translate-x-5" : "translate-x-0.5 rtl:-translate-x-0.5",
                  )}
                />
              </button>
            </div>
          ) : null}
          {footer ? <div className="mt-3 border-t border-border/60 pt-3">{footer}</div> : null}
        </SwapStyleField>
        {assetPickerDialog}
        {menuSheet}
      </>
    )
  }

  return (
    <>
      <div
        className={cn(
          ACTION_FIELD_RADIUS_CLASS,
          ACTION_SECONDARY_SURFACE_CLASS,
          "group/field relative text-card-foreground has-[[role=listbox]]:z-30",
          KEYBOARD_FIELD_RING_CLASS,
        )}
        data-testid="action-amount-card"
        {...keyboardFieldRingProps}
      >
        <div className="px-4 pb-4 pt-4">
          <div className="relative flex items-center justify-between gap-2">
            <div className={cn("text-[14px] font-medium text-muted-foreground", FIELD_LABEL_BESIDE_ASIDE_CLASS)}>{t(label)}</div>
            {aside}
          </div>
          {amountRow}
          {usdRow}
        </div>

        {showReceiveWethToggle ? (
          <div className="flex items-center justify-between border-t border-background px-4 py-3 text-[14px]">
            <div className="flex items-center gap-1.5 text-muted-foreground">
              <span>{t("Receive WETH")}</span>
              <ActionMetricHelp
                topic="Receive WETH"
                text="Receive borrowed ETH as WETH instead of native ETH when repaying or withdrawing."
              />
            </div>
            <button
              type="button"
              role="switch"
              aria-label={t("Receive WETH")}
              aria-checked={receiveWeth}
              onClick={() => onReceiveWethChange?.(!receiveWeth)}
              className={cn(
                "relative inline-flex h-6 w-11 items-center rounded-full transition-colors",
                receiveWeth ? "bg-foreground" : "bg-muted",
              )}
            >
              <span
                className={cn(
                  "inline-block size-5 rounded-full bg-background transition-transform",
                  receiveWeth ? "translate-x-5 rtl:-translate-x-5" : "translate-x-0.5 rtl:-translate-x-0.5",
                )}
              />
            </button>
          </div>
        ) : null}

        {footer ? <div className="border-t border-background">{footer}</div> : null}
      </div>
      {assetPickerDialog}
      {menuSheet}
    </>
  )
}

/** A read-only line of a review box: the amount, fitted to the row on one line, and its token's pill (never a picker). */
export function ActionTokenAmountRow({ amount, symbol, className }: { amount: string; symbol: string; className?: string }) {
  const fit = useFitAmountFontSize(amount)
  return (
    <div className={cn("flex items-center justify-between gap-3", className)} data-testid="action-token-amount-row">
      <div ref={fit.containerRef} className="relative flex min-h-10 min-w-0 flex-1 items-center overflow-hidden">
        <div
          title={amount}
          style={{ fontSize: `${fit.fontPx}px` }}
          className="truncate font-normal leading-none tracking-[-0.04em] text-foreground"
        >
          {amount}
        </div>
        <span ref={fit.mirrorRef} aria-hidden className={AMOUNT_MIRROR_CLASS} style={{ fontSize: `${MAX_AMOUNT_FONT_PX}px` }}>
          {amount}
        </span>
      </div>
      <div className={cn(ASSET_PILL_CLASS, "shrink-0 cursor-default")}>
        <ActionTokenIcon symbol={symbol} size="pill" />
        <span className="truncate">{symbol}</span>
      </div>
    </div>
  )
}

export function ActionFooter({
  primaryLabel,
  primaryLabelSymbol,
  secondaryLabel = "Cancel",
  onPrimary,
  onSecondary,
  primaryHref,
  secondaryHref,
  primaryDisabled,
  primaryPending,
  sticky = false,
  hold = false,
  className,
}: {
  hold?: boolean
  primaryLabel: string
  primaryLabelSymbol?: string
  secondaryLabel?: string | null
  onPrimary?: () => void
  onSecondary?: () => void
  primaryHref?: string
  secondaryHref?: string
  primaryDisabled?: boolean
  primaryPending?: boolean
  sticky?: boolean
  className?: string
}) {
  const state: MainButtonState = primaryPending
    ? { kind: "working" }
    : primaryDisabled
      ? { kind: "blocked", reason: primaryLabel }
      : { kind: "ready", label: primaryLabel, onClick: onPrimary, href: onPrimary ? undefined : primaryHref }
  return (
    <ActionMainButton
      state={state}
      vars={{ symbol: primaryLabelSymbol }}
      secondary={secondaryLabel === null ? null : { label: secondaryLabel, onClick: onSecondary, href: secondaryHref }}
      sticky={sticky}
      framed
      hold={hold}
      className={className}
    />
  )
}

function usePendingAmountHandover({
  label,
  amount,
  onAmountChange,
  inputRef,
  source,
  editable,
}: {
  label: string
  amount: string
  onAmountChange: (value: string) => void
  inputRef: RefObject<HTMLInputElement | null>
  source: boolean
  editable: boolean
}) {
  const key = usePendingAmountKey(label)
  const version = useSyncExternalStore(subscribePendingAmounts, pendingAmountsVersion, pendingAmountsVersion)
  const restoreSelection = useRef<{ selection: PendingSelection; amount: string } | null>(null)

  useLayoutEffect(() => {
    if (!source) return undefined
    openPendingAmountSource(key)
    const input = inputRef.current
    const left = freshPendingSelection(readPendingAmount(key))
    if (left && input) {
      input.focus()
      input.setSelectionRange(Math.min(left.start, input.value.length), Math.min(left.end, input.value.length))
    }
    return () => {
      const focused = input !== null && typeof document !== "undefined" && document.activeElement === input
      closePendingAmountSource(
        key,
        focused && input ? { start: input.selectionStart ?? input.value.length, end: input.selectionEnd ?? input.value.length } : null,
      )
    }
  }, [inputRef, key, source])

  const amountRef = useRef(amount)
  amountRef.current = amount
  const onChangeRef = useRef(onAmountChange)
  onChangeRef.current = onAmountChange

  useLayoutEffect(() => {
    if (source || !editable) return
    const entry = readPendingAmount(key)
    if (!entry) return
    if (!isFreshPendingAmount(entry)) {
      takePendingAmount(key)
      return
    }
    if (entry.amount !== "" && entry.amount !== amountRef.current) onChangeRef.current(entry.amount)
    if (entry.sources > 0) return
    takePendingAmount(key)
    const selection = freshPendingSelection(entry)
    restoreSelection.current = selection ? { selection, amount: entry.amount } : null
    applySelection()
  }, [editable, key, source, version])

  useLayoutEffect(() => {
    applySelection()
  })

  function applySelection() {
    const pending = restoreSelection.current
    const input = inputRef.current
    if (!pending || !input || amountRef.current !== pending.amount || input.value !== groupDecimalInput(pending.amount)) return
    restoreSelection.current = null
    const { selection } = pending
    input.focus()
    const end = Math.min(selection.end, input.value.length)
    input.setSelectionRange(Math.min(selection.start, end), end)
  }
}

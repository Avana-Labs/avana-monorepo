"use client"

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react"
import { cn } from "@/lib/utils"
import { PillChevron, assetPillClass } from "@/app/components/action-page/asset-pill"
import { ActionMetricHelp } from "@/app/components/action-page/action-metric-help"
import { ActionTokenIcon, ActionTokenPairIcon } from "@/app/components/action-page/action-token-icon"
import { SwapStyleField } from "@/app/components/action-page/swap-style-field"
import { FIELD_LABEL_BESIDE_ASIDE_CLASS, PercentChips, QuickPickIcons, fractionAmount, parseBalanceNumber } from "@/app/components/action-page/field-quick-chips"
import {
  ACTION_FIELD_RADIUS_CLASS,
  ACTION_SECONDARY_SURFACE_CLASS,
} from "@/app/components/action-page/action-surface-tokens"
import { ActionMainButton } from "@/app/components/action-page/action-main-button"
import type { MainButtonState } from "@/app/lib/action-system/main-button"
import { AnimatedTextValue } from "@/app/components/action-page/action-live-value"
import dynamic from "next/dynamic"
import { boundedAmount, groupDecimalInput, isAmountGroupChar, readGroupedDecimalInput } from "@/app/lib/action-system/amount-input"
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

// The asset picker and the phone's asset sheet: Radix Dialog and its focus and scroll locks (about 22 KiB gzip) load
// after the page is idle, not before the first paint (bundle analysis, 14 Dec 2026).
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

// The amount text scales down as the number grows so it always stays fully
// visible (Uniswap-style), rather than clipping under the asset pill. A hidden
// mirror measures the value's natural width at max size; the visible element
// scales to fit the available column width, down to a legible floor.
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
    // Refit when the column width changes (asset pill width, viewport, sidebar).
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
  /** Wallet balance shown on the right of a token dialog row, as Swap's picker does ("25,000 USDC" over "$24,995"). */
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
  /** The 25/50/75% chips' own fill, where the balance's plain share is not a valid amount (AVA goes in blocks). */
  onPercent?: (fraction: number) => void
  readOnly?: boolean
  /** A read-only amount keeps an input's row height, so a card that turns editable (or back) does not move the form. */
  holdInputHeight?: boolean
  /** Values not read yet: grey bars where the amount and its USD value go, never "0" or "$0.00" (empty-states spec). */
  loading?: boolean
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
  /** Gate the asset picker (e.g. no wallet connected, or no collateral chosen yet).
   *  The pill dims and, when a blocked handler is provided, clicking runs it
   *  (e.g. open the Connect flow) instead of opening the picker. */
  assetPickerDisabled?: boolean
  onAssetPickerBlocked?: () => void
  /** Keep the asset picker interactive even when the amount is read-only (e.g. a claim
   *  whose amount is the fixed pending-rewards total, where the user still chooses which
   *  market's rewards to claim). */
  allowAssetSwitchWhenReadOnly?: boolean
  /**
   * An LP pair's pill names the pair ("ETH / USDT LP") beside its two icons, also while it switches pairs: the Loop
   * form, where the field holds an amount and no other place names the pair.
   */
  showPairName?: boolean
  /**
   * The form waiting for its data (A13): this card keeps what is typed for the real form, which takes it over with
   * the caret where it was (pending-amount.ts). Every other editable card takes over a waiting card's value.
   */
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
  borrowSymbol,
  balanceLabel,
  balanceValue,
  onMax,
  onPercent,
  readOnly = false,
  holdInputHeight = true,
  loading = false,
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
  showPairName = false,
  pendingSource = false,
}: ActionAmountCardProps) {
  const { t } = useTranslation()
  const symbol = assetSymbol ?? assetLabel.split(" ").slice(-1)[0] ?? "Asset"
  // The field shows the amount grouped with commas, like every amount in the app; the value handed
  // back stays plain ("22232.5"). The caret keeps its place among the digits as commas come and go.
  const displayAmount = groupDecimalInput(amount)
  const inputRef = useRef<HTMLInputElement>(null)
  const caretDigits = useRef<number | null>(null)
  useLayoutEffect(() => {
    const input = inputRef.current
    const digits = caretDigits.current
    if (!input || digits == null || document.activeElement !== input) return
    caretDigits.current = null
    let position = 0
    for (let seen = 0; position < displayAmount.length && seen < digits; position += 1) {
      if (!isAmountGroupChar(displayAmount[position])) seen += 1
    }
    input.setSelectionRange(position, position)
  }, [displayAmount])
  // Where the caret or the selection sat just before each edit, so the reader knows which characters are the field's
  // own grouping and which the person put in (a select-all and "1.5" in German is 1.5, not 15; 23 Dec review).
  const editSelection = useRef<{ start: number; end: number; text: string } | null>(null)
  useEffect(() => {
    const input = inputRef.current
    if (!input) return
    const remember = () => {
      editSelection.current = {
        start: input.selectionStart ?? input.value.length,
        end: input.selectionEnd ?? input.value.length,
        text: input.value,
      }
    }
    input.addEventListener("beforeinput", remember)
    return () => input.removeEventListener("beforeinput", remember)
  })
  usePendingAmountHandover({ label, amount, onAmountChange, inputRef, source: pendingSource, editable: !readOnly && !loading })
  const fit = useFitAmountFontSize(displayAmount || "0")
  // No asset picked yet: the default label is the literal word "Asset". Show a clear
  // "Select token" call-to-action (and drop the neutral "?" glyph) instead.
  const isAssetPlaceholder = /^asset$/i.test(assetLabel.trim())
  // LP collateral is labeled with its pair name ("WETH / USDC"); shorten it to a
  // uniform "LP" so every collateral selector reads the same as the context pill
  // (ActionContextSelectorCard / HomeActionContextBar). Single-asset labels — a
  // ticker like "USDC", or a leveraged collateral like "WSTETH" — are left as-is.
  const isLpPair = assetLabel.includes("/")
  const displayAssetLabel = isAssetPlaceholder
    ? t("Select token")
    : isLpPair
      ? showPairName
        ? `${assetLabel} LP`
        : "LP"
      : assetLabel
  // Every token switch opens the Swap-style token dialog (#20): Borrow passes its own tokens; any other card's single
  // tokens become the dialog's rows. A pick among LP pairs keeps the list, since a row there shows two icons.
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
    // A lone option is still a switch when it isn't the asset already shown.
    (useDialogPicker
      ? true
      : assetOptions &&
        (assetOptions.length > 1 || (assetOptions.length === 1 && assetOptions[0]!.id !== selectedAssetId))),
  )
  // When gated (no wallet / no collateral), the pill still renders as an interactive
  // control so it can dim and route a click to the blocked handler (e.g. Connect).
  const gated = assetPickerDisabled
  const gatedClickable = gated && Boolean(onAssetPickerBlocked)
  const showAssetLabel = !(borrowSymbol && variant !== "card") || !switchable || (showPairName && isLpPair)
  const [menuOpen, setMenuOpen] = useState(false)
  const [dialogOpen, setDialogOpen] = useState(false)
  // The picker and sheet mount on first open and stay (their close animation); before that their code is not needed.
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
    // The mobile sheet is a Radix Dialog and manages its own dismissal; only the
    // anchored desktop popover needs the manual outside-click/escape handling.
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
      // Select on pointerdown (fires before the document-level outside-click
      // handler races to close the menu) AND on click (keyboard / touch
      // fallback). stopPropagation prevents the document listener from ever
      // seeing this pointerdown, so the menu closes cleanly through our own
      // setMenuOpen call.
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

  // Wallet balance shown beside the "$0.00" line. Clicking it fills the max amount
  // (replaces the separate "Max" button). The token ticker is dropped from the
  // value — it's already shown in the picker right above it, so repeating it here
  // ("12500 CRVUSD") is redundant.
  const balanceDisplay = balanceValue?.replace(/\s+[A-Za-z][\w.]*$/, "") ?? balanceValue
  const balanceInline =
    balanceValue != null ? (
      // A read-only amount with a balance to fill is a whole position (a pledge moves the entire LP): one tap fills it.
      onMax ? (
        <button
          type="button"
          onClick={onMax}
          title={t("Use max")}
          // The padding is hit area only (26px): its own ellipsis would clip a `tap-area` box.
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
      {readOnly ? (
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
              // aria-label (not a wrapping <label>) so the measuring mirror below can
              // live in this container without polluting the input's accessible name.
              aria-label={t("{label} amount").replace("{label}", t(label))}
              // Numbers-only: numeric keypad on mobile (never the alphabet), and no
              // OS autofill/spellcheck that could inject letters. Any non-digit is
              // stripped on change (covers typing AND paste) by readGroupedDecimalInput.
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              ref={inputRef}
              value={displayAmount}
              onChange={(event) => {
                const { value, selectionStart } = event.target
                const beforeCaret = value.slice(0, selectionStart ?? value.length)
                caretDigits.current = [...beforeCaret].filter((char) => !isAmountGroupChar(char)).length
                const edit = editSelection.current
                editSelection.current = null
                const typed = readGroupedDecimalInput(value, displayAmount, undefined, edit && edit.text === displayAmount ? edit : null)
                onAmountChange(boundedAmount(typed, amount, amountDecimals))
              }}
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
            <div className={cn(ASSET_PILL_CLASS, "cursor-default")}>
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
              // Deterministic across SSR/client: the options are a role="listbox"
              // in both the desktop popover and the mobile sheet, so don't key this
              // off the client-only viewport query (that caused a hydration mismatch).
              aria-haspopup={!gated && !useDialogPicker ? "listbox" : undefined}
              aria-expanded={!gated && !useDialogPicker ? menuOpen : undefined}
              aria-label={t("Change asset, current {asset}").replace("{asset}", assetLabel)}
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
                {showAssetLabel ? <span className="truncate">{displayAssetLabel}</span> : null}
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
              {showAssetLabel ? <span className="truncate">{displayAssetLabel}</span> : null}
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

  // A review whose amount has no second line (points, an LP already in dollars) ends at the amount.
  const usdRow = readOnly && !loading && !approxUsdLabel && !balanceInline ? null : (
    <div className="mt-1 flex items-center justify-between gap-3 text-[13px]">
      <div className="min-w-0 truncate text-muted-foreground">
        {loading ? (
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
          // The toggle and footer sit inside the field, so it keeps its one radius on every corner.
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
        )}
        data-testid="action-amount-card"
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
  /** The primary sends the transaction: one click, with the wave (`ActionMainButton`'s `hold`). */
  hold?: boolean
  primaryLabel: string
  /** Token ticker for the "Insufficient {symbol}" CTA — interpolated after
   *  translation so the label localizes while the ticker stays verbatim. */
  primaryLabelSymbol?: string
  /** `null` renders the primary button alone. */
  secondaryLabel?: string | null
  onPrimary?: () => void
  onSecondary?: () => void
  primaryHref?: string
  secondaryHref?: string
  primaryDisabled?: boolean
  primaryPending?: boolean
  /** Pin the CTA row to a sticky bottom bar on mobile so it isn't buried below
   *  full-width metric cards. Resets to a normal in-flow row at md+. */
  sticky?: boolean
  className?: string
}) {
  // The review and success screens' footer: the same main button as every action form (`ActionMainButton`).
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

/**
 * The amount's hand-over between a form waiting for its data and the form that replaces it (A13, pending-amount.ts).
 * A waiting card (source) registers while mounted and, when it leaves, records its input's selection if it had focus.
 * An editable card (target) follows a waiting card's value while one is there and, once none is left, takes the value
 * over, then the focus and caret, in a layout effect, so no frame shows the value missing or the caret elsewhere.
 */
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
    // A waiting card that replaces another (a sidebar's own waiting form after the page's) takes its focus and caret.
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
    // Runs on each store change; applySelection reads refs only, so it is not a dependency.
  }, [editable, key, source, version])

  // Once the taken value is on screen, the input gets the focus and caret the waiting input had.
  useLayoutEffect(() => {
    applySelection()
  })

  function applySelection() {
    const pending = restoreSelection.current
    const input = inputRef.current
    // Only once the taken value is the input's own (the parent has re-rendered with it).
    if (!pending || !input || amountRef.current !== pending.amount || input.value !== groupDecimalInput(pending.amount)) return
    restoreSelection.current = null
    const { selection } = pending
    input.focus()
    const end = Math.min(selection.end, input.value.length)
    input.setSelectionRange(Math.min(selection.start, end), end)
  }
}

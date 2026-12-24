"use client"

import { lazy, Suspense, useMemo, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from "react"
import { Button } from "@/components/ui/button"
import { SlidersHorizontal } from "lucide-react"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { sizedLocalIconSrc } from "@/app/lib/local-asset-icons"
import { MENU_DIVIDER, MENU_ROW_TEXT } from "@/app/lib/ui/menu-surface"
import { RAIL_FADE_CLASS, useRailFade } from "@/app/lib/ui/use-rail-fade"
import { TokenIcon } from "@/app/components/token-icon"
import { formatTokenDisplaySymbol } from "@/app/lib/token-icons"
import { useHasMounted } from "@/app/lib/ui/use-has-mounted"
import { DrawnCheck, MenuChevron } from "@/app/components/motion/drawn-check"
import { useSlidingIndicator } from "@/app/components/motion/use-sliding-indicator"
import {
  CloseIcon,
  FACET_TITLES,
  PILL_BASE,
  PILL_OPEN,
  StaticFacetPill,
  type FacetPopoverProps,
} from "@/app/lib/ui/market-filter-pill"
import {
  ASSET_TABS,
  CHAIN_OPTIONS,
  EMPTY_MARKET_FILTERS,
  SANDBOX_CHAINS,
  activeFilterCount,
  facetCounts,
  type AssetOption,
  type AssetTabId,
  type ChainId,
  type FacetId,
  type FilterOption,
  type FilterableItem,
  type MarketFilterState,
} from "@/app/lib/markets/filters"
import { enabledChainKeys, walletChainName } from "@/app/lib/chains"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { networkModeFor } from "@/app/lib/network-mode/modes"

// ----- Icons (inline so they stay crisp at 16–18px and inherit currentColor) ------------------

function SearchIcon({ className, strokeWidth = 1.8 }: { className?: string; strokeWidth?: number }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className={cn("size-[18px] shrink-0", className)}>
      <path d="m20 20-3.6-3.6" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" />
      <circle cx="10.75" cy="10.75" r="6.25" stroke="currentColor" strokeWidth={strokeWidth} />
    </svg>
  )
}

function OptionIcon({ option, size }: { option: FilterOption; size: number }) {
  if (!option.iconSrc) {
    return (
      <span
        aria-hidden="true"
        className="inline-flex shrink-0 items-center justify-center rounded-full bg-surface-inset text-[10px] font-semibold text-muted-foreground dark:bg-white/10"
        style={{ width: size, height: size }}
      >
        {option.label[0]}
      </span>
    )
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- tiny local icons, no layout shift at a fixed box
    <img
      src={sizedLocalIconSrc(option.iconSrc, size)}
      alt=""
      aria-hidden="true"
      width={size}
      height={size}
      className="shrink-0 rounded-full object-contain"
      style={{ width: size, height: size }}
    />
  )
}

/** Use a single centered row for a one- or two-chain deployment. */
function ChainCluster({ chains }: { chains: ReadonlyArray<FilterOption> }) {
  const shown = chains.slice(0, 4)
  return (
    <span aria-hidden="true" className="inline-flex shrink-0 items-center gap-1">
      {shown.map((chain) => (
        <OptionIcon key={chain.id} option={chain} size={14} />
      ))}
    </span>
  )
}

// ----- Pieces --------------------------------------------------------------------------------

function useLabel() {
  const { t } = useTranslation()
  return (option: { label: string; brand?: boolean }) => (option.brand ? option.label : t(option.label))
}

function PanelSearch({
  value,
  onChange,
  placeholder,
  inputRef,
}: {
  value: string
  onChange: (value: string) => void
  placeholder: string
  inputRef: React.MutableRefObject<HTMLInputElement | null>
}) {
  const { t } = useTranslation()
  return (
    <label className={cn("flex h-9 shrink-0 items-center gap-2.5 border-b px-3.5 text-muted-foreground", MENU_DIVIDER)}>
      <SearchIcon className="size-[15px]" strokeWidth={1.5} />
      <input
        ref={inputRef}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground max-md:text-[16px]"
      />
      {value ? (
        <button
          type="button"
          aria-label={t("Clear search")}
          onClick={() => onChange("")}
          className="inline-flex size-5 items-center justify-center rounded-full text-muted-foreground hover:bg-hover hover:text-foreground"
        >
          <CloseIcon className="size-3.5" />
        </button>
      ) : null}
    </label>
  )
}

function SectionHeader({ label, canClear, onClear }: { label: string; canClear: boolean; onClear: () => void }) {
  const { t } = useTranslation()
  return (
    <div className="flex shrink-0 items-center justify-between px-3.5 pb-1 pt-2">
      <span className="text-[12px] text-muted-foreground">{label}</span>
      <button
        type="button"
        disabled={!canClear}
        onClick={onClear}
        className="text-[12px] text-brand transition-opacity hover:opacity-80 disabled:invisible"
      >
        {t("Clear")}
      </button>
    </div>
  )
}

function OptionRow({
  checked,
  disabled,
  onToggle,
  leading,
  label,
  secondary,
  count,
  showCount = true,
  soon,
  index = 0,
}: {
  /** Its place in the list: the rows settle in one after another as the panel opens. */
  index?: number
  checked: boolean
  disabled?: boolean
  onToggle: () => void
  leading?: ReactNode
  label: string
  secondary?: string
  count?: number
  /** Hide the number but keep dimming zero-match rows. */
  showCount?: boolean
  soon?: boolean
}) {
  const { t } = useTranslation()
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-disabled={disabled || undefined}
      disabled={disabled}
      onClick={onToggle}
      style={{ ["--i" as string]: index }}
      className={cn(
        "flex min-h-8 w-full items-center gap-2.5 rounded-lg px-2.5 py-1 text-left outline-none transition-colors [@media(pointer:coarse)]:min-h-10",
        MENU_ROW_TEXT,
        // As the row menu's items: grey, dark on a soft fill when pointed at, and dark while picked.
        "hover:bg-hover hover:text-foreground focus-visible:bg-hover focus-visible:text-foreground",
        "disabled:cursor-default disabled:hover:bg-transparent disabled:hover:text-muted-foreground",
        checked && "text-foreground",
      )}
    >
      <span
        aria-hidden="true"
        data-checked={checked ? "true" : "false"}
        className={cn(
          "check-pop inline-flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors duration-200",
          checked ? "border-brand bg-brand text-white" : "border-foreground/25 dark:border-white/25",
          disabled && "opacity-40",
        )}
      >
        <DrawnCheck drawn={checked} className="size-2.5" strokeWidth={2.8} />
      </span>
      {leading ? <span className={cn("inline-flex", disabled && "opacity-40")}>{leading}</span> : null}
      <span
        className={cn(
          "flex min-w-0 flex-1 items-baseline gap-2",
          disabled ? "opacity-45" : count === 0 && !checked && "opacity-55",
        )}
      >
        <span className="whitespace-normal break-words">{label}</span>
        {secondary ? (
          <span className="shrink-0 text-[12px] text-muted-foreground/70">{secondary}</span>
        ) : null}
      </span>
      {soon ? (
        <span className="shrink-0 rounded-full bg-surface-inset px-1.5 py-px text-[10px] font-medium text-muted-foreground dark:bg-white/[0.06]">
          {t("Soon")}
        </span>
      ) : showCount && typeof count === "number" ? (
        <span className="shrink-0 text-[12px] tabular-nums text-muted-foreground/70">{count}</span>
      ) : null}
    </button>
  )
}

function EmptyMatches() {
  const { t } = useTranslation()
  return <p className="px-3 py-4 text-center text-[13px] text-muted-foreground">{t("No matches")}</p>
}

// ----- Facet popover -------------------------------------------------------------------------

// Radix Popover is ~19 KiB gzip and nothing else on these pages uses it, so it loads after mount;
// the server and the first client render show the identical closed pill.
const LazyFacetPopover = lazy(() => import("@/app/lib/ui/market-filter-popover"))

function FacetPopover(props: FacetPopoverProps) {
  const mounted = useHasMounted()
  // A click on the stand-in pill while the chunk loads opens the panel once it arrives.
  const [openOnLoad, setOpenOnLoad] = useState(false)
  const pill = <StaticFacetPill {...props} onOpen={() => setOpenOnLoad(true)} />
  if (!mounted) return pill
  return (
    <Suspense fallback={pill}>
      <LazyFacetPopover {...props} initialOpen={openOnLoad} />
    </Suspense>
  )
}

function matchesQuery(query: string, ...values: string[]) {
  const needle = query.trim().toLowerCase()
  return needle.length === 0 || values.some((value) => value.toLowerCase().includes(needle))
}

/** A facet's selection, updated functionally so rapid toggles never read a stale selection. */
type FacetChange = (update: (current: readonly string[]) => string[]) => void

/** The options list scrolls inside its pill's panel; in the phone sheet the sheet scrolls instead. */
const PANEL_LIST_CLASS = "min-h-0 flex-1 overflow-y-auto overscroll-contain px-1 pb-1"
const SHEET_LIST_CLASS = "px-1 pb-1"

/**
 * A facet's options: its search (when given), heading with Clear, and checkbox rows. Its pill's panel shows it, and
 * the Markets section of the phone sheet (M13), which leaves out the search: a facet there lists a handful of options.
 */
function OptionListBody({
  facet,
  heading,
  options,
  selected,
  counts,
  onChange,
  search,
  inSheet = false,
}: {
  facet: FacetId
  heading: string
  options: ReadonlyArray<FilterOption>
  selected: readonly string[]
  counts: Map<string, number>
  onChange: FacetChange
  search?: {
    query: string
    onQueryChange: (value: string) => void
    placeholder: string
    inputRef: React.MutableRefObject<HTMLInputElement | null>
  }
  inSheet?: boolean
}) {
  const label = useLabel()
  const visible = options.filter((option) => matchesQuery(search?.query ?? "", label(option), option.label))
  // One logo column for the whole list, so a logo-less row (CoW Swap) still lines up.
  const withIcons = facet === "chains" || options.some((option) => option.iconSrc)
  const toggle = (id: string) =>
    onChange((current) => (current.includes(id) ? current.filter((value) => value !== id) : [...current, id]))

  return (
    <>
      {search ? (
        <PanelSearch
          value={search.query}
          onChange={search.onQueryChange}
          placeholder={search.placeholder}
          inputRef={search.inputRef}
        />
      ) : null}
      <SectionHeader label={heading} canClear={selected.length > 0} onClear={() => onChange(() => [])} />
      <div className={inSheet ? SHEET_LIST_CLASS : PANEL_LIST_CLASS} data-filter-options={facet}>
        {visible.length === 0 ? <EmptyMatches /> : null}
        {visible.map((option, index) => (
          <OptionRow
            key={option.id}
            index={index}
            checked={selected.includes(option.id)}
            disabled={option.soon}
            soon={option.soon}
            onToggle={() => toggle(option.id)}
            leading={withIcons ? <OptionIcon option={option} size={20} /> : undefined}
            label={label(option)}
            count={counts.get(option.id) ?? 0}
          />
        ))}
      </div>
    </>
  )
}

function OptionListFacet({
  facet,
  heading,
  searchPlaceholder,
  options,
  selected,
  counts,
  onChange,
  trigger,
}: {
  facet: FacetId
  heading: string
  searchPlaceholder: string
  options: ReadonlyArray<FilterOption>
  selected: readonly string[]
  counts: Map<string, number>
  onChange: FacetChange
  trigger: (open: boolean) => ReactNode
}) {
  const [query, setQuery] = useState("")

  return (
    <FacetPopover
      facet={facet}
      trigger={trigger}
      // Markets lists long Spoke names ("Aerodrome Concentrated 100 (Slipstream) LPs"): its panel grows to fit each on
      // one line, never wrapping or cutting one (22 Dec review). Chains keep the narrow panel.
      panelWidth={facet === "markets" ? 440 : 288}
      fitContent
      rowCount={options.length}
      selectedCount={selected.length}
      onClearFacet={() => onChange(() => [])}
    >
      {(inputRef) => (
        <OptionListBody
          facet={facet}
          heading={heading}
          options={options}
          selected={selected}
          counts={counts}
          onChange={onChange}
          search={{ query, onQueryChange: setQuery, placeholder: searchPlaceholder, inputRef }}
        />
      )}
    </FacetPopover>
  )
}

/**
 * The Assets facet's options: search, asset-type tabs, heading with Clear, and checkbox rows. Its pill's panel shows
 * it, and the Assets section of the phone sheet (M13), where the heading comes first as the section's title.
 */
function AssetBody({
  options,
  selected,
  counts,
  onChange,
  query,
  onQueryChange,
  tab,
  onTabChange,
  inputRef,
  inSheet = false,
  listScrolls = !inSheet,
}: {
  options: ReadonlyArray<AssetOption>
  selected: readonly string[]
  counts: Map<string, number>
  onChange: FacetChange
  query: string
  onQueryChange: (value: string) => void
  tab: AssetTabId
  onTabChange: (tab: AssetTabId) => void
  inputRef: React.MutableRefObject<HTMLInputElement | null>
  inSheet?: boolean
  /** Only the options scroll, under the search and tabs (the pill's panel, and the Assets-only phone sheet). */
  listScrolls?: boolean
}) {
  const { t } = useTranslation()
  const tabs = ASSET_TABS.filter((entry) => entry.id === "all" || options.some((option) => option.tab === entry.id))
  const visible = options.filter(
    (option) => (tab === "all" || option.tab === tab) && matchesQuery(query, option.name, option.symbol),
  )
  const selectedKeys = new Set(selected.map((symbol) => symbol.toUpperCase()))
  // One market per asset (Lend) makes every count a "1": noise, so only show counts that vary.
  const showCounts = options.some((option) => (counts.get(option.symbol.toUpperCase()) ?? 0) > 1)
  const toggle = (symbol: string) => {
    const key = symbol.toUpperCase()
    onChange((current) =>
      current.some((value) => value.toUpperCase() === key)
        ? current.filter((value) => value.toUpperCase() !== key)
        : [...current, symbol],
    )
  }
  const heading = <SectionHeader label={t("Assets")} canClear={selected.length > 0} onClear={() => onChange(() => [])} />
  const underline = useSlidingIndicator<HTMLDivElement>(tab)

  return (
    <>
      {inSheet ? heading : null}
      <PanelSearch value={query} onChange={onQueryChange} placeholder={t("Search assets")} inputRef={inputRef} />
      <div
        ref={underline.containerRef}
        role="tablist"
        aria-label={t("Asset type")}
        className={cn(
          "relative flex shrink-0 items-end gap-3.5 overflow-x-auto border-b px-3.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
          MENU_DIVIDER,
        )}
      >
        {/* The active tab's line slides from tab to tab. */}
        <span
          aria-hidden
          className="sliding-indicator !top-auto bottom-0 border-b border-brand"
          data-instant={underline.instant || undefined}
          style={underline.box ? { transform: `translateX(${underline.box.x}px)`, width: underline.box.w } : { opacity: 0 }}
        />
        {tabs.map((entry) => {
          const active = entry.id === tab
          return (
            <button
              key={entry.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onTabChange(entry.id)}
              className={cn(
                "relative shrink-0 whitespace-nowrap pb-2 pt-2.5 text-[13px] transition-colors",
                active ? "text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t(entry.label)}
            </button>
          )
        })}
      </div>
      {inSheet ? null : heading}
      <div className={listScrolls ? PANEL_LIST_CLASS : SHEET_LIST_CLASS} data-filter-options="assets">
        {visible.length === 0 ? <EmptyMatches /> : null}
        {visible.map((option, index) => (
          <OptionRow
            key={option.symbol}
            index={index}
            checked={selectedKeys.has(option.symbol.toUpperCase())}
            onToggle={() => toggle(option.symbol)}
            leading={<TokenIcon symbol={option.symbol} pixelSize={20} />}
            label={option.name}
            secondary={
              option.name.toUpperCase() === option.symbol.toUpperCase()
                ? undefined
                : formatTokenDisplaySymbol(option.symbol)
            }
            count={counts.get(option.symbol.toUpperCase()) ?? 0}
            showCount={showCounts}
          />
        ))}
      </div>
    </>
  )
}

function AssetFacet({
  options,
  selected,
  counts,
  onChange,
  trigger,
}: {
  options: ReadonlyArray<AssetOption>
  selected: readonly string[]
  counts: Map<string, number>
  onChange: FacetChange
  trigger: (open: boolean) => ReactNode
}) {
  const [query, setQuery] = useState("")
  const [tab, setTab] = useState<AssetTabId>("all")

  return (
    <FacetPopover
      facet="assets"
      trigger={trigger}
      panelWidth={324}
      rowCount={options.length + 1}
      selectedCount={selected.length}
      onClearFacet={() => onChange(() => [])}
    >
      {(inputRef) => (
        <AssetBody
          options={options}
          selected={selected}
          counts={counts}
          onChange={onChange}
          query={query}
          onQueryChange={setQuery}
          tab={tab}
          onTabChange={setTab}
          inputRef={inputRef}
        />
      )}
    </FacetPopover>
  )
}

/**
 * Phones' filters (M13): below sm the filter row is the search, How it works and one Filters button, which opens this
 * bottom sheet (the shared dialog, a bottom sheet on phones). Choices apply as they are made, as in the pills' panels;
 * Done closes it. On Lend, Borrow and Loop the sheet holds Assets alone, its search and tabs pinned over the scrolling
 * list (F29, Josue 23 Dec: the network and Markets lists add nothing there); the Activity page keeps every section.
 */
function FiltersSheet({
  open,
  onOpenChange,
  marketOptions,
  assetOptions,
  value,
  counts,
  onMarketsChange,
  onAssetsChange,
  chainOptions,
  chainCounts,
  onChainsChange,
  facets,
  marketsTitle = "Markets",
}: {
  /** The Markets facet's English heading (the Activity page lists actions there). */
  marketsTitle?: string
  open: boolean
  onOpenChange: (open: boolean) => void
  marketOptions: ReadonlyArray<FilterOption>
  assetOptions: ReadonlyArray<AssetOption>
  value: MarketFilterState
  counts: { markets: Map<string, number>; assets: Map<string, number> }
  onMarketsChange: FacetChange
  onAssetsChange: FacetChange
  /** The network picker, first in the sheet (phones have no chain pill). */
  chainOptions: ReadonlyArray<FilterOption>
  chainCounts: Map<string, number>
  onChainsChange: FacetChange
  /** "assets": the Assets list alone, its search and tabs pinned; "all": network, Markets and Assets in one scroll. */
  facets: "assets" | "all"
}) {
  const { t } = useTranslation()
  const [assetQuery, setAssetQuery] = useState("")
  const [assetTab, setAssetTab] = useState<AssetTabId>("all")
  const assetInputRef = useRef<HTMLInputElement | null>(null)
  const assets = (listScrolls: boolean) => (
    <AssetBody
      options={assetOptions}
      selected={value.assets}
      counts={counts.assets}
      onChange={onAssetsChange}
      query={assetQuery}
      onQueryChange={setAssetQuery}
      tab={assetTab}
      onTabChange={setAssetTab}
      inputRef={assetInputRef}
      inSheet
      listScrolls={listScrolls}
    />
  )

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-describedby={undefined}
        // The app's one sheet: grabber only, no title row or ×; the lists scroll inside it, Done stays put.
        className="flex flex-col gap-0 bg-background p-0 sm:max-w-[420px] sm:p-0 md:max-h-[min(86dvh,calc(100dvh-2.75rem))]"
        data-testid="market-filters-sheet"
        data-sheet-facets={facets}
      >
        <DialogTitle className="sr-only">{t("Filters")}</DialogTitle>
        {facets === "assets" ? (
          // The heading, search and tabs stay put; only the asset list scrolls under them.
          assets(true)
        ) : (
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-0 pb-2">
          {chainOptions.length > 0 ? (
            <div className="mb-1 border-b border-border dark:border-white/[0.07]">
              <OptionListBody
                facet="chains"
                heading={t("Network")}
                options={chainOptions}
                selected={value.chains}
                counts={chainCounts}
                onChange={onChainsChange}
                inSheet
              />
            </div>
          ) : null}
          <OptionListBody
            facet="markets"
            heading={t(marketsTitle)}
            options={marketOptions}
            selected={value.markets}
            counts={counts.markets}
            onChange={onMarketsChange}
            inSheet
          />
          <div className="mt-1 border-t border-border dark:border-white/[0.07]">{assets(false)}</div>
        </div>
        )}
        <div className="shrink-0 border-t border-border px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 dark:border-white/[0.07]">
          <Button type="button" variant="brand" size="compact" onClick={() => onOpenChange(false)}>
            {t("Done")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ----- Bar -----------------------------------------------------------------------------------

/**
 * Below md the pill rail bleeds through the page's 12px gutter and keeps it as inner padding, so the pills scroll to
 * the screen's edges and the first one still lines up with the content at rest. Its edge fade is `RAIL_FADE_CLASS`,
 * which follows the scroll position (the shared rail's static fade also faded the end of a row already scrolled to).
 */
const FILTER_RAIL_BLEED_CLASS = "max-md:-mx-3 max-md:px-3 max-md:scroll-px-3 max-md:overscroll-x-contain"

/**
 * Below sm the row is the chain pill and one Filters button (M13): its third pill was cut at a phone's edge. The
 * Markets and Assets pills hide there (by their `data-facet`, on the static and the loaded pill alike) and open from
 * the Filters sheet instead. Literal for Tailwind.
 */
const PHONE_HIDDEN_PILLS_CLASS = "max-sm:[&>[data-facet=markets]]:hidden max-sm:[&>[data-facet=assets]]:hidden"

function PageSearch({
  value,
  onChange,
  placeholder,
  className,
}: {
  value: string
  onChange: (value: string) => void
  placeholder: string
  className?: string
}) {
  const { t } = useTranslation()
  // As tall as the pills beside it, on phones and desktop (Josue, 24 Dec 2026).
  // The words just cleared: they dissolve, one after another, where they were typed.
  const [cleared, setCleared] = useState<string | null>(null)
  const clear = () => {
    setCleared(value)
    onChange("")
    window.setTimeout(() => setCleared(null), 520)
  }
  return (
    <label
      className={cn(
        "group/search flex h-9 items-center sm:h-8 gap-2.5 rounded-full border px-3.5 text-muted-foreground transition-[border-color,box-shadow,background-color] duration-200",
        "border-border bg-card focus-within:border-brand/50 focus-within:shadow-[0_0_0_4px_hsl(var(--brand)/0.12)] dark:border-white/[0.07] dark:bg-transparent dark:focus-within:border-brand/50",
        className,
      )}
    >
      <SearchIcon className="size-4 text-muted-foreground/80 transition-[color,transform] duration-300 ease-[var(--ease-spring)] group-focus-within/search:-rotate-12 group-focus-within/search:scale-110 group-focus-within/search:text-brand" />
      <span className="relative flex min-w-0 flex-1">
        <input
          aria-label={placeholder}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={cleared ? "" : placeholder}
          className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground/70 dark:text-white"
        />
        {cleared && !value ? (
          <span aria-hidden className="pointer-events-none absolute inset-0 flex items-center gap-[0.28em] overflow-hidden whitespace-pre text-[13px] text-foreground dark:text-white">
            {cleared.split(/\s+/).filter(Boolean).map((word, index) => (
              <span key={index} className="word-dissolve" style={{ ["--i" as string]: index }}>
                {word}
              </span>
            ))}
          </span>
        ) : null}
      </span>
      {value ? (
        <button
          type="button"
          aria-label={t("Clear search")}
          onClick={clear}
          className="count-pop inline-flex size-6 shrink-0 items-center justify-center rounded-full hover:bg-hover hover:text-foreground"
        >
          <CloseIcon className="size-3.5" />
        </button>
      ) : null}
    </label>
  )
}

export type MarketFiltersBarProps = {
  /** Every row on the page, reduced to its facets (drives the per-option counts). */
  items: readonly FilterableItem[]
  value: MarketFilterState
  onChange: Dispatch<SetStateAction<MarketFilterState>>
  marketOptions: ReadonlyArray<FilterOption>
  assetOptions: ReadonlyArray<AssetOption>
  search: string
  onSearchChange: (value: string) => void
  searchPlaceholder: string
  /** Shown beside the search (the page's "How it works"): before it from sm up, between it and Filters on phones. */
  trailing?: ReactNode
  className?: string
  /** Hide the chain pill and the sheet's network list (a feed whose rows carry no chain). */
  showChains?: boolean
  /** The Markets facet's English title, search placeholder included ("Actions" on the Activity page). */
  marketsTitle?: string
  /** The phone sheet's sections: Assets alone (Lend, Borrow, Loop), or network, Markets and Assets (Activity). */
  sheetFacets?: "assets" | "all"
}

/**
 * Lend / Borrow filter row: [All Chains] | [Markets] [Assets] … [search]. A chain has one Hub, so the chain
 * filter covers Hubs.
 * Each pill opens a searchable multi-select panel (portaled, so the horizontally scrolling
 * mobile rail can't clip it). A pill with a selection reads "Markets (2)" and gains an ×.
 */
export function MarketFiltersBar({
  items,
  value,
  onChange,
  marketOptions,
  assetOptions,
  search,
  onSearchChange,
  searchPlaceholder,
  trailing,
  className,
  showChains = true,
  marketsTitle = FACET_TITLES.markets,
  sheetFacets = "assets",
}: MarketFiltersBarProps) {
  const { t } = useTranslation()
  const label = useLabel()
  const set = (facet: FacetId) => (update: (current: readonly string[]) => string[]) =>
    onChange((current) => ({ ...current, [facet]: update(current[facet]) }))

  const counts = useMemo(
    () => ({
      chains: facetCounts(items, value, "chains"),
      markets: facetCounts(items, value, "markets"),
      assets: facetCounts(items, value, "assets"),
    }),
    [items, value],
  )

  // Each network mode lists its own chain: a chain mode its network (Ethereum Sepolia, Base Sepolia,
  // Anvil); Sandbox its catalog's chains (Ethereum, Base and Solana).
  const networkMode = useNetworkMode()
  const modeChain = networkMode ? (networkModeFor(networkMode).chainKey ?? "ethereum") : null
  const enabled: readonly ChainId[] =
    networkMode === "sandbox" ? SANDBOX_CHAINS : modeChain ? [modeChain] : enabledChainKeys()
  // A chain no row lists ("Base 0", "Solana 0") is hidden, unless it is selected or nothing loaded yet.
  const listedChains = new Set(items.flatMap((item) => item.chains))
  const chainOptions = CHAIN_OPTIONS.filter(
    (chain) =>
      enabled.includes(chain.id) &&
      (items.length === 0 || listedChains.has(chain.id) || value.chains.includes(chain.id)),
  ).map((chain) => ({
    ...chain,
    label:
      networkMode && networkMode !== "sandbox"
        ? networkModeFor(networkMode).label
        : networkMode === "sandbox" || chain.id === "solana"
          ? chain.label
          : walletChainName(chain.id),
  }))
  const selectedChains = chainOptions.filter((chain) => value.chains.includes(chain.id))
  const facetTrigger = (facet: Exclude<FacetId, "chains">) => () => (
    <>
      {value[facet].length > 0 ? (
        <>
          <span aria-hidden className="whitespace-nowrap">
            {t(facet === "markets" ? marketsTitle : FACET_TITLES[facet])}
          </span>
          <span className="sr-only">{`${t(facet === "markets" ? marketsTitle : FACET_TITLES[facet])} (${value[facet].length})`}</span>
        </>
      ) : (
        <span className="whitespace-nowrap">{t(facet === "markets" ? marketsTitle : FACET_TITLES[facet])}</span>
      )}
      {value[facet].length > 0 ? (
        // The count as a small cyan badge that pops each time it changes.
        <span
          aria-hidden
          key={value[facet].length}
          className="count-pop -mx-0.5 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-brand px-1 text-[11px] font-semibold tabular-nums text-white"
        >
          {value[facet].length}
        </span>
      ) : null}
      <MenuChevron className="-mr-0.5 text-foreground/60 dark:text-white/60" />
    </>
  )

  const chainTrigger = () => (
    <>
      {selectedChains.length === 1 ? (
        <OptionIcon option={selectedChains[0]} size={20} />
      ) : (
        <ChainCluster chains={selectedChains.length > 1 ? selectedChains : chainOptions} />
      )}
      <span className="whitespace-nowrap">
        {selectedChains.length === 0
          ? chainOptions.length === 1 ? label(chainOptions[0]) : t("All Chains")
          : selectedChains.length === 1
            ? label(selectedChains[0])
            : `${t("Chains")} (${selectedChains.length})`}
      </span>
      <MenuChevron className="-mr-0.5 text-foreground/60 dark:text-white/60" />
    </>
  )

  const anyActive = activeFilterCount(value) > 0
  const rail = useRailFade<HTMLDivElement>()
  // Phones (M13): the Markets and Assets choices behind one Filters button, its label counting them.
  const [sheetOpen, setSheetOpen] = useState(false)

  const pills = (
    <>
      {showChains ? (
        <>
      <OptionListFacet
        facet="chains"
        heading={t("Filter by")}
        searchPlaceholder={t("Search chains")}
        options={chainOptions}
        selected={value.chains}
        counts={counts.chains}
        onChange={set("chains")}
        trigger={chainTrigger}
      />
      <span aria-hidden="true" className="h-5 w-px shrink-0 bg-border dark:bg-white/10" />
        </>
      ) : null}
      <OptionListFacet
        facet="markets"
        heading={t(marketsTitle)}
        searchPlaceholder={marketsTitle === FACET_TITLES.markets ? t("Search markets") : t("Search actions")}
        options={marketOptions}
        selected={value.markets}
        counts={counts.markets}
        onChange={set("markets")}
        trigger={facetTrigger("markets")}
      />
      <AssetFacet
        options={assetOptions}
        selected={value.assets}
        counts={counts.assets}
        onChange={set("assets")}
        trigger={facetTrigger("assets")}
      />
      {anyActive ? (
        <button
          type="button"
          onClick={() => onChange(EMPTY_MARKET_FILTERS)}
          // Phones clear from the sheet's Markets and Assets headings and the chain panel instead.
          className="ml-1 shrink-0 whitespace-nowrap rounded-full px-2 py-1 text-[14px] font-medium text-muted-foreground transition-colors hover:text-foreground max-sm:hidden dark:hover:text-white"
        >
          {t("Clear all")}
        </button>
      ) : null}
    </>
  )

  return (
    // One render for every width: phones show the search and a Filters button; from sm up it is one line, the pills
    // left and How it works + the search right, the search taking only the room left (Josue, 22 Dec: never two rows).
    <div
      className={cn("flex w-full flex-col gap-3 sm:flex-row sm:items-center", className)}
      data-testid="market-filters"
    >
      {/* Below lg the pills stay on one line, whole, and scroll sideways (edge to edge of a phone's screen); each
          edge with more pills past it fades, so a cut pill never reads as the end of the row (M2). The same room above
          and below them, so they sit level with the search. */}
      <div
        ref={rail.ref}
        data-fade={rail.fade}
        className={cn(
          "flex min-w-0 flex-1 items-center gap-2 overflow-x-auto py-0.5 max-sm:hidden sm:flex-none lg:flex-1 [scrollbar-width:none] md:gap-2.5 lg:flex-wrap lg:overflow-visible lg:py-0 [&::-webkit-scrollbar]:hidden",
          FILTER_RAIL_BLEED_CLASS,
          PHONE_HIDDEN_PILLS_CLASS,
          RAIL_FADE_CLASS.lg,
        )}
        data-testid="market-filters-rail"
      >
        {pills}
      </div>
      <FiltersSheet
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        marketOptions={marketOptions}
        assetOptions={assetOptions}
        value={value}
        counts={counts}
        onMarketsChange={set("markets")}
        onAssetsChange={set("assets")}
        chainOptions={showChains ? chainOptions : []}
        marketsTitle={marketsTitle}
        chainCounts={counts.chains}
        onChainsChange={set("chains")}
        facets={sheetFacets}
      />
      <div
        className="order-first flex w-full items-center gap-2 sm:order-none sm:w-auto sm:min-w-0 sm:flex-1 sm:justify-end lg:flex-none lg:shrink-0"
        data-testid="market-filters-search-row"
      >
        {trailing ? <span className="contents">{trailing}</span> : null}
        <PageSearch
          value={search}
          onChange={onSearchChange}
          placeholder={searchPlaceholder}
          // Phones: the search first, then How it works and Filters (F29, Josue 23 Dec); from sm How it works leads.
          className="w-full min-w-0 max-sm:order-first sm:max-w-[260px] lg:w-[260px] xl:w-[300px] xl:max-w-[300px]"
        />
        {/* Phones: one row, the search, How it works and this toggle, which opens the filters sheet. */}
        <button
          type="button"
          aria-haspopup="dialog"
          aria-expanded={sheetOpen}
          aria-label={anyActive ? `${t("Filters")} (${activeFilterCount(value)})` : t("Filters")}
          onClick={() => setSheetOpen(true)}
          className={cn(
            PILL_BASE,
            "relative size-9 shrink-0 justify-center px-0 outline-none focus-visible:ring-2 focus-visible:ring-ring sm:hidden",
            sheetOpen && PILL_OPEN,
          )}
          data-testid="market-filters-toggle"
        >
          <SlidersHorizontal aria-hidden className="size-[18px] text-foreground/80 dark:text-white/80" />
          {anyActive ? (
            <span aria-hidden className="absolute right-1 top-1 size-2 rounded-full bg-brand ring-2 ring-background" />
          ) : null}
        </button>
      </div>
    </div>
  )
}

/** Empty result for a filtered market list, with a one-click reset of every filter and the search. */
export function MarketFiltersEmptyState({ message, onClear }: { message: string; onClear?: () => void }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col items-center gap-3 rounded-radius-md bg-card px-6 py-10 text-center text-[14px] text-muted-foreground">
      <p>{message}</p>
      {onClear ? (
        <button
          type="button"
          onClick={onClear}
          className="rounded-full border border-border px-4 py-1.5 text-[14px] font-medium text-foreground transition-colors hover:bg-surface-hover dark:border-white/10 dark:text-white dark:hover:bg-white/[0.06]"
        >
          {t("Clear filters")}
        </button>
      ) : null}
    </div>
  )
}

import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { AssetCell, AssetPairIcons } from "@/app/components/asset-cell"
import {
  ASSET_CELL_CAPTION_CLASS,
  ASSET_CELL_GAP_CLASS,
  ASSET_CELL_NAME_CLASS,
  ASSET_ICON_CLASS,
  ASSET_ICON_PX,
  ASSET_PAIR_OVERLAP_CLASS,
  HERO_FIGURE_CLASS,
  HERO_LABEL_CLASS,
  LIST_CAPTION_CLASS,
  LIST_TEXT_CLASS,
  PAGE_TITLE_CLASS,
  RAIL_TITLE_CLASS,
  SECTION_COUNT_CLASS,
  SECTION_TITLE_CLASS,
  STAT_LABEL_CLASS,
  STAT_VALUE_CLASS,
  TAB_CLASS,
  TAB_LIST_CLASS,
  TABLE_CAPTION_CLASS,
  TABLE_CELL_CLASS,
  TABLE_HEADER_ROW_CLASS,
  TABLE_ROW_CLASS,
  VALUE_PRIMARY_CLASS,
  VALUE_SECONDARY_CLASS,
  statValueSizeClass,
} from "@/app/lib/ui/type-scale"
import {
  TABLE_BODY_ROW,
  TABLE_CELL_INDEX,
  TABLE_CELL_PADDING,
  TABLE_CELL_PRIMARY,
  TABLE_CELL_SECONDARY,
  TABLE_HEADER_CELL,
  TABLE_HEADER_ROW,
} from "@/app/lib/ui/table-row-hover"

const words = (value: string) => value.split(" ")

// DS1: one type scale, from the Rewards page, for every page; and one table format.
describe("the app's type scale", () => {
  it("titles a page at Rewards' size: 22px, 24px from md, medium, in the foreground colour", () => {
    expect(PAGE_TITLE_CLASS).toBe(
      "text-[22px] font-medium leading-none tracking-[-0.01em] text-foreground md:text-[24px]",
    )
  })

  // C22 (Josue, 7 Dec 2026): 17px, 18px from md, normal weight, foreground: a notch over the 15/16px paragraphs.
  it("titles a section at 17/18px regular, a notch over the body text (C22) over a 13px muted count, as Rewards' Getting Started", () => {
    expect(SECTION_TITLE_CLASS).toBe("text-[17px] font-normal text-foreground md:text-[18px]")
    // UX22 (Josue, 5 Dec): the Portfolio rail's titles (Hot markets, Activity) read as For you does, no longer gray.
    expect(RAIL_TITLE_CLASS).toBe(SECTION_TITLE_CLASS)
    expect(words(SECTION_COUNT_CLASS)).toEqual(expect.arrayContaining(["mt-1", "text-[13px]", "text-muted-foreground"]))
  })

  it("draws tabs at the section title's 17/18px regular on Rewards' strip", () => {
    expect(words(TAB_CLASS)).toEqual(expect.arrayContaining(["text-[17px]", "md:text-[18px]", "font-normal"]))
    expect(words(TAB_LIST_CLASS)).toEqual(expect.arrayContaining(["gap-6", "sm:gap-7"]))
  })

  it("has one hero figure size and one stat size, and nothing larger", () => {
    expect(HERO_FIGURE_CLASS).toBe("text-[26px] font-normal tracking-[-0.02em] md:text-[30px]")
    expect(HERO_LABEL_CLASS).toContain("text-muted-foreground")
    expect(STAT_VALUE_CLASS).toContain("font-normal")
    expect(statValueSizeClass("$1.2M")).toBe("text-[20px]")
    expect(STAT_LABEL_CLASS).toBe("text-[12px] text-muted-foreground")
  })

  it("draws primary values in the foreground colour and secondary values muted", () => {
    expect(VALUE_PRIMARY_CLASS).toBe("text-foreground")
    expect(VALUE_SECONDARY_CLASS).toBe("text-muted-foreground")
    expect(TABLE_CELL_CLASS).toContain("text-foreground")
    expect(TABLE_CAPTION_CLASS).toContain("text-muted-foreground")
  })
})

describe("the one table format", () => {
  // The Loop markets table is the size every table takes.
  it("draws every table at one size: 34px strip of 13px labels, 66px rows, 15px over 13px", () => {
    expect(words(TABLE_HEADER_ROW)).toEqual(
      expect.arrayContaining(["h-[34px]", "[&>th]:h-[34px]", "[&>th]:py-1.5", "[&>th]:text-[13px]", "[&>th:first-child]:rounded-l-lg"]),
    )
    expect(TABLE_HEADER_CELL).toContain("text-[13px]")
    expect(TABLE_BODY_ROW).toBe("h-[66px]")
    expect(TABLE_CELL_PADDING).toContain("py-2")
    expect(TABLE_CELL_PRIMARY).toContain("text-[15px]")
    expect(TABLE_CELL_SECONDARY).toContain("text-[13px]")
    expect(TABLE_CELL_SECONDARY).toContain("text-muted-foreground")
    expect(TABLE_CELL_INDEX).toContain("text-[15px]")
  })

  it("gives the type scale's tables the same tokens as the market tables", () => {
    expect(TABLE_HEADER_ROW_CLASS).toBe(TABLE_HEADER_ROW)
    expect(TABLE_ROW_CLASS).toBe(TABLE_BODY_ROW)
    expect(TABLE_CELL_CLASS).toContain("text-[15px]")
    expect(TABLE_CAPTION_CLASS).toContain("text-[13px]")
  })

  it("keeps lists and cards that are not tables at 13px over 12px", () => {
    expect(LIST_TEXT_CLASS).toContain("text-[13px]")
    expect(LIST_CAPTION_CLASS).toContain("text-[12px]")
    expect(LIST_CAPTION_CLASS).toContain("text-muted-foreground")
  })

  it("sizes the asset icon at 32px, 12px from its text, with a pair overlapping by 8px", () => {
    expect(ASSET_ICON_PX).toBe(32)
    expect(ASSET_ICON_CLASS).toBe("size-8")
    expect(ASSET_CELL_GAP_CLASS).toBe("gap-3")
    expect(ASSET_PAIR_OVERLAP_CLASS).toBe("-ml-2")
  })

  it("draws an asset cell as the icon, then the name in the foreground over a muted caption", () => {
    render(<AssetCell icon={<span data-testid="icon" />} name="USD Coin" caption="USDC" />)
    expect(screen.getByTestId("icon")).toBeInTheDocument()
    expect(screen.getByText("USD Coin").className).toBe(ASSET_CELL_NAME_CLASS)
    expect(screen.getByText("USD Coin").className).toContain("text-[15px]")
    expect(screen.getByText("USDC").className).toBe(ASSET_CELL_CAPTION_CLASS)
    expect(screen.getByText("USDC").className).toContain("text-[13px]")
  })

  it("leaves the caption out when there is none, and overlaps a pair's second icon", () => {
    const { container } = render(
      <AssetCell
        icon={<AssetPairIcons first={<span data-testid="a" />} second={<span data-testid="b" />} />}
        name="WETH / USDC"
      />,
    )
    expect(container.querySelectorAll('[class*="text-[13px]"]')).toHaveLength(0)
    expect(screen.getByTestId("b").parentElement?.className).toContain(ASSET_PAIR_OVERLAP_CLASS)
  })
})

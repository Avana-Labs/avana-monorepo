/**
 * Shared surfaces for every action panel (detail sidebars, the homepage card, swap and the full /actions/* pages),
 * modelled on Uniswap's swap panel: the field being typed in is a page-colored card with a 1px hairline, every other
 * box (the second field, summaries, metrics) is a neutral fill with no border, all on one 20px radius.
 *
 * The sidebar and the full action page are the same design at two sizes: ActionPageShell marks its root
 * `group/action` with `data-density`, and the padding below grows on the full page (`density="default"`).
 */

export const ACTION_FIELD_RADIUS_CLASS = "rounded-radius-xl"

export const ACTION_FIELD_SURFACE_CLASS =
  "rounded-radius-xl px-4 py-3 group-data-[density=default]/action:px-5 group-data-[density=default]/action:py-4"

export const ACTION_FIELD_STACK_CLASS = "flex flex-col gap-2"

/**
 * An uncarded block of a panel (a slider, a summary, the wallet steps, the status line): a card's horizontal padding
 * at each density with no fill or border, so its text lines up with the text inside the cards above it (L9).
 */
export const ACTION_INSET_CLASS = "px-4 group-data-[density=default]/action:px-5"

/** The first input of a panel (the amount being entered): page-colored, 1px border. */
export const ACTION_PRIMARY_SURFACE_CLASS = "border border-border bg-field-top"

/** Secondary boxes (the second input, summaries, metrics, notices): neutral fill, no border. */
export const ACTION_SECONDARY_SURFACE_CLASS = "bg-field-bottom"

import { ActionIcon, hasActionIcon } from "@/app/components/action-icon"

/**
 * The inside of a list table row's button (the Earn, Borrow, Loop and Portfolio lists), as a compact split button:
 * the label, a thin divider, then the action's icon. Each caller keeps its own Button (look, size, width, link,
 * click) and only puts this inside it.
 *
 * - The divider is 1px wide and 14px tall in the text colour at 30%, with 14px on either side; the icon is 14px.
 * - Both are hidden from assistive tech, so the button is named by its label alone.
 * - `action` is the action's English name in ActionIcon ("deposit", "borrow", "pledge"...), never the translated
 *   label. An action with no icon there keeps its label alone, with no divider.
 */
export function RowActionContent({ label, action }: { label: string; action: string }) {
  if (!hasActionIcon(action)) return <>{label}</>
  return (
    <span className="inline-flex items-center gap-3.5" data-row-action="">
      <span>{label}</span>
      <span aria-hidden="true" data-row-action-divider="" className="h-3.5 w-px shrink-0 bg-current opacity-30" />
      <ActionIcon label={action} className="size-3.5 shrink-0" />
    </span>
  )
}

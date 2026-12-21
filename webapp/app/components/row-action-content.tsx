import { ActionIcon, hasActionIcon } from "@/app/components/action-icon"

/**
 * The inside of a list table row's button (the Earn, Borrow, Loop and Portfolio lists), as Aave's row buttons: the
 * action's icon in front of its label. Each caller keeps its own Button (look, size, width, link, click) and only
 * puts this inside it; the row's other actions sit in the "more" menu beside it (RowMoreMenu).
 *
 * - The icon is 14px, 6px before the label, hidden from assistive tech, so the button is named by its label alone.
 * - `action` is the action's English name in ActionIcon ("deposit", "borrow", "pledge"...), never the translated
 *   label. An action with no icon there keeps its label alone.
 */
export function RowActionContent({ label, action }: { label: string; action: string }) {
  if (!hasActionIcon(action)) return <>{label}</>
  return (
    <span className="inline-flex items-center gap-1.5" data-row-action="">
      <ActionIcon label={action} className="size-3.5 shrink-0" />
      <span>{label}</span>
    </span>
  )
}

import { FitLine } from "@/app/lib/ui/fit-line"
import { ActionIcon, hasActionIcon } from "@/app/components/action-icon"

/** Each caller keeps its own Button (look, size, width, link, click) and only puts this inside it; the row's other actions sit in the "more" menu beside it (RowMoreMenu). - The icon is 14px, 6px before the label, hidden from assistive tech, so the button is named by its label alone. - `action` is the action's English name in ActionIcon ("deposit", "borrow", "pledge"...), never the translated label. */
export function RowActionContent({ label, action }: { label: string; action: string }) {
  if (!hasActionIcon(action)) return <>{label}</>
  return (
    // A long translated word ("Verpfänden") is drawn smaller rather than push the button past its column.
    <span className="inline-flex min-w-0 max-w-full items-center gap-1.5" data-row-action="">
      <ActionIcon label={action} className="size-3.5 shrink-0" />
      <FitLine className="min-w-0">{label}</FitLine>
    </span>
  )
}

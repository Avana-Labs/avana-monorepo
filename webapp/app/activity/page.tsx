import { redirect } from "next/navigation"
import { ACTIVITY_HREF } from "@/app/lib/activity/activity-href"

/** The wallet's whole history moved into the Portfolio's Activity tab: a saved or typed /activity opens it there. */
export default function ActivityPage(): never {
  redirect(ACTIVITY_HREF)
}

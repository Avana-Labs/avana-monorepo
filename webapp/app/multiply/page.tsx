import { redirect } from "next/navigation"

/** Preserves links to the previous product name. */
export default function FormerMultiplyPage() {
  redirect("/loop")
}

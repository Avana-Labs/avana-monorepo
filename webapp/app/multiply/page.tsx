import { permanentRedirect } from "next/navigation"

/** Keeps links to the former discovery page usable under its new product name. */
export default function FormerMultiplyPage() {
  permanentRedirect("/liquidity-pools")
}

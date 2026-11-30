import { cookies } from "next/headers"
import { redirect } from "next/navigation"
import { readActiveSiweSession } from "@/app/lib/siwe/session-store"

/** Returning users open their Home portfolio; guests start at the public Borrow catalog. */
export default async function LandingPage() {
  const jar = await cookies()
  const session = await readActiveSiweSession(jar.get("avana_siwe")?.value)
  redirect(session ? "/dashboard" : "/borrow")
}

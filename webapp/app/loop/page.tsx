import type { Metadata } from "next"

export const metadata: Metadata = {
  title: "Loop",
  robots: { index: false },
}

export default function LoopPage() {
  return (
    <main className="container mx-auto px-4 py-8">
      <h1 className="sr-only">Loop</h1>
    </main>
  )
}

"use client"

import { lazy, type ReactNode } from "react"

/**
 * The Sandbox's Umbrella provider, split out of the Umbrella page's bundle. A client component that the server page
 * imports ships with every visit, rendered or not, and this one brings the Sandbox's sessions and engines (QA F-046:
 * /umbrella was 580 KiB gzip, its largest chunk never run on a chain network). Loaded only when a Sandbox request
 * renders it; server-rendered, so the page hydrates in place once the chunk arrives. React.lazy, not next/dynamic,
 * which writes a preload for files the page never runs (`product-runtime-providers.tsx`).
 */
const LazySandboxUmbrellaProvider = lazy(() =>
  import("@/app/lib/sandbox-mode/umbrella-provider").then((mod) => ({ default: mod.SandboxUmbrellaProvider })),
)

// A function, not the lazy object itself: a server page cannot render a lazy through a client reference.
export function SandboxUmbrellaBoundary({ children }: { children: ReactNode }) {
  return <LazySandboxUmbrellaProvider>{children}</LazySandboxUmbrellaProvider>
}

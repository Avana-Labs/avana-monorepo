"use client"

import { lazy, type ReactNode } from "react"

/** A client component that the server page imports ships with every visit, rendered or not, and this one brings the Sandbox's sessions and engines (/umbrella was 580 KiB gzip, its largest chunk never run on a chain network). */
const LazySandboxUmbrellaProvider = lazy(() =>
  import("@/app/lib/sandbox-mode/umbrella-provider").then((mod) => ({ default: mod.SandboxUmbrellaProvider })),
)

export function SandboxUmbrellaBoundary({ children }: { children: ReactNode }) {
  return <LazySandboxUmbrellaProvider>{children}</LazySandboxUmbrellaProvider>
}

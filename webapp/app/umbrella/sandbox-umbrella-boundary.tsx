"use client"

import dynamic from "next/dynamic"

/**
 * The Sandbox's Umbrella provider, split out of the Umbrella page's bundle. A client component that the server page
 * imports ships with every visit, rendered or not, and this one brings the Sandbox's sessions and engines (QA F-046:
 * /umbrella was 580 KiB gzip, its largest chunk never run on a chain network). Loaded only when a Sandbox request
 * renders it; server-rendered, so the page hydrates in place once the chunk arrives.
 */
export const SandboxUmbrellaBoundary = dynamic(() =>
  import("@/app/lib/sandbox-mode/umbrella-provider").then((mod) => mod.SandboxUmbrellaProvider),
)

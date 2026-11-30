"use client"

import dynamic from "next/dynamic"

/** The onboarding gate mounts Dashboard content only when the wallet is ready. */
export const DashboardContent = dynamic(() =>
  import("./dashboard-page-client").then((module) => module.DashboardPageClient),
)

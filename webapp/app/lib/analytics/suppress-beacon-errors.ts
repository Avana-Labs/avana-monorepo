export function isAnalyticsBeaconRejection(reason: unknown): boolean {
  const message =
    reason instanceof Error
      ? `${reason.name}: ${reason.message}`
      : typeof reason === "string"
        ? reason
        : String((reason as { message?: unknown } | null)?.message ?? reason ?? "")

  if (!/failed to fetch|networkerror|load failed/i.test(message)) return false

  return /analytics sdk|analyticssdkapierror|_vercel\/insights|@vercel\/analytics|speed[- ]?insights/i.test(message)
}

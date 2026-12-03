const RETRY_DELAYS_MS = [400, 1_200, 3_600]

/** Retries transient recording failures. Convex deduplicates by wallet, chain and hash. */
export async function retryIntentRecording<T>(record: () => Promise<T>): Promise<T> {
  for (const delay of RETRY_DELAYS_MS) {
    try {
      return await record()
    } catch (error) {
      if (!(error instanceof Error) || !/too many (?:system operations|concurrent requests)|fetch failed|failed to fetch|networkerror|AuthProviderDiscoveryFailed/i.test(error.message)) throw error
    }
    await new Promise<void>((resolve) => setTimeout(resolve, delay + Math.random() * delay))
  }
  return record()
}

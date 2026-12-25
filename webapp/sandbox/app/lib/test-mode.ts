/** Local Lighthouse route audit opt-in: the Sandbox's live price stream stays off while it is set. */
export function isLighthouseAuditMode(): boolean {
  return process.env.NEXT_PUBLIC_LIGHTHOUSE_AUDIT_MODE === "1"
}

import "server-only"
import { snapshotClient, type SnapshotClient } from "@sandbox/app/lib/sandbox-data/snapshot-resolver"

/** Public market metadata for server rendering, served from the static market snapshot. */
export const publicConvexClient = (): SnapshotClient | null => snapshotClient

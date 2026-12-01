/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Document and id types for the in-browser sandbox engine. The ported handlers were written
 * against per-table generated types; the engine keeps them structurally open instead.
 */

/** Document id, encoded as `<table>|<n>`. */
export type Id<_TableName extends string = string> = any

/** A stored document: user fields plus the system `_id` / `_creationTime`. */
export type Doc<_TableName extends string = string> = any

export type TableNames = string

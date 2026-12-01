/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Document and id types for the in-browser sandbox engine. The engine handlers are written
 * against structurally open document types rather than per-table generated ones.
 */

/** Document id, encoded as `<table>|<n>`. */
export type Id<_TableName extends string = string> = any

/** A stored document: user fields plus the system `_id` / `_creationTime`. */
export type Doc<_TableName extends string = string> = any

export type TableNames = string

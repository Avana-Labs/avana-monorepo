/**
 * Local stand-in for `defineSchema` / `defineTable`: records each table's index field lists
 * so the in-memory database can serve `withIndex` exactly as the old backend did.
 */
import type { Validator } from "./values"

export type TableDefinition = {
  indexes: Record<string, string[]>
  index(name: string, fields: string[]): TableDefinition
  searchIndex(name: string, config: unknown): TableDefinition
  vectorIndex(name: string, config: unknown): TableDefinition
}

export function defineTable(_shape: Record<string, Validator> | Validator): TableDefinition {
  const table: TableDefinition = {
    indexes: {},
    index(name, fields) {
      table.indexes[name] = fields
      return table
    },
    searchIndex() {
      return table
    },
    vectorIndex() {
      return table
    },
  }
  return table
}

export function defineSchema<T extends Record<string, TableDefinition>>(tables: T, _options?: unknown) {
  return { tables }
}

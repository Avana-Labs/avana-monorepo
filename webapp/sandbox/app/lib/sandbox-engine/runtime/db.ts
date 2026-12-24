/**
 * In-memory document database with the query semantics the sandbox engine relies on:
 * index range scans ordered by the index fields then `_creationTime`, post-filters,
 * asc/desc order, and per-mutation rollback when a handler throws.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Doc, Id } from "../_generated/dataModel"
import type { DatabaseWriter, FilterBuilder, IndexRangeBuilder, Query } from "../_generated/server"

type Row = Doc
type Range = { field: string; op: "eq" | "gt" | "gte" | "lt" | "lte"; value: unknown }
type UndoEntry = { table: string; id: string; before: Row | undefined }

const TYPE_RANK = (v: unknown) =>
  v === undefined
    ? 0
    : v === null
      ? 1
      : typeof v === "bigint"
        ? 2
        : typeof v === "number"
          ? 3
          : typeof v === "boolean"
            ? 4
            : typeof v === "string"
              ? 5
              : v instanceof ArrayBuffer
                ? 6
                : Array.isArray(v)
                  ? 7
                  : 8

/** Total order over stored values, matching the backend's cross-type ordering. */
export function compareValues(a: unknown, b: unknown): number {
  const ra = TYPE_RANK(a)
  const rb = TYPE_RANK(b)
  if (ra !== rb) return ra - rb
  if (typeof a === "number" && typeof b === "number") return a - b || (Number.isNaN(a) ? 1 : 0)
  if (typeof a === "bigint" && typeof b === "bigint") return a < b ? -1 : a > b ? 1 : 0
  if (typeof a === "boolean" && typeof b === "boolean") return Number(a) - Number(b)
  if (typeof a === "string" && typeof b === "string") return a < b ? -1 : a > b ? 1 : 0
  if (Array.isArray(a) && Array.isArray(b)) {
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      const c = compareValues(a[i], b[i])
      if (c) return c
    }
    return a.length - b.length
  }
  const sa = JSON.stringify(a)
  const sb = JSON.stringify(b)
  return sa < sb ? -1 : sa > sb ? 1 : 0
}

const clone = <T>(value: T): T => (value === undefined ? value : structuredClone(value))

function readPath(doc: Row, path: string): unknown {
  let cur: any = doc
  for (const key of path.split(".")) {
    if (cur == null) return undefined
    cur = cur[key]
  }
  return cur
}

// Filter expressions are compiled to evaluators over a document.
type Expr = { __expr: true; eval: (doc: Row) => unknown }
const isExpr = (x: unknown): x is Expr => typeof x === "object" && x !== null && (x as Expr).__expr === true
const val = (x: unknown, doc: Row) => (isExpr(x) ? x.eval(doc) : x)
const expr = (fn: (doc: Row) => unknown): Expr => ({ __expr: true, eval: fn })

const filterBuilder: FilterBuilder = {
  field: (name) => expr((doc) => readPath(doc, name)) as any,
  eq: (a, b) => expr((d) => compareValues(val(a, d), val(b, d)) === 0) as any,
  neq: (a, b) => expr((d) => compareValues(val(a, d), val(b, d)) !== 0) as any,
  lt: (a, b) => expr((d) => compareValues(val(a, d), val(b, d)) < 0) as any,
  lte: (a, b) => expr((d) => compareValues(val(a, d), val(b, d)) <= 0) as any,
  gt: (a, b) => expr((d) => compareValues(val(a, d), val(b, d)) > 0) as any,
  gte: (a, b) => expr((d) => compareValues(val(a, d), val(b, d)) >= 0) as any,
  and: (...xs) => expr((d) => xs.every((x) => Boolean(val(x, d)))) as any,
  or: (...xs) => expr((d) => xs.some((x) => Boolean(val(x, d)))) as any,
  not: (x) => expr((d) => !val(x, d)) as any,
}

export type IndexMap = Record<string, Record<string, string[]>>

export class MemoryDatabase {
  private tables = new Map<string, Map<string, Row>>()
  private counter = 0
  private lastCreation = 0
  private undo: UndoEntry[] | null = null
  /** The undo logs of the transactions still running, outermost first: their writes are not committed yet. */
  private openLogs: UndoEntry[][] = []
  /** Tables written since the database was seeded (drives session persistence). */
  readonly dirtyTables = new Set<string>()
  private tracking = false
  /** Writes so far: a mutation that leaves it unchanged changed nothing. */
  writes = 0

  constructor(private readonly indexes: IndexMap) {}

  private table(name: string) {
    let t = this.tables.get(name)
    if (!t) {
      t = new Map()
      this.tables.set(name, t)
    }
    return t
  }

  private nextCreationTime() {
    // Strictly increasing so `_creationTime` ordering is total, like the backend.
    const now = Date.now()
    this.lastCreation = now > this.lastCreation ? now : this.lastCreation + 0.001
    return this.lastCreation
  }

  private record(table: string, id: string) {
    this.writes++
    if (this.tracking) this.dirtyTables.add(table)
    if (this.undo) this.undo.push({ table, id, before: this.table(table).get(id) })
  }

  /** Start dirty-table tracking (call once seeding is done). */
  startTracking() {
    this.tracking = true
  }

  tableOf(id: string) {
    const sep = id.indexOf("|")
    return sep > 0 ? id.slice(0, sep) : null
  }

  /** Run `fn` atomically: every write is reverted if it throws. */
  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    const outer = this.undo
    const log: UndoEntry[] = []
    this.undo = log
    this.openLogs.push(log)
    try {
      const result = await fn()
      if (outer) outer.push(...log)
      return result
    } catch (error) {
      for (let i = log.length - 1; i >= 0; i--) {
        const { table, id, before } = log[i]
        if (before === undefined) this.table(table).delete(id)
        else this.table(table).set(id, before)
      }
      throw error
    } finally {
      this.openLogs.pop()
      this.undo = outer
    }
  }

  // ---- raw access used by seeding and persistence -------------------------------------
  insertRaw(table: string, doc: Record<string, unknown>): Id {
    const id = `${table}|${(++this.counter).toString(36)}`
    const row = { ...clone(doc), _id: id, _creationTime: this.nextCreationTime() } as Row
    for (const key of Object.keys(row)) if (row[key] === undefined) delete row[key]
    this.record(table, id)
    this.table(table).set(id, row)
    return id
  }

  tableNames() {
    return [...this.tables.keys()]
  }

  /**
   * The committed rows of `names`. A save can run while a mutation is still running (the tab's "pagehide" save on a
   * reload): its writes so far are left out, so a reload restores the session either with the whole action or without
   * it, never half of it (X89).
   */
  dumpTables(names: Iterable<string>) {
    const out: Record<string, Row[]> = {}
    const wanted = new Set(names)
    const committed = new Map<string, Map<string, Row>>()
    for (const name of wanted) committed.set(name, new Map(this.table(name)))
    for (let l = this.openLogs.length - 1; l >= 0; l--) {
      const log = this.openLogs[l]!
      for (let i = log.length - 1; i >= 0; i--) {
        const { table, id, before } = log[i]!
        const rows = committed.get(table)
        if (!rows) continue
        if (before === undefined) rows.delete(id)
        else rows.set(id, before)
      }
    }
    for (const [name, rows] of committed) out[name] = [...rows.values()]
    return { counter: this.counter, lastCreation: this.lastCreation, tables: out }
  }

  restoreTables(dump: { counter: number; lastCreation: number; tables: Record<string, Row[]> }) {
    this.counter = Math.max(this.counter, dump.counter)
    this.lastCreation = Math.max(this.lastCreation, dump.lastCreation)
    for (const [name, rows] of Object.entries(dump.tables)) {
      const t = new Map<string, Row>()
      for (const row of rows) t.set(row._id, row)
      this.tables.set(name, t)
      this.dirtyTables.add(name)
    }
  }

  // ---- engine-facing interface ----------------------------------------------------------
  writer(): DatabaseWriter {
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- the returned object literal needs the instance
    const db = this
    return {
      query: (table) => db.query(table),
      async get(id) {
        const table = db.tableOf(String(id))
        return table ? (clone(db.table(table).get(String(id))) ?? null) : null
      },
      normalizeId(table, id) {
        return db.tableOf(id) === table && db.table(table).has(id) ? (id as Id) : null
      },
      async insert(table, doc) {
        return db.insertRaw(table, doc)
      },
      async patch(id, fields) {
        const key = String(id)
        const table = db.tableOf(key)
        const current = table ? db.table(table).get(key) : undefined
        if (!table || !current) throw new Error(`Document not found: ${key}`)
        db.record(table, key)
        const next = { ...current }
        for (const [field, value] of Object.entries(clone(fields))) {
          if (field === "_id" || field === "_creationTime") continue
          if (value === undefined) delete next[field]
          else next[field] = value
        }
        db.table(table).set(key, next)
      },
      async replace(id, doc) {
        const key = String(id)
        const table = db.tableOf(key)
        const current = table ? db.table(table).get(key) : undefined
        if (!table || !current) throw new Error(`Document not found: ${key}`)
        db.record(table, key)
        const next = { ...clone(doc), _id: current._id, _creationTime: current._creationTime } as Row
        for (const field of Object.keys(next)) if (next[field] === undefined) delete next[field]
        db.table(table).set(key, next)
      },
      async delete(id) {
        const key = String(id)
        const table = db.tableOf(key)
        if (!table || !db.table(table).has(key)) return
        db.record(table, key)
        db.table(table).delete(key)
      },
    }
  }

  query(tableName: string): Query<Doc> {
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- the builder closures need the instance
    const db = this
    let indexFields: string[] = []
    let ranges: Range[] = []
    const filters: Array<(doc: Row) => boolean> = []
    let direction: "asc" | "desc" = "asc"

    const run = (): Row[] => {
      let rows = [...db.table(tableName).values()]
      rows = rows.filter((row) =>
        ranges.every((r) => {
          const c = compareValues(readPath(row, r.field), r.value)
          return r.op === "eq"
            ? c === 0
            : r.op === "gt"
              ? c > 0
              : r.op === "gte"
                ? c >= 0
                : r.op === "lt"
                  ? c < 0
                  : c <= 0
        }),
      )
      if (filters.length) rows = rows.filter((row) => filters.every((f) => f(row)))
      const keys = [...indexFields, "_creationTime"]
      rows.sort((a, b) => {
        for (const k of keys) {
          const c = compareValues(readPath(a, k), readPath(b, k))
          if (c) return c
        }
        return 0
      })
      if (direction === "desc") rows.reverse()
      return rows
    }

    const builder: Query<Doc> = {
      withIndex(name, range) {
        if (name === "by_creation_time") indexFields = []
        else if (name === "by_id") indexFields = ["_id"]
        else {
          const fields = db.indexes[tableName]?.[name]
          if (!fields) throw new Error(`Unknown index ${tableName}.${name}`)
          indexFields = fields
        }
        ranges = []
        if (range) {
          const rb: IndexRangeBuilder = {
            eq: (field, value) => (ranges.push({ field, op: "eq", value }), rb),
            gt: (field, value) => (ranges.push({ field, op: "gt", value }), rb),
            gte: (field, value) => (ranges.push({ field, op: "gte", value }), rb),
            lt: (field, value) => (ranges.push({ field, op: "lt", value }), rb),
            lte: (field, value) => (ranges.push({ field, op: "lte", value }), rb),
          }
          range(rb)
        }
        return builder
      },
      filter(predicate) {
        const result = predicate(filterBuilder)
        filters.push((doc) => Boolean(val(result, doc)))
        return builder
      },
      order(order) {
        direction = order
        return builder
      },
      async collect() {
        return run().map(clone)
      },
      async first() {
        return clone(run()[0]) ?? null
      },
      async unique() {
        const rows = run()
        if (rows.length > 1) throw new Error(`unique() matched ${rows.length} documents in ${tableName}`)
        return clone(rows[0]) ?? null
      },
      async take(n) {
        return run().slice(0, n).map(clone)
      },
      async paginate({ numItems, cursor }) {
        const rows = run()
        const start = cursor ? Number(cursor) : 0
        const page = rows.slice(start, start + numItems).map(clone)
        const end = start + page.length
        return { page, isDone: end >= rows.length, continueCursor: String(end) }
      },
      [Symbol.asyncIterator]() {
        const rows = run()
        let i = 0
        return {
          async next() {
            return i < rows.length ? { value: clone(rows[i++]), done: false } : { value: undefined, done: true }
          },
        }
      },
    }
    return builder
  }
}

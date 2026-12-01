/**
 * Function constructors and context types for the in-browser sandbox engine.
 * `query({ args, handler })` etc. just tag the definition; the runtime calls `handler`.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Doc, Id } from "./dataModel"
import type { Infer, InferShape, Shape, Validator } from "../values"

export type FunctionKind = "query" | "mutation" | "action"

export type RegisteredFunction<Kind extends FunctionKind = FunctionKind, Args = any, Returns = any> = {
  kind: Kind
  handler: (ctx: any, args: Args) => Returns
  args?: unknown
  returns?: unknown
}

type ArgsOf<A> = A extends Shape ? InferShape<A> : A extends Validator ? Infer<A> : any
type Def<Ctx, A, R> = { args?: A; returns?: unknown; handler: (ctx: Ctx, args: ArgsOf<A>) => R }

export type IndexRangeBuilder = {
  eq(field: string, value: unknown): IndexRangeBuilder
  gt(field: string, value: unknown): IndexRangeBuilder
  gte(field: string, value: unknown): IndexRangeBuilder
  lt(field: string, value: unknown): IndexRangeBuilder
  lte(field: string, value: unknown): IndexRangeBuilder
}

export type FilterExpression = { readonly __expr: true }
export type FilterBuilder = {
  field(name: string): FilterExpression
  eq(a: unknown, b: unknown): FilterExpression
  neq(a: unknown, b: unknown): FilterExpression
  lt(a: unknown, b: unknown): FilterExpression
  lte(a: unknown, b: unknown): FilterExpression
  gt(a: unknown, b: unknown): FilterExpression
  gte(a: unknown, b: unknown): FilterExpression
  and(...exprs: unknown[]): FilterExpression
  or(...exprs: unknown[]): FilterExpression
  not(expr: unknown): FilterExpression
}

export interface Query<T = Doc> extends AsyncIterable<T> {
  withIndex(name: string, range?: (q: IndexRangeBuilder) => IndexRangeBuilder): Query<T>
  filter(predicate: (q: FilterBuilder) => unknown): Query<T>
  order(order: "asc" | "desc"): Query<T>
  collect(): Promise<T[]>
  first(): Promise<T | null>
  unique(): Promise<T | null>
  take(n: number): Promise<T[]>
  paginate(opts: {
    numItems: number
    cursor: string | null
  }): Promise<{ page: T[]; isDone: boolean; continueCursor: string }>
}

export interface DatabaseReader {
  query(table: string): Query<Doc>
  get(id: Id | string): Promise<Doc | null>
  normalizeId(table: string, id: string): Id | null
}

export interface DatabaseWriter extends DatabaseReader {
  insert(table: string, doc: Record<string, unknown>): Promise<Id>
  patch(id: Id | string, fields: Record<string, unknown>): Promise<void>
  replace(id: Id | string, doc: Record<string, unknown>): Promise<void>
  delete(id: Id | string): Promise<void>
}

export type Auth = { getUserIdentity(): Promise<{ subject: string; tokenIdentifier: string; issuer: string } | null> }
export type Scheduler = {
  runAfter(delayMs: number, ref: unknown, args?: Record<string, unknown>): Promise<string>
  runAt(timestamp: number, ref: unknown, args?: Record<string, unknown>): Promise<string>
}

export type QueryCtx = { db: DatabaseReader; auth: Auth; runQuery(ref: unknown, args?: unknown): Promise<any> }
export type MutationCtx = {
  db: DatabaseWriter
  auth: Auth
  scheduler: Scheduler
  runQuery(ref: unknown, args?: unknown): Promise<any>
  runMutation(ref: unknown, args?: unknown): Promise<any>
}
export type ActionCtx = {
  auth: Auth
  scheduler: Scheduler
  runQuery(ref: unknown, args?: unknown): Promise<any>
  runMutation(ref: unknown, args?: unknown): Promise<any>
  runAction(ref: unknown, args?: unknown): Promise<any>
}

const tag =
  <Ctx, Kind extends FunctionKind>(kind: Kind) =>
  <A extends Shape | Validator | undefined = undefined, R = any>(
    def: Def<Ctx, A, R>,
  ): RegisteredFunction<Kind, ArgsOf<A>, R> => ({
    kind,
    handler: def.handler as RegisteredFunction<Kind, ArgsOf<A>, R>["handler"],
    args: def.args,
    returns: def.returns,
  })

export const query = tag<QueryCtx, "query">("query")
export const internalQuery = tag<QueryCtx, "query">("query")
export const mutation = tag<MutationCtx, "mutation">("mutation")
export const internalMutation = tag<MutationCtx, "mutation">("mutation")
export const action = tag<ActionCtx, "action">("action")
export const internalAction = tag<ActionCtx, "action">("action")

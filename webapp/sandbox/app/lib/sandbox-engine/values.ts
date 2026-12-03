/**
 * Local stand-in for the `convex/values` surface the sandbox engine uses.
 *
 * The engine modules declare argument validators with Convex-style `v.*` validators, so the
 * engine shares the app's query API. Validation is not needed in-process (every caller is
 * typed app code), so validators are inert descriptors that still carry their static type
 * for `Infer`.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

export type Validator<T = any> = {
  readonly kind: string
  readonly __type?: T
  readonly fields?: Record<string, Validator>
}

export type Shape = Record<string, Validator>
type Simplify<T> = { [K in keyof T]: T[K] } & {}
type OptionalKeys<S extends Shape> = { [K in keyof S]: undefined extends Infer<S[K]> ? K : never }[keyof S]
export type InferShape<S extends Shape> = Simplify<
  { [K in Exclude<keyof S, OptionalKeys<S>>]: Infer<S[K]> } & { [K in OptionalKeys<S>]?: Infer<S[K]> }
>
export type Infer<V> = V extends Validator<infer T> ? T : never

const make = <T>(kind: string, extra: Record<string, unknown> = {}): Validator<T> =>
  ({ kind, ...extra }) as Validator<T>

export const v = {
  string: () => make<string>("string"),
  number: () => make<number>("number"),
  float64: () => make<number>("number"),
  int64: () => make<bigint>("int64"),
  boolean: () => make<boolean>("boolean"),
  null: () => make<null>("null"),
  any: () => make<any>("any"),
  bytes: () => make<ArrayBuffer>("bytes"),
  id: <T extends string>(_table: T) => make<string>("id"),
  literal: <T extends string | number | boolean>(_value: T) => make<T>("literal"),
  optional: <T>(_inner: Validator<T>) => make<T | undefined>("optional"),
  array: <T>(_inner: Validator<T>) => make<T[]>("array"),
  record: <K, T>(_k: Validator<K>, _inner: Validator<T>) => make<Record<string, T>>("record"),
  object: <S extends Shape>(fields: S) => make<InferShape<S>>("object", { fields }),
  union: <T extends Validator[]>(..._members: T) => make<Infer<T[number]>>("union"),
  nullable: <T>(_inner: Validator<T>) => make<T | null>("nullable"),
}

/** Business error carrying a `{ code, message }` payload, matching the old wire shape. */
export class ConvexError<T = any> extends Error {
  readonly data: T
  constructor(data: T) {
    super(typeof data === "string" ? data : ((data as any)?.message ?? JSON.stringify(data)))
    this.name = "ConvexError"
    this.data = data
  }
}

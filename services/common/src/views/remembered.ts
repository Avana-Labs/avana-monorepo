// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The snapshot reader's view client that remembers its answers from one run to the next: a contract's view changes only
// when the chain logs a change of it (changes.ts), so a run asks the chain only for what was forgotten since the last
// one. The reader itself does not know: it makes the same calls and gets the same rows.

import { type CallResult, type ContractCall, type ViewClient, lower } from "./client.ts";

/** Each view's answer by its call: `address function args`. Only answers are kept, never a revert or a failed request. */
export type Answers = Map<string, unknown>;

export const callKey = (address: string, functionName: string, args: readonly unknown[] = []): string =>
  `${lower(address)} ${functionName} ${args.map((a) => (typeof a === "string" ? lower(a) : String(a))).join(",")}`;

export interface KeyParts {
  readonly address: string;
  readonly functionName: string;
  readonly args: readonly string[];
}

export function partsOf(key: string): KeyParts {
  const [address, functionName, args] = key.split(" ") as [string, string, string];
  return { address, functionName, args: args === "" ? [] : args.split(",") };
}

const NOT_KEPT = new Error("not read yet");

/** Answers from `answers`, and asks `chain` for the rest once each. Without a `chain`, an unknown call fails. */
export class RememberedViews implements ViewClient {
  /** Every call answered in this run: what `forgetUnused` keeps. */
  readonly used = new Set<string>();
  /** Calls the chain was asked for in this run. */
  asked = 0;

  readonly answers: Answers;
  readonly #chain: ViewClient | null;

  constructor(chain: ViewClient | null, answers: Answers) {
    this.#chain = chain;
    this.answers = answers;
  }

  async multicall(calls: readonly ContractCall[]): Promise<readonly CallResult[]> {
    const keys = calls.map((c) => callKey(c.address, c.functionName, c.args));
    const missing = new Map<string, ContractCall>();
    keys.forEach((key, i) => {
      this.used.add(key);
      if (!this.answers.has(key)) missing.set(key, calls[i]!);
    });
    const failed = new Map<string, CallResult>();
    if (this.#chain && missing.size > 0) {
      this.asked += missing.size;
      const results = await this.#chain.multicall([...missing.values()]);
      [...missing.keys()].forEach((key, i) => {
        const r = results[i]!;
        if (r.status === "success") this.answers.set(key, r.result);
        else failed.set(key, r);
      });
    }
    return keys.map((key) =>
      this.answers.has(key) ? { status: "success" as const, result: this.answers.get(key) } : (failed.get(key) ?? { status: "failure" as const, error: NOT_KEPT }),
    );
  }

  /** Drops the answers this run did not need, so a delisted market leaves nothing behind. */
  forgetUnused(): void {
    for (const key of [...this.answers.keys()]) if (!this.used.has(key)) this.answers.delete(key);
  }
}

// ---- Storage ----

/** Strings longer than this (addresses, keys, descriptions) are stored once and named by their place in the list. */
const SHARED_FROM = 9;

/**
 * The answers as one short text: thousands of them share a few hundred addresses, function names and field names, so
 * each is written once and named by a number. Integers above 2^53 keep every digit.
 */
export function packAnswers(answers: Iterable<readonly [string, unknown]>): string {
  const strings: string[] = [];
  const places = new Map<string, number>();
  const place = (x: string) => {
    let i = places.get(x);
    if (i === undefined) places.set(x, (i = strings.push(x) - 1));
    return i;
  };
  const pack = (x: unknown): unknown => {
    if (typeof x === "bigint") return `n${x}`;
    if (typeof x === "string") return x.length >= SHARED_FROM ? `@${place(x)}` : `s${x}`;
    if (Array.isArray(x)) return x.map(pack);
    if (x !== null && typeof x === "object") return { [place(Object.keys(x).join(" "))]: Object.values(x).map(pack) };
    return x;
  };
  const rows: unknown[] = [];
  for (const [key, value] of answers) {
    const { address, functionName, args } = partsOf(key);
    rows.push(place(address), place(functionName), args.map((a) => (a.length >= SHARED_FROM ? `@${place(a)}` : a)).join(","), pack(value));
  }
  return JSON.stringify([strings, rows]);
}

export function unpackAnswers(text: string): Answers {
  const [strings, rows] = JSON.parse(text) as [string[], unknown[]];
  const unpack = (x: unknown): unknown => {
    if (typeof x === "string") return x[0] === "n" ? BigInt(x.slice(1)) : x[0] === "@" ? strings[Number(x.slice(1))]! : x.slice(1);
    if (Array.isArray(x)) return x.map(unpack);
    if (x !== null && typeof x === "object") {
      const [names, values] = Object.entries(x)[0] as [string, unknown[]];
      const fields = strings[Number(names)]!.split(" ");
      return Object.fromEntries(values.map((v, i) => [fields[i]!, unpack(v)]));
    }
    return x;
  };
  const out: Answers = new Map();
  for (let i = 0; i < rows.length; i += 4) {
    const args = (rows[i + 2] as string).split(",").map((a) => (a[0] === "@" ? strings[Number(a.slice(1))]! : a));
    out.set(`${strings[rows[i] as number]} ${strings[rows[i + 1] as number]} ${args.join(",")}`, unpack(rows[i + 3]));
  }
  return out;
}

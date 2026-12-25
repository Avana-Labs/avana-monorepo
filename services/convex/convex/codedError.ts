// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { ConvexError } from "convex/values"

export function codedError(message: string) {
  const code = /^([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*)(?::|$)/.exec(message)?.[1] ?? "ERROR"
  return new ConvexError({ code, message })
}

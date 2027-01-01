// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
/**
 * Resume under an answer stopped with Stop: the same answer goes on from its last word. The words written before Stop
 * are given to the model as its own reply so far, and the rest is saved after them in the same turn, so the chat reads
 * one answer (the agent's UI messages join a turn's replies into one).
 */
import type { ModelMessage } from "ai"

/** A stopped answer as Resume goes on from it: its words so far and the messages they are saved in. */
export type StoppedAnswer = {
  text: string
  /** The answer's first message: the chat shows the whole answer under it, so its cards and sources go there. */
  firstMessageId: string
  /** The stopped messages holding words: kept, and counted as the answer's once it is whole. */
  writtenIds: string[]
}

type AnswerRow = {
  _id: string
  order: number
  stepOrder: number
  status: string
  tool?: boolean
  text?: string
  message?: { role: string }
}

/** The words a stopped answer to `prompt` shows, in the order they were written; none when Stop came before the first. */
export function stoppedAnswerOf(rows: readonly AnswerRow[], prompt: { _id: string; order: number }): StoppedAnswer | null {
  const answer = rows
    .filter((row) => row.order === prompt.order && row._id !== prompt._id && row.message?.role !== "user")
    .sort((a, b) => a.stepOrder - b.stepOrder)
  const written = answer.filter((row) => row.status === "failed" && !row.tool && row.message?.role === "assistant" && (row.text ?? "").trim() !== "")
  if (written.length === 0) return null
  return {
    // Joined as the chat joins a turn's replies (one space), so the model goes on from the words the person read.
    text: written.map((row) => row.text!.trim()).join(" "),
    firstMessageId: answer[0]!._id,
    writtenIds: written.map((row) => row._id),
  }
}

export const RESUME_NOTE =
  "(Your answer above was stopped part-way. Go on from exactly where it stops: write only the rest, starting with the very next word, in the same language and layout. It is joined to what is there with one space. Never repeat any of it, never start again, and never say that you are going on.)"

/** The model's context for a resumed answer: its words so far as its own reply, then the note to go on from them. */
export function withStoppedAnswer(existing: ModelMessage[], stopped: Pick<StoppedAnswer, "text"> | undefined): ModelMessage[] {
  if (!stopped?.text.trim()) return existing
  return [
    ...existing,
    { role: "assistant", content: [{ type: "text", text: stopped.text }] },
    { role: "user", content: [{ type: "text", text: RESUME_NOTE }] },
  ]
}

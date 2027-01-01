import type { ThreadMessage } from "@assistant-ui/react"

type QueueRow = { status: string; promptMessageId: string; prompt: string }

/** The chat's answer stopped with Stop: its question, and its turn when the queue names it (Resume goes on from it). */
export type StoppedAnswer<T extends QueueRow> = { turn: T | null; promptMessageId: string; prompt: string }

/** The chat as shown: a question taken out of the queue (a "removed" turn) was never asked, so it is left out. */
export function withoutRemovedQuestions(messages: readonly ThreadMessage[], queue: readonly QueueRow[] | undefined): readonly ThreadMessage[] {
  const removed = new Set((queue ?? []).filter((turn) => turn.status === "removed").map((turn) => turn.promptMessageId))
  return removed.size ? messages.filter((message) => message.role !== "user" || !removed.has(message.id)) : messages
}

/** The messages answering the question at `index`, up to the next question. */
function replyOf(messages: readonly ThreadMessage[], index: number): ThreadMessage[] {
  const next = messages.findIndex((message, at) => at > index && message.role === "user")
  return messages.slice(index + 1, next < 0 ? messages.length : next).filter((message) => message.role === "assistant")
}

const textOf = (message: ThreadMessage) =>
  message.content
    .map((part) => (part.type === "text" ? part.text : ""))
    .join("\n")
    .trim()

/**
 * Which answer reads "You stopped" with Resume. The queue names the chat's last cancelled turn; a question taken out of
 * the queue is cancelled too, though it never began, so it has no reply in the chat. Then the stopped answer is the
 * one before it, when that reply was cut short and its turn did not fail: it keeps its note, and Resume asks it again.
 */
export function stoppedAnswerIn<T extends QueueRow>(messages: readonly ThreadMessage[], queue: readonly T[] | undefined): StoppedAnswer<T> | null {
  const cancelled = queue?.find((turn) => turn.status === "cancelled")
  if (!cancelled) return null
  const at = messages.findIndex((message) => message.role === "user" && message.id === cancelled.promptMessageId)
  const named = { turn: cancelled, promptMessageId: cancelled.promptMessageId, prompt: cancelled.prompt }
  if (at < 0 || replyOf(messages, at).length > 0) return named
  const failed = new Set(queue!.filter((turn) => turn.status === "failed").map((turn) => turn.promptMessageId))
  for (let index = at - 1; index >= 0; index--) {
    const question = messages[index]!
    if (question.role !== "user") continue
    const reply = replyOf(messages, index)
    if (!reply.length) continue
    const last = reply.at(-1)!
    const cut = "status" in last && last.status?.type === "incomplete" && !failed.has(question.id)
    return cut ? { turn: null, promptMessageId: question.id, prompt: textOf(question) } : null
  }
  return null
}

/**
 * Every question in the chat whose answer was stopped with Stop: its reply was cut short ("failed" as the agent keeps a
 * reply that did not finish), and its turn is not in line, being written or failed. A reply that failed any other way
 * is removed by the server, so one cut short and kept is a stopped answer. The queue names only the last stopped turn
 * (for Resume), so every earlier one is found here, in the messages themselves: each reads "You stopped", never an error.
 */
export function stoppedQuestionsIn(messages: readonly ThreadMessage[], queue: readonly QueueRow[] | undefined): readonly string[] {
  const busy = new Set(
    (queue ?? []).filter((turn) => turn.status === "queued" || turn.status === "running" || turn.status === "failed").map((turn) => turn.promptMessageId),
  )
  return messages.flatMap((message, index) => {
    if (message.role !== "user" || busy.has(message.id)) return []
    const last = replyOf(messages, index).at(-1)
    return last && "status" in last && last.status?.type === "incomplete" ? [message.id] : []
  })
}

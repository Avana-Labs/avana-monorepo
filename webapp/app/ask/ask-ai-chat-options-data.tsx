"use client"

import * as React from "react"
import { useMutation, useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { AskAIProjectThread } from "./components/ask-ai-thread-list"

type AskAINetwork = "sandbox" | "sepolia"
export type AskAIShareLink = { token: string; sharedAt: number }

type ChatOptions = {
  pinned: AskAIProjectThread[]
  shares: Array<AskAIShareLink & { threadId: string }>
}

class ChatOptionsBoundary extends React.Component<{ children: React.ReactNode }, { errored: boolean }> {
  state = { errored: false }
  static getDerivedStateFromError() {
    return { errored: true }
  }
  render() {
    return this.state.errored ? null : this.props.children
  }
}

const rowOf = (row: { threadId: string; title: string; updatedAt: number; projectId?: unknown }): AskAIProjectThread => ({
  threadId: row.threadId,
  title: row.title,
  updatedAt: row.updatedAt,
  ...(row.projectId ? { projectId: String(row.projectId) } : {}),
})

function OptionsQuery({ network, onData }: { network: AskAINetwork; onData: (value: ChatOptions) => void }) {
  const data = useQuery(api.askAIChats.options, { network })
  React.useEffect(() => {
    if (!data || !Array.isArray(data.pinned) || !Array.isArray(data.shares)) return
    onData({ pinned: data.pinned.map(rowOf), shares: data.shares })
  }, [data, onData])
  return null
}

type HeldPin = { pinned: boolean; row?: AskAIProjectThread }

/** The server's pinned chats with the pins still on their way laid over them: Pin, Unpin and a move show at once and never flicker. */
export function withHeldPins(pinned: AskAIProjectThread[], held: ReadonlyMap<string, HeldPin>): AskAIProjectThread[] {
  if (held.size === 0) return pinned
  const listed = new Set(pinned.map((thread) => thread.threadId))
  const added = [...held].flatMap(([threadId, entry]) => (entry.pinned && entry.row && !listed.has(threadId) ? [entry.row] : []))
  const kept = pinned.map((thread) => held.get(thread.threadId)?.row ?? thread)
  return [...added, ...kept.filter((thread) => held.get(thread.threadId)?.pinned !== false)]
}

export function useAskAIChatOptions(network: AskAINetwork) {
  const [listed, setListed] = React.useState<{ network: AskAINetwork; value: ChatOptions } | null>(null)
  const [held, setHeld] = React.useState<ReadonlyMap<string, HeldPin>>(() => new Map())

  const setPinned = useMutation(api.askAIChats.setPinned)
  const share = useMutation(api.askAIChats.share)
  const stopSharing = useMutation(api.askAIChats.stopSharing)
  const forget = useMutation(api.askAI.forget)
  const cancelRunning = useMutation(api.askAI.cancelRunningTurn)

  const onOptions = React.useCallback((value: ChatOptions) => setListed({ network, value }), [network])
  const server = listed?.network === network ? listed.value : undefined
  const options = React.useMemo(() => (server ? { ...server, pinned: withHeldPins(server.pinned, held) } : undefined), [server, held])
  // Held until the server's answer is in: a resolved write's change is already in the list it reads.
  const holdWhile = async <T,>(threadId: string, entry: HeldPin, write: Promise<T>): Promise<T> => {
    setHeld((current) => new Map(current).set(threadId, entry))
    try {
      return await write
    } finally {
      setHeld((current) => {
        if (current.get(threadId) !== entry) return current
        const next = new Map(current)
        next.delete(threadId)
        return next
      })
    }
  }

  return {
    source: (
      <ChatOptionsBoundary key={`options-${network}`}>
        <OptionsQuery network={network} onData={onOptions} />
      </ChatOptionsBoundary>
    ),
    options,
    setPinned: async (threadId: string, pinned: boolean, row?: AskAIProjectThread) =>
      void (await holdWhile(threadId, { pinned, ...(row ? { row } : {}) }, setPinned({ threadId, pinned }))),
    /** A pinned chat that moves stays under Pinned, in its new place, while the move is on its way. */
    keepPinnedWhile: async <T,>(threadId: string, projectId: string | null, move: Promise<T>): Promise<T> => {
      const row = options?.pinned.find((thread) => thread.threadId === threadId)
      if (!row) return await move
      const moved = { threadId, title: row.title, updatedAt: row.updatedAt, ...(projectId ? { projectId } : {}) }
      return await holdWhile(threadId, { pinned: true, row: moved }, move)
    },
    share: async (threadId: string): Promise<AskAIShareLink> => await share({ threadId }),
    stopSharing: async (threadId: string) => void (await stopSharing({ threadId })),
    deleteThread: async (threadId: string) => {
      if ((await forget({ threadId })).forgotten) return
      await cancelRunning({ threadId })
      if (!(await forget({ threadId })).forgotten) throw new Error("The chat could not be deleted")
    },
  }
}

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

// Pin and share are layered on the chat list like projects (ask-ai-projects-data.tsx): on a backend without them
// each live read fails behind this boundary, and the list and menus simply leave them out.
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

/**
 * The chat menu's data and actions (askAIChats.ts): the pinned chats and the share links.
 * Render `source` once; it draws nothing. `options` stays undefined until the backend answers.
 */
export function useAskAIChatOptions(network: AskAINetwork) {
  const [listed, setListed] = React.useState<{ network: AskAINetwork; value: ChatOptions } | null>(null)

  const setPinned = useMutation(api.askAIChats.setPinned)
  const share = useMutation(api.askAIChats.share)
  const stopSharing = useMutation(api.askAIChats.stopSharing)
  const forget = useMutation(api.askAI.forget)
  const cancelRunning = useMutation(api.askAI.cancelRunningTurn)

  const onOptions = React.useCallback((value: ChatOptions) => setListed({ network, value }), [network])

  return {
    source: (
      <ChatOptionsBoundary key={`options-${network}`}>
        <OptionsQuery network={network} onData={onOptions} />
      </ChatOptionsBoundary>
    ),
    options: listed?.network === network ? listed.value : undefined,
    setPinned: async (threadId: string, pinned: boolean) => void (await setPinned({ threadId, pinned })),
    share: async (threadId: string): Promise<AskAIShareLink> => await share({ threadId }),
    stopSharing: async (threadId: string) => void (await stopSharing({ threadId })),
    /** Deletes a chat for its owner (the backend only hides it). An answer still being written is stopped first. */
    deleteThread: async (threadId: string) => {
      if ((await forget({ threadId })).forgotten) return
      await cancelRunning({ threadId })
      if (!(await forget({ threadId })).forgotten) throw new Error("The chat could not be deleted")
    },
  }
}

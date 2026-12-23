"use client"

import * as React from "react"
import { useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"

export type AskAIMessagePartsRow = { messageId: string; parts: unknown }

// Rich assistant parts (result cards, sources, retrieval chunks) are enhancement
// data layered onto the streamed answer. A fetch failure should degrade to "no
// cards", never blank the whole chat — so the live subscription runs behind an
// error boundary that reports empty on error and recovers on the next success.
class MessagePartsBoundary extends React.Component<{ children: React.ReactNode }, { errored: boolean }> {
  state = { errored: false }
  static getDerivedStateFromError() {
    return { errored: true }
  }
  render() {
    return this.state.errored ? null : this.props.children
  }
}

function MessagePartsQuery({ threadId, onData }: { threadId: string; onData: (rows: AskAIMessagePartsRow[]) => void }) {
  const parts = useQuery(api.askAI.messageParts, { threadId })
  React.useEffect(() => {
    if (parts) onData(parts)
  }, [parts, onData])
  return null
}

/** The images each question carried (askAI.messageImages); `url` is null once the file is pruned. */
export type AskAIMessageImagesRow = {
  promptMessageId: string
  images: Array<{ storageId: string; url: string | null; contentType: string }>
}

function MessageImagesQuery({ threadId, onData }: { threadId: string; onData: (rows: AskAIMessageImagesRow[]) => void }) {
  const rows = useQuery(api.askAI.messageImages, { threadId })
  React.useEffect(() => {
    if (rows) onData(rows)
  }, [rows, onData])
  return null
}

/** Renders nothing; pushes the thread's question images to `onData`, fail-soft like the rich parts. */
export function AskAIMessageImagesSubscriber({
  threadId,
  onData,
}: {
  threadId: string | null
  onData: (rows: AskAIMessageImagesRow[]) => void
}) {
  if (!threadId) return null
  return (
    <MessagePartsBoundary key={threadId}>
      <MessageImagesQuery threadId={threadId} onData={onData} />
    </MessagePartsBoundary>
  )
}

/** Renders nothing; pushes the thread's rich parts to `onData`, fail-soft. */
export function AskAIMessagePartsSubscriber({
  threadId,
  onData,
}: {
  threadId: string | null
  onData: (rows: AskAIMessagePartsRow[]) => void
}) {
  if (!threadId) return null
  // key resets the boundary + query when the thread changes.
  return (
    <MessagePartsBoundary key={threadId}>
      <MessagePartsQuery threadId={threadId} onData={onData} />
    </MessagePartsBoundary>
  )
}

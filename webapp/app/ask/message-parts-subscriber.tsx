"use client"

import * as React from "react"
import { useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"

export type AskAIMessagePartsRow = { messageId: string; parts: unknown; feedback?: "helpful" | "reported" }

// A fetch failure should degrade to "no cards", never blank the whole chat — so the live subscription runs behind an error boundary that reports empty on error and recovers on the next success.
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

export function AskAIMessagePartsSubscriber({
  threadId,
  onData,
}: {
  threadId: string | null
  onData: (rows: AskAIMessagePartsRow[]) => void
}) {
  if (!threadId) return null
  return (
    <MessagePartsBoundary key={threadId}>
      <MessagePartsQuery threadId={threadId} onData={onData} />
    </MessagePartsBoundary>
  )
}

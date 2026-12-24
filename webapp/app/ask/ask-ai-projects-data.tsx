"use client"

import * as React from "react"
import { useMutation, usePaginatedQuery, useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { AskAIProjectChats, AskAIProjectSummary, AskAIProjectThread } from "./components/ask-ai-thread-list"

type AskAINetwork = "sandbox" | "sepolia"

/** Chats an open project lists at first, and each "Load older threads" adds. */
const PROJECT_PAGE = 30

// Projects are layered on the chat list: a backend without them (or a failed read) leaves the list as it was, never
// blank. Each live read runs behind a boundary that renders nothing on error.
class ProjectsBoundary extends React.Component<{ children: React.ReactNode }, { errored: boolean }> {
  state = { errored: false }
  static getDerivedStateFromError() {
    return { errored: true }
  }
  render() {
    return this.state.errored ? null : this.props.children
  }
}

function ProjectsQuery({ network, onData }: { network: AskAINetwork; onData: (rows: AskAIProjectSummary[]) => void }) {
  const rows = useQuery(api.askAI.listProjects, { network })
  React.useEffect(() => {
    if (rows) onData(rows.map((row) => ({ projectId: String(row.projectId), name: row.name })))
  }, [rows, onData])
  return null
}

function ProjectChatsQuery({
  projectId,
  onData,
}: {
  projectId: string
  onData: (projectId: string, chats: AskAIProjectChats, loadMore: () => void) => void
}) {
  const { results, status, loadMore } = usePaginatedQuery(
    api.askAI.projectThreads,
    { projectId: projectId as Id<"askAIProjects"> },
    { initialNumItems: PROJECT_PAGE },
  )
  // Read when "Load older threads" is pressed: a new function each render never re-sends the same chats.
  const loadMoreRef = React.useRef(loadMore)
  loadMoreRef.current = loadMore
  React.useEffect(() => {
    if (status === "LoadingFirstPage") return
    const threads: AskAIProjectThread[] = results.map((row) => ({
      threadId: row.threadId,
      title: row.title,
      updatedAt: row.updatedAt,
      projectId,
    }))
    onData(projectId, { threads, canLoadMore: status === "CanLoadMore" }, () => loadMoreRef.current(PROJECT_PAGE))
  }, [results, status, projectId, onData])
  return null
}

/**
 * Ask AI projects for this network: the live list, the chats of each open project, and the actions the chat list
 * offers (askAI.createProject, renameProject, deleteProject, moveThreadToProject). Render `source` once; it draws nothing.
 * `projects` stays undefined until the backend answers, so the list shows no Projects section without one.
 */
export function useAskAIProjects(network: AskAINetwork) {
  const [listed, setListed] = React.useState<{ network: AskAINetwork; rows: AskAIProjectSummary[] } | null>(null)
  const [expanded, setExpanded] = React.useState<{ network: AskAINetwork; ids: string[] }>({ network, ids: [] })
  const [chats, setChats] = React.useState<Record<string, AskAIProjectChats>>({})
  const loadMoreRef = React.useRef(new Map<string, () => void>())
  // A new chat started from a project's menu opens in that project (askAI.create's projectId).
  const [draftProjectId, setDraftProjectId] = React.useState<string | null>(null)
  const draftProjectIdRef = React.useRef<string | null>(null)

  const createProject = useMutation(api.askAI.createProject)
  const renameProject = useMutation(api.askAI.renameProject)
  const deleteProject = useMutation(api.askAI.deleteProject)
  const moveThread = useMutation(api.askAI.moveThreadToProject)

  const onProjects = React.useCallback((rows: AskAIProjectSummary[]) => setListed({ network, rows }), [network])
  const onChats = React.useCallback((projectId: string, next: AskAIProjectChats, loadMore: () => void) => {
    loadMoreRef.current.set(projectId, loadMore)
    setChats((current) => ({ ...current, [projectId]: next }))
  }, [])

  const projects = listed?.network === network ? listed.rows : undefined
  const expandedIds = React.useMemo(
    () => (expanded.network === network ? expanded.ids.filter((id) => projects?.some((p) => p.projectId === id)) : []),
    [expanded, network, projects],
  )
  const onExpandProject = React.useCallback(
    (projectId: string, open: boolean) =>
      setExpanded((current) => {
        const ids = current.network === network ? current.ids : []
        const next = open ? (ids.includes(projectId) ? ids : [...ids, projectId]) : ids.filter((id) => id !== projectId)
        return { network, ids: next }
      }),
    [network],
  )

  const setDraft = React.useCallback((projectId: string | null) => {
    draftProjectIdRef.current = projectId
    setDraftProjectId(projectId)
  }, [])

  // Every chat a project has listed, so a chat opened from a project resolves even when Recents has not loaded it.
  const knownThreads = React.useMemo(
    () => (projects ? Object.values(chats).flatMap((entry) => entry.threads) : []),
    [chats, projects],
  )

  const source = (
    <>
      <ProjectsBoundary key={`projects-${network}`}>
        <ProjectsQuery network={network} onData={onProjects} />
      </ProjectsBoundary>
      {expandedIds.map((projectId) => (
        <ProjectsBoundary key={projectId}>
          <ProjectChatsQuery projectId={projectId} onData={onChats} />
        </ProjectsBoundary>
      ))}
    </>
  )

  return {
    source,
    knownThreads,
    /** The project a new chat will open in, if one was started from a project's menu. */
    draftProjectIdRef,
    setDraftProject: setDraft,
    listProps: {
      projects,
      projectChats: chats,
      expandedProjectIds: expandedIds,
      draftProjectId,
      onExpandProject,
      onLoadMoreProject: (projectId: string) => loadMoreRef.current.get(projectId)?.(),
      onCreateProject: async (name: string) => {
        const created = await createProject({ name, network })
        return String(created.projectId)
      },
      onRenameProject: async (projectId: string, name: string) => {
        await renameProject({ projectId: projectId as Id<"askAIProjects">, name })
      },
      onDeleteProject: async (projectId: string) => {
        await deleteProject({ projectId: projectId as Id<"askAIProjects"> })
        if (draftProjectIdRef.current === projectId) setDraft(null)
      },
      onMoveThread: async (threadId: string, projectId: string | null) => {
        await moveThread({ threadId, projectId: projectId as Id<"askAIProjects"> | null })
        if (projectId) onExpandProject(projectId, true)
      },
    },
  }
}

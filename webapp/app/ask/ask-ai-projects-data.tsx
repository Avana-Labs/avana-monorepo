"use client"

import * as React from "react"
import { useMutation, usePaginatedQuery, useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { AskAIProjectChats, AskAIProjectSummary, AskAIProjectThread } from "./components/ask-ai-thread-list"

type AskAINetwork = "sandbox" | "sepolia"

/** Chats an open project lists at first, and each "Load older threads" adds. */
const PROJECT_PAGE = 30

// Projects are layered on the chat list: a backend without them (or a failed read) leaves the list as it was, never blank.
class ProjectsBoundary extends React.Component<{ children: React.ReactNode; onError?: () => void }, { errored: boolean }> {
  state = { errored: false }
  static getDerivedStateFromError() {
    return { errored: true }
  }
  componentDidCatch() {
    this.props.onError?.()
  }
  render() {
    return this.state.errored ? null : this.props.children
  }
}

/**
 * One project list on every network. The network still goes along: a backend from before the one list needs it,
 * and without it the read fails and Projects vanish from the sidebar until both are deployed.
 */
function ProjectsQuery({ network, onData }: { network: AskAINetwork; onData: (rows: AskAIProjectSummary[]) => void }) {
  const rows = useQuery(api.askAI.listProjects, { network })
  React.useEffect(() => {
    // Only a list: anything else (a backend from before Projects) leaves the sidebar as it was.
    if (Array.isArray(rows)) onData(rows.map((row) => ({ projectId: String(row.projectId), name: row.name })))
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

/** `network` is only where a new project is made: the list is the same on every network. */
export function useAskAIProjects(network: AskAINetwork) {
  const [projects, setProjects] = React.useState<AskAIProjectSummary[] | undefined>(undefined)
  const [projectsFailed, setProjectsFailed] = React.useState(false)
  const onProjectsError = React.useCallback(() => setProjectsFailed(true), [])
  const [expanded, setExpanded] = React.useState<string[]>([])
  const [chats, setChats] = React.useState<Record<string, AskAIProjectChats>>({})
  const loadMoreRef = React.useRef(new Map<string, () => void>())
  const [draftProjectId, setDraftProjectId] = React.useState<string | null>(null)
  const draftProjectIdRef = React.useRef<string | null>(null)

  const createProject = useMutation(api.askAI.createProject)
  const renameProject = useMutation(api.askAI.renameProject)
  const deleteProject = useMutation(api.askAI.deleteProject)
  const moveThread = useMutation(api.askAI.moveThreadToProject)

  const onProjects = React.useCallback((rows: AskAIProjectSummary[]) => setProjects(rows), [])
  const onChats = React.useCallback((projectId: string, next: AskAIProjectChats, loadMore: () => void) => {
    loadMoreRef.current.set(projectId, loadMore)
    setChats((current) => ({ ...current, [projectId]: next }))
  }, [])

  const expandedIds = React.useMemo(
    () => expanded.filter((id) => projects?.some((p) => p.projectId === id)),
    [expanded, projects],
  )
  const onExpandProject = React.useCallback(
    (projectId: string, open: boolean) =>
      setExpanded((ids) => (open ? (ids.includes(projectId) ? ids : [...ids, projectId]) : ids.filter((id) => id !== projectId))),
    [],
  )

  const setDraft = React.useCallback((projectId: string | null) => {
    draftProjectIdRef.current = projectId
    setDraftProjectId(projectId)
  }, [])

  const knownThreads = React.useMemo(
    () => (projects ? Object.values(chats).flatMap((entry) => entry.threads) : []),
    [chats, projects],
  )

  const source = (
    <>
      <ProjectsBoundary onError={onProjectsError}>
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
    draftProjectIdRef,
    setDraftProject: setDraft,
    listProps: {
      projects,
      projectsLoading: projects === undefined && !projectsFailed,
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

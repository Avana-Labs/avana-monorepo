import { act, cleanup, render } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// The Convex hooks, by the function each one reads: listProjects, projectThreads, and the four mutations.
const state = vi.hoisted(() => ({
  projects: undefined as unknown,
  projectsError: null as Error | null,
  chats: [] as unknown[],
  mutations: new Map<string, ReturnType<typeof vi.fn>>(),
}))

vi.mock("@/convex/_generated/api", () => ({
  api: {
    askAI: {
      listProjects: "listProjects",
      projectThreads: "projectThreads",
      createProject: "createProject",
      renameProject: "renameProject",
      deleteProject: "deleteProject",
      moveThreadToProject: "moveThreadToProject",
    },
  },
}))
vi.mock("convex/react", () => ({
  useQuery: () => {
    if (state.projectsError) throw state.projectsError
    return state.projects
  },
  usePaginatedQuery: () => ({ results: state.chats, status: "Exhausted", loadMore: vi.fn() }),
  useMutation: (name: string) => {
    if (!state.mutations.has(name)) state.mutations.set(name, vi.fn(async () => ({ projectId: "p-new" })))
    return state.mutations.get(name)
  },
}))

import { useAskAIProjects } from "../ask-ai-projects-data"

type Hook = ReturnType<typeof useAskAIProjects>
let latest: Hook | null = null
function Probe({ network }: { network: "sandbox" | "sepolia" }) {
  const hook = useAskAIProjects(network)
  latest = hook
  return <>{hook.source}</>
}

beforeEach(() => {
  state.projects = undefined
  state.projectsError = null
  state.chats = []
  state.mutations.clear()
  latest = null
})
afterEach(cleanup)

describe("useAskAIProjects", () => {
  it("has no projects until the backend answers, then lists them", () => {
    const view = render(<Probe network="sandbox" />)
    expect(latest?.listProps.projects).toBeUndefined()
    state.projects = [{ projectId: "p-uni", name: "Uniswap", createdAt: 1, updatedAt: 2 }]
    view.rerender(<Probe network="sandbox" />)
    expect(latest?.listProps.projects).toEqual([{ projectId: "p-uni", name: "Uniswap" }])
  })

  it("a backend without projects leaves the list as it was: no section, no crash", () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    state.projectsError = new Error("Could not find public function for 'askAI:listProjects'")
    expect(() => render(<Probe network="sepolia" />)).not.toThrow()
    expect(latest?.listProps.projects).toBeUndefined()
  })

  it("reads an open project's chats and keeps them openable", () => {
    state.projects = [{ projectId: "p-uni", name: "Uniswap", createdAt: 1, updatedAt: 2 }]
    state.chats = [{ threadId: "t-1", title: "LP fees", updatedAt: 5, projectId: "p-uni" }]
    const view = render(<Probe network="sandbox" />)
    act(() => latest!.listProps.onExpandProject("p-uni", true))
    view.rerender(<Probe network="sandbox" />)
    expect(latest?.listProps.expandedProjectIds).toEqual(["p-uni"])
    expect(latest?.listProps.projectChats["p-uni"]).toEqual({
      threads: [{ threadId: "t-1", title: "LP fees", updatedAt: 5, projectId: "p-uni" }],
      canLoadMore: false,
    })
    expect(latest?.knownThreads.map((t) => t.threadId)).toEqual(["t-1"])
  })

  it("creates on this network, moves a chat and opens its project, and clears a deleted project's draft", async () => {
    state.projects = [{ projectId: "p-uni", name: "Uniswap", createdAt: 1, updatedAt: 2 }]
    render(<Probe network="sepolia" />)
    await act(async () => {
      expect(await latest!.listProps.onCreateProject("Balancer")).toBe("p-new")
    })
    expect(state.mutations.get("createProject")).toHaveBeenCalledWith({ name: "Balancer", network: "sepolia" })

    await act(async () => latest!.listProps.onMoveThread("t-1", "p-uni"))
    expect(state.mutations.get("moveThreadToProject")).toHaveBeenCalledWith({ threadId: "t-1", projectId: "p-uni" })
    expect(latest?.listProps.expandedProjectIds).toEqual(["p-uni"])
    await act(async () => latest!.listProps.onMoveThread("t-1", null))
    expect(state.mutations.get("moveThreadToProject")).toHaveBeenLastCalledWith({ threadId: "t-1", projectId: null })

    act(() => latest!.setDraftProject("p-uni"))
    expect(latest?.draftProjectIdRef.current).toBe("p-uni")
    expect(latest?.listProps.draftProjectId).toBe("p-uni")
    await act(async () => latest!.listProps.onDeleteProject("p-uni"))
    expect(state.mutations.get("deleteProject")).toHaveBeenCalledWith({ projectId: "p-uni" })
    expect(latest?.draftProjectIdRef.current).toBeNull()
  })
})

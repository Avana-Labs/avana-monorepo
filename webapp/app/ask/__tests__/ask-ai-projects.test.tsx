
import { cleanup } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (text: string) => text }) }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock("../components/ask-ai-popups", () => ({
  AskAIChatSearchDialog: () => null,
  AskAICheckinsDialog: () => null,
}))

import { recentThreads } from "../components/ask-ai-thread-list"

afterEach(cleanup)

// F25: "group all their Uniswap in one place and all their balancer in another".
const UNISWAP = { projectId: "p-uni", name: "Uniswap" }
const THREADS = [
  { threadId: "t-uni", title: "Uniswap LP fees", updatedAt: 3, projectId: "p-uni" },
  { threadId: "t-loose", title: "What is Umbrella?", updatedAt: 2 },
  // A chat whose project was deleted (no longer listed) is back in Recents.
  { threadId: "t-orphan", title: "Old Curve chat", updatedAt: 1, projectId: "p-gone" },
]

describe("recentThreads", () => {
  it("leaves out chats in a listed project, keeps the rest, and changes nothing without projects", () => {
    expect(recentThreads(THREADS, [UNISWAP]).map((t) => t.threadId)).toEqual(["t-loose", "t-orphan"])
    expect(recentThreads(THREADS, undefined).map((t) => t.threadId)).toEqual(["t-uni", "t-loose", "t-orphan"])
  })
})

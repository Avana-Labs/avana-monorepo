import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { expect, it } from "vitest"

const read = (file: string) => readFileSync(resolve(__dirname, "..", file), "utf8")

it("keeps a main landmark when the guest session fails to start", () => {
  const boundary = read("ask-ai-convex-boundary.tsx")
  const errorBranch = boundary.split("if (shownError) {")[1]?.split("}\n")[0] ?? ""
  expect(errorBranch).toMatch(/<main\b/)
})

it("skips the hidden wordmark download on phones", () => {
  // The phones' header is the page's and its loading state's (AskAIMobileHeader).
  expect(read("components/ask-ai-frame.tsx")).toMatch(/<BrandLogo[^>]*visibleFrom="xl"/)
})

import { describe, expect, it } from "vitest"
import { decide } from "../../scripts/vercel-ignore-build.mjs"

const main = { VERCEL_ENV: "production", VERCEL_GIT_COMMIT_REF: "main" }
const preview = { VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "preview/x" }

describe("vercel ignored build step", () => {
  it("skips production when only contracts or docs changed", () => {
    expect(decide({ env: main, changed: ["contracts/src/Hub.sol", "docs/notes.md", "services/indexer/x.ts"] }).build).toBe(false)
  })

  it("builds production for any webapp input", () => {
    expect(decide({ env: main, changed: ["contracts/src/Hub.sol", "webapp/app/page.tsx"] }).build).toBe(true)
    expect(decide({ env: main, changed: ["services/convex/convex/schema.ts"] }).build).toBe(true)
    expect(decide({ env: main, changed: ["packages/protocol/src/index.ts"] }).build).toBe(true)
    expect(decide({ env: main, changed: ["package-lock.json"] }).build).toBe(true)
  })

  it("skips webapp tests and docs", () => {
    expect(decide({ env: preview, changed: ["webapp/app/lib/__tests__/a.test.ts", "webapp/docs/x.md", "webapp/README.md"] }).build).toBe(false)
  })

  it("builds when the diff cannot be read or is empty", () => {
    expect(decide({ env: main, changed: null }).build).toBe(true)
    expect(decide({ env: preview, changed: [] }).build).toBe(true)
  })

  it("skips branches that are neither main nor preview", () => {
    expect(decide({ env: { VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "fix/x" }, changed: ["webapp/app/page.tsx"] }).build).toBe(false)
  })
})

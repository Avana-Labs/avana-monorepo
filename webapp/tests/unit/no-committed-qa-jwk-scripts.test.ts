import { execSync } from "node:child_process"
import path from "node:path"
import { describe, expect, it } from "vitest"

const repoRoot = path.resolve(__dirname, "..", "..")

describe("no committed QA token-minting scripts (#138)", () => {
  it("does not track any _qa-*.mjs helper that could mint tokens from the JWK", () => {
    const tracked = execSync("git ls-files", { cwd: repoRoot, encoding: "utf8" }).split("\n").filter(Boolean)
    const offenders = tracked.filter((f) => /(^|\/)_qa-.*\.mjs$/.test(f))
    expect(offenders).toEqual([])
  })
})

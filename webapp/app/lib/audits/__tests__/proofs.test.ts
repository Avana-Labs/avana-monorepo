import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"
import { CERTORA_PROOFS, parseCertoraReadme, proofStatus } from "../proofs"

describe("Audits & Proofs data", () => {
  it("matches the Certora README row for row", () => {
    const readme = readFileSync(resolve(__dirname, "../../../../../contracts/certora/README.md"), "utf8")
    expect(CERTORA_PROOFS).toEqual(parseCertoraReadme(readme))
  })

  it("shows a conf the README calls in progress as in progress", () => {
    expect(proofStatus({ conf: "A", contract: "B", verifies: "In progress, not yet proved: x", rules: "1" })).toBe("in-progress")
    expect(proofStatus({ conf: "A", contract: "B", verifies: "Band edges", rules: "8" })).toBe("proved")
  })
})

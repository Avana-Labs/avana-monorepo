import { describe, expect, it } from "vitest"
import schema from "../schema"
import { MemoryDatabase, type IndexMap } from "../runtime/db"
import { SandboxEngine } from "../runtime/engine"
import { SANDBOX_MUTATION_TRANSLATIONS } from "@/app/lib/sandbox-mode/translations"

const WALLET = "0x0000000000000000000000000000000000000a11"

function engine() {
  const indexes: IndexMap = {}
  for (const [table, definition] of Object.entries(schema.tables)) {
    indexes[table] = (definition as { indexes: Record<string, string[]> }).indexes
  }
  return new SandboxEngine(new MemoryDatabase(indexes), WALLET)
}

// Settings → Display name in Sandbox: Save reached a no-op, so the name never showed.
describe("Sandbox display name", () => {
  it("saves, trims to 10 characters, clears, and leaves other preference saves alone", async () => {
    const sandbox = engine()
    const save = SANDBOX_MUTATION_TRANSLATIONS["wallet/profiles:savePreferences"]
    const ctx = {
      read: (path: string, args: Record<string, unknown> = {}) => sandbox.runQuery(path, args),
      write: (path: string, args: Record<string, unknown> = {}) => sandbox.runMutation(path, args),
    }
    const name = async () => (await sandbox.runQuery("wallet/profiles:getMine", {}))?.preferences?.name

    await save({ preferences: { name: "  Christopher " } }, ctx)
    expect(await name()).toBe("Christophe")

    // The settings sync and Ask AI save other fields: they write nothing here and keep the name.
    expect(await save({ preferences: { compactNumbers: false, askAiLastThreadId: "t1" } }, ctx)).toBeNull()
    expect(await name()).toBe("Christophe")

    await save({ preferences: { name: "" } }, ctx)
    expect(await name()).toBeUndefined()
  })
})

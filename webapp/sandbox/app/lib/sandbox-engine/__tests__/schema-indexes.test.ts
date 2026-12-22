import { readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { expect, it } from "vitest"
import schema from "../schema"
import indexes from "../schema-indexes.json"

const file = resolve(__dirname, "../schema-indexes.json")

// The engine starts from schema-indexes.json alone: schema.ts is 52 KB of code a page ran in one task (105 ms on a
// desktop, PageSpeed, run-7 preview) only to read these lists. After an index change in schema.ts, write the file
// again with: UPDATE_SCHEMA_INDEXES=1 npx vitest run sandbox/app/lib/sandbox-engine/__tests__/schema-indexes.test.ts
it("lists every table's indexes as schema.ts defines them, and the engine starts without schema.ts", () => {
  const defined = Object.fromEntries(Object.entries(schema.tables).map(([table, def]) => [table, def.indexes]))
  if (process.env.UPDATE_SCHEMA_INDEXES) {
    const lines = Object.entries(defined).map(([table, lists]) => `  ${JSON.stringify(table)}: ${JSON.stringify(lists)}`)
    writeFileSync(file, `{\n${lines.join(",\n")}\n}\n`)
  }
  expect(process.env.UPDATE_SCHEMA_INDEXES ? JSON.parse(readFileSync(file, "utf8")) : indexes).toEqual(defined)
  expect(readFileSync(resolve(__dirname, "../runtime/boot.ts"), "utf8")).not.toMatch(/from "\.\.\/schema"/)
})

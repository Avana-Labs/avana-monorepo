import { describe, expect, it } from "vitest"
import {
  dedupeByStableId,
} from "@/app/lib/data/core/source-runtime"

describe("source runtime", () => {
  it("dedupes records by stable id", () => {
    const deduped = dedupeByStableId(
      [
        { id: "row-1", label: "a" },
        { id: "row-1", label: "b" },
        { id: "row-2", label: "c" },
      ],
      "activity rows",
    )

    expect(deduped).toHaveLength(2)
    expect(deduped[0]?.label).toBe("a")
    expect(deduped[1]?.label).toBe("c")
  })
})

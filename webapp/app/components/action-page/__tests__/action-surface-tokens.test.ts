import { describe, expect, it } from "vitest"
import {
  ACTION_FIELD_RADIUS_CLASS,
  ACTION_FIELD_STACK_CLASS,
  ACTION_FIELD_SURFACE_CLASS,
  ACTION_PRIMARY_SURFACE_CLASS,
  ACTION_SECONDARY_SURFACE_CLASS,
} from "@/app/components/action-page/action-surface-tokens"

describe("action surface tokens", () => {
  it("keeps action fields on one radius and density scale", () => {
    expect(ACTION_FIELD_RADIUS_CLASS).toBe("rounded-radius-xl")
    expect(ACTION_FIELD_SURFACE_CLASS).toContain("rounded-radius-xl px-4 py-3")
    // The full action page is the sidebar design at a larger size.
    expect(ACTION_FIELD_SURFACE_CLASS).toContain("group-data-[density=default]/action:py-4")
    expect(ACTION_FIELD_STACK_CLASS).toBe("flex flex-col gap-2")
  })

  it("draws the first input bordered and secondary boxes as a borderless fill", () => {
    expect(ACTION_PRIMARY_SURFACE_CLASS).toBe("border border-border bg-field-top")
    expect(ACTION_SECONDARY_SURFACE_CLASS).toBe("bg-field-bottom")
    expect(ACTION_SECONDARY_SURFACE_CLASS).not.toContain("border")
  })
})

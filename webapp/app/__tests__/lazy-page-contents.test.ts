import { describe, expect, it } from "vitest"
import { Portfolio2Content } from "@/app/portfolio-2/portfolio-2-content"

// A server page renders this through a client reference, which React already resolves lazily. Exporting the
// React.lazy object itself crashed Portfolio ("Lazy element type must resolve to a class or function").
describe("the lazy page content a server page renders", () => {
  it("is a plain function component, not a lazy object", () => {
    expect(typeof Portfolio2Content).toBe("function")
  })
})

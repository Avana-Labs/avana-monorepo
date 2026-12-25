import { describe, expect, it } from "vitest"
import { ActivityPageContent } from "@/app/activity/activity-page-content"
import { Portfolio2Content } from "@/app/portfolio-2/portfolio-2-content"

// A server page renders these through a client reference, which React already resolves lazily. Exporting the
// React.lazy object itself crashed Portfolio and Activity ("Lazy element type must resolve to a class or function").
describe("lazy page contents a server page renders", () => {
  it("are plain function components, not lazy objects", () => {
    expect(typeof Portfolio2Content).toBe("function")
    expect(typeof ActivityPageContent).toBe("function")
  })
})

import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { Sources } from "@/components/elements/sources"

afterEach(cleanup)

describe("an answer's sources", () => {
  it("link only a source that has an address", () => {
    render(
      <Sources
        open
        onOpenChange={() => {}}
        sources={[
          { domain: "docs.avana.cc", title: "Health factor", url: "https://docs.avana.cc/health", n: 1 },
          { domain: "Avana", title: "Fees", n: 2 },
        ]}
      />,
    )
    const links = screen.getAllByRole("link")
    expect(links).toHaveLength(1)
    expect(links[0]).toHaveAttribute("href", "https://docs.avana.cc/health")
    expect(screen.getByText("Fees").closest("a")).toBeNull()
    expect(screen.getByTestId("source-card")).toHaveTextContent("Fees")
  })
})

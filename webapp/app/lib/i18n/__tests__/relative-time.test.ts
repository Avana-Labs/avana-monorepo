import { describe, expect, it } from "vitest"
import { relativeTimeFormatter } from "../relative-time"

describe("relativeTimeFormatter", () => {
  it("uses the app's own words where browsers format the language as English", () => {
    const kk = relativeTimeFormatter("KK", { numeric: "always" })
    expect(kk.format(-5, "hour")).toBe("5 сағ. бұрын")
    expect(kk.format(2, "day")).toBe("2 күннен кейін")
    expect(relativeTimeFormatter("SI", { numeric: "auto" }).format(0, "minute")).toBe("දැන්")
  })

  it("picks singular or plural where the language changes the word", () => {
    const ha = relativeTimeFormatter("HA", { numeric: "always" })
    expect(ha.format(-1, "day")).toBe("kwana 1 da ya gabata")
    expect(ha.format(-3, "day")).toBe("kwanaki 3 da suka gabata")
  })

  it("leaves every other language to Intl", () => {
    const de = relativeTimeFormatter("DE", { numeric: "always" })
    expect(de.format(-5, "minute")).toBe(new Intl.RelativeTimeFormat("de", { numeric: "always" }).format(-5, "minute"))
  })
})

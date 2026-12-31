import { describe, expect, it } from "vitest"
import { formatRelativeTime } from "@/app/lib/detail-page/transaction-history"
import { compactAgo, relativeTimeFormatter } from "../relative-time"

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

  it("gives a table cell short past times where the usual words run past the column", () => {
    expect(compactAgo("DE", 5, "hour")).toBe("5 Std.")
    expect(compactAgo("DE", 1, "day")).toBe("1 Tag")
    expect(compactAgo("DE", 14, "day")).toBe("14 Tage")
    expect(compactAgo("RU", 12, "minute")).toBe("12 мин.")
    expect(compactAgo("RU", 14, "day")).toBe("14 дн.")
    expect(compactAgo("SW", 38, "second")).toBe("sek. 38")
    expect(compactAgo("SW", 14, "day")).toBe("siku 14")
    expect(compactAgo("UR", 1, "hour")).toBe("1 گھنٹہ")
    expect(compactAgo("UR", 5, "hour")).toBe("5 گھنٹے")
    expect(compactAgo("UR", 29, "day")).toBe("29 دن")
    expect(compactAgo("HA", 15, "day")).toBe("rana 15")
    expect(compactAgo("SI", 52, "minute")).toBe("මිනි. 52")
    expect(compactAgo("MY", 14, "day")).toBe("14 ရက်")
    expect(compactAgo("UZ", 1, "hour")).toBe("1 soat")
    expect(compactAgo("AZ", 14, "day")).toBe("14 gün")
    expect(compactAgo("KK", 1, "hour")).toBe("1 сағ.")
    expect(compactAgo("KY", 12, "minute")).toBe("12 мүн.")
    expect(compactAgo("LO", 1, "hour")).toBe("1 ຊມ.")
    expect(compactAgo("EN", 5, "hour")).toBeNull()
  })

  it("counts Arabic as the language does: noun, dual, plural to 10, singular after", () => {
    expect(compactAgo("AR", 1, "hour")).toBe("ساعة")
    expect(compactAgo("AR", 2, "day")).toBe("يومان")
    expect(compactAgo("AR", 5, "hour")).toBe("5 ساعات")
    expect(compactAgo("AR", 14, "day")).toBe("14 يومًا")
    expect(compactAgo("AR", 59, "minute")).toBe("59 دقيقة")
    expect(compactAgo("AR", 100, "day")).toBe("100 يوم")
  })

  it("keeps the full words when the time sits in a sentence", () => {
    const iso = new Date(Date.UTC(2026, 0, 1)).toISOString()
    const now = Date.UTC(2026, 0, 1, 5)
    expect(formatRelativeTime(iso, "DE", now)).toBe("5 Std.")
    expect(formatRelativeTime(iso, "DE", now, { inSentence: true })).toBe(
      new Intl.RelativeTimeFormat("de", { numeric: "always", style: "narrow" }).format(-5, "hour"),
    )
    expect(formatRelativeTime(iso, "EN", now)).toBe("5h ago")
  })

  it("leaves every other language to Intl", () => {
    const de = relativeTimeFormatter("DE", { numeric: "always" })
    expect(de.format(-5, "minute")).toBe(new Intl.RelativeTimeFormat("de", { numeric: "always" }).format(-5, "minute"))
  })
})

// @vitest-environment node
import { writeFile } from "node:fs/promises"
import { expect, it } from "vitest"
import OpengraphImage from "../opengraph-image"

// The share card is drawn in Diatype, the app's font: the renderer is given the font file and the card names no other.
it("draws the share card as a 1200x630 PNG with the Diatype file", async () => {
  const response = await OpengraphImage()
  const png = Buffer.from(await response.arrayBuffer())
  expect(png.subarray(1, 4).toString("ascii")).toBe("PNG")
  expect(png.readUInt32BE(16)).toBe(1200)
  expect(png.readUInt32BE(20)).toBe(630)
  if (process.env.SHARE_CARD_OUT) await writeFile(process.env.SHARE_CARD_OUT, png)
}, 60_000)

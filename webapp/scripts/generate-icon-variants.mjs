// Generates sized WebP variants of the local token/stock icons and of the quest drawings. The app draws icons at 128
// (localIconSrc); 64 and 96 stay for pages still open from an older build. Re-run after adding an icon:  node scripts/generate-icon-variants.mjs
// Output: public/<dir>/w<size>/<name>.webp for each size in ICON_VARIANT_WIDTHS.
import fs from "node:fs"
import path from "node:path"
import sharp from "sharp"

export const ICON_VARIANT_DIRS = ["public/asset-icons", "public/stock-Icons"]
export const ICON_VARIANT_WIDTHS = [64, 96, 128]

for (const dir of ICON_VARIANT_DIRS) {
  const sources = fs.readdirSync(dir).filter((file) => file.endsWith(".png"))
  for (const width of ICON_VARIANT_WIDTHS) {
    const outDir = path.join(dir, `w${width}`)
    fs.mkdirSync(outDir, { recursive: true })
    for (const file of sources) {
      await sharp(path.join(dir, file))
        .resize(width, width, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .webp({ quality: 90 })
        .toFile(path.join(outDir, file.replace(/\.png$/, ".webp")))
    }
  }
  console.log(`${dir}: ${sources.length} icons × ${ICON_VARIANT_WIDTHS.length} sizes`)
}

const drawings = "public/asset-rewards"
fs.mkdirSync(path.join(drawings, "w288"), { recursive: true })
for (const file of fs.readdirSync(drawings).filter((name) => name.endsWith(".png"))) {
  await sharp(path.join(drawings, file)).resize(288, 288, { fit: "inside" }).webp({ quality: 88 }).toFile(path.join(drawings, "w288", file.replace(/\.png$/, ".webp")))
}

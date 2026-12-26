/**
 * Vercel "Ignored Build Step".
 *
 * Build CPU is billed per minute and every push to every branch triggered a full Next
 * build, so doc/test-only commits were costing the same as a real deploy. This skips a
 * build only when EVERY changed path provably cannot alter the deployed output.
 *
 * Contract (Vercel): exit 1 => run the build, exit 0 => skip it.
 *
 * FAIL-SAFE BY DESIGN: the default is always to build. We skip only when the diff is
 * readable AND every path in it is outside the webapp's inputs or matches the allowlist
 * below. A missing commit (shallow clone), a git error or an unrecognised path all build.
 * The diff runs from the last deployed commit (Vercel's VERCEL_GIT_PREVIOUS_SHA), so a
 * push of many commits is judged whole; without it, from the commit's parent.
 * Wrongly skipping a deploy is far more expensive than wrongly running one.
 */
import { execFileSync } from "node:child_process"
import process from "node:process"
import { pathToFileURL } from "node:url"

/** Deliberately NOT here — each of these can alter the build output or the deployed files: `convex/**`     — `convex/_generated/api` is imported for types at build time `public/**`     — shipped as static assets `scripts/**`    — `run-next.mjs` wraps the build itself lockfiles, configs, and anything under `app/` or `components/` */
const IGNORABLE = [
  /^docs\//,
  /^\.github\//,
  /^\.vscode\//,
  /^\.idea\//,
  /\.md$/,
  /(^|\/)__tests__\//,
  /\.test\.[cm]?[jt]sx?$/,
  /\.spec\.[cm]?[jt]sx?$/,
  /^e2e\//,
  /^\.gitignore$/,
  /^\.prettierignore$/,
  /^LICENSE$/,
]

/** What the webapp is built from, as repo paths: itself, its `file:` packages, and the repo's root files (lockfile, workspace config). */
const INPUTS = [/^webapp\//, /^services\/convex\//, /^packages\/protocol\//, /^[^/]+$/]

/** The changed repo paths that can alter the deployed webapp. */
export function buildRelevant(changed) {
  return changed.filter((file) => INPUTS.some((input) => input.test(file)) && !IGNORABLE.some((pattern) => pattern.test(file.replace(/^webapp\//, ""))))
}

/**
 * Whether to build, from the branch and the paths changed since the last deployment (null: the diff could not be read).
 * Production builds only for a change to the webapp's inputs; a contracts-only merge is skipped.
 */
export function decide({ env, changed }) {
  const branch = env.VERCEL_GIT_COMMIT_REF ?? ""
  const production = env.VERCEL_ENV === "production" || branch === "main"
  if (!production && !branch.startsWith("preview/")) return { build: false, reason: `branch ${branch || "(unknown)"} is not main or preview/*` }
  if (changed === null) return { build: true, reason: "could not read the diff (shallow clone or first commit)" }
  if (changed.length === 0) return { build: true, reason: "empty diff" }
  const relevant = buildRelevant(changed)
  if (relevant.length > 0) return { build: true, reason: `${relevant.length} build-relevant file(s), e.g. ${relevant.slice(0, 3).join(", ")}` }
  return { build: false, reason: `${changed.length} file(s) changed, none of them a webapp input` }
}

/** Repo paths changed from `base` (the last deployed commit, else the parent) to HEAD; null when git cannot say. */
function changedSince(base) {
  try {
    // Vercel clones with some depth; a base outside it throws and the build runs.
    const out = execFileSync("git", ["diff", "--name-only", base, "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
    return out.split("\n").filter(Boolean)
  } catch {
    return null
  }
}

function main() {
  const previous = process.env.VERCEL_GIT_PREVIOUS_SHA
  const base = previous && /^[0-9a-f]{7,40}$/i.test(previous) ? previous : "HEAD^"
  const branch = process.env.VERCEL_GIT_COMMIT_REF ?? ""
  const needsDiff = process.env.VERCEL_ENV === "production" || branch === "main" || branch.startsWith("preview/")
  const verdict = decide({ env: process.env, changed: needsDiff ? changedSince(base) : [] })
  process.stdout.write(`${verdict.build ? "BUILD" : "SKIP"}: ${verdict.reason}\n`)
  // Contract (Vercel): exit 1 => run the build, exit 0 => skip it.
  process.exit(verdict.build ? 1 : 0)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main()

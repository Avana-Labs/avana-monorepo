import type { Metadata } from "next"
import { buildSeoMetadata } from "@/app/lib/seo-metadata"
import { CERTORA_PROOFS, proofStatus, REPO_URL } from "@/app/lib/audits/proofs"

export const metadata: Metadata = buildSeoMetadata({
  title: "Audits & Proofs",
  description: "Audit status, formal verification and security tooling of the Avana contracts.",
  path: "/audits",
  index: true,
  keywords: ["Avana audits", "formal verification", "Certora", "security"],
})

const TREE = `${REPO_URL}/tree/main`
const BLOB = `${REPO_URL}/blob/main`

/** README text without its markdown: backticks dropped, links reduced to their text. */
function plain(text: string) {
  return text.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/`/g, "")
}

const TOOLING = [
  { name: "Fast security tier (every contracts pull request)", detail: "Slither, Aderyn, Semgrep, solhint, 4naly3er, storage-layout and Certora methods checks", href: `${BLOB}/contracts/script/security-fast.sh` },
  { name: "Slow tier (by hand)", detail: "Echidna, Medusa, Halmos, hevm and Mythril, one job per target", href: `${BLOB}/.github/workflows/security-slow.yml` },
  { name: "Mutation testing", detail: "slither-mutate, Gambit and Necessist per layer", href: `${BLOB}/.github/workflows/mutation-gate.yml` },
  { name: "Foundry suites", detail: "Fuzz and invariant tests; fork tests on Ethereum and Base", href: `${BLOB}/.github/workflows/contracts.yml` },
] as const

/**
 * Audits & Proofs: what the repository shows about the contracts' verification, row by row from its own records
 * (docs/audit and contracts/certora), with each proof's status as the repository states it.
 */
export default function AuditsPage() {
  const proved = CERTORA_PROOFS.filter((row) => proofStatus(row) === "proved").length

  return (
    <main className="container mx-auto px-3 py-6 sm:px-4 md:py-10">
      <div className="mx-auto max-w-[960px] space-y-12">
        <header className="space-y-3">
          <h1 className="text-[26px] font-medium tracking-[-0.01em] text-foreground">Audits &amp; Proofs</h1>
          <p className="max-w-[680px] text-[15px] text-muted-foreground">
            The Avana contracts are open source. This page lists the verification evidence in the repository and the
            status of each proof as the repository records it.
          </p>
        </header>

        <section className="space-y-3">
          <h2 className="text-[18px] text-foreground">Audit status</h2>
          <ul className="list-disc space-y-1.5 ps-5 text-[14px] text-muted-foreground">
            <li>An internal audit is in progress: a manual review of the code and an automated review.</li>
            <li>There has been no external audit yet. When the internal steps finish, the audit opens to external auditors and to the public.</li>
            <li>
              The bug bounty has not started. Until it does, report a vulnerability as{" "}
              <a className="text-brand hover:underline" href={`${BLOB}/SECURITY.md`} target="_blank" rel="noopener noreferrer">
                SECURITY.md
              </a>{" "}
              describes.
            </li>
          </ul>
        </section>

        <section className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-[18px] text-foreground">Formal verification (Certora)</h2>
            <p className="text-[13px] text-muted-foreground">
              {proved} of {CERTORA_PROOFS.length} confs proved
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-[13px]">
              <thead>
                <tr className="border-b border-border text-muted-foreground">
                  <th className="py-2 pe-3 text-start font-normal">Conf</th>
                  <th className="py-2 pe-3 text-start font-normal">Contract</th>
                  <th className="py-2 pe-3 text-start font-normal">Verifies</th>
                  <th className="py-2 pe-3 text-end font-normal">Rules</th>
                  <th className="py-2 text-end font-normal">Status</th>
                </tr>
              </thead>
              <tbody>
                {CERTORA_PROOFS.map((row) => {
                  const status = proofStatus(row)
                  return (
                    <tr key={row.conf} className="border-b border-border align-top last:border-b-0">
                      <td className="py-2.5 pe-3">
                        <a
                          className="font-data text-brand hover:underline"
                          href={`${BLOB}/contracts/certora/conf/${row.conf}.conf`}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {row.conf}
                        </a>
                      </td>
                      <td className="py-2.5 pe-3 font-data text-foreground">{row.contract}</td>
                      <td className="py-2.5 pe-3 text-muted-foreground">{plain(row.verifies.replace(/^In progress, not yet proved: /i, ""))}</td>
                      <td className="py-2.5 pe-3 text-end tabular-nums text-foreground">{row.rules}</td>
                      <td className="py-2.5 text-end">
                        <span
                          className={
                            status === "proved"
                              ? "rounded-full bg-emerald-500/10 px-2 py-0.5 text-[12px] text-emerald-600 dark:text-emerald-400"
                              : "rounded-full bg-amber-500/10 px-2 py-0.5 text-[12px] text-amber-600 dark:text-amber-400"
                          }
                        >
                          {status === "proved" ? "Proved" : "In progress"}
                        </span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <p className="text-[13px] text-muted-foreground">
            Rules and the proof method:{" "}
            <a className="text-brand hover:underline" href={`${BLOB}/contracts/certora/README.md`} target="_blank" rel="noopener noreferrer">
              contracts/certora/README.md
            </a>
            . Specs:{" "}
            <a className="text-brand hover:underline" href={`${TREE}/contracts/certora/specs`} target="_blank" rel="noopener noreferrer">
              contracts/certora/specs
            </a>
            .
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-[18px] text-foreground">Security tooling</h2>
          <ul className="divide-y divide-border rounded-md border border-border">
            {TOOLING.map((tool) => (
              <li key={tool.name} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                <div>
                  <p className="text-[14px] text-foreground">{tool.name}</p>
                  <p className="text-[13px] text-muted-foreground">{tool.detail}</p>
                </div>
                <a className="text-[13px] text-brand hover:underline" href={tool.href} target="_blank" rel="noopener noreferrer">
                  View ↗
                </a>
              </li>
            ))}
          </ul>
          <p className="text-[13px] text-muted-foreground">
            Index of the evidence:{" "}
            <a className="text-brand hover:underline" href={`${BLOB}/docs/audit/README.md`} target="_blank" rel="noopener noreferrer">
              docs/audit/README.md
            </a>
          </p>
        </section>
      </div>
    </main>
  )
}

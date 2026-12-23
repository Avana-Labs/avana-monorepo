"use client"

import { useTranslation } from "@/app/lib/i18n/use-translation"

/** The app's own error state: never a raw stack trace, in development too (a Convex error's trace overran the card). */
export default function AskAIError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const { t } = useTranslation()
  return (
    <main className="flex min-h-[calc(100dvh-56px)] items-center justify-center px-6 py-12 lg:min-h-[calc(100dvh-80px)]">
      <div className="max-w-md rounded-2xl border border-border bg-card p-8 text-center">
        <h1 className="text-xl font-medium tracking-[-0.02em]">{t("Ask AI couldn't load")}</h1>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">{t("Your Avana positions were not changed.")}</p>
        <button
          type="button"
          onClick={reset}
          className="mt-6 rounded-full bg-brand px-5 py-2.5 text-sm font-medium text-brand-foreground"
        >
          {t("Try again")}
        </button>
      </div>
    </main>
  )
}

import type { Metadata } from "next"
import { localizedTitle } from "@/app/lib/i18n/server-title"
import { TransactionReceiptPage } from "./transaction-receipt-page"

export async function generateMetadata(): Promise<Metadata> {
  return { title: await localizedTitle("Transaction receipt"), description: "View a transaction receipt." }
}

export default async function TransactionPage({ params }: { params: Promise<{ hash: string }> }) {
  const { hash } = await params
  return <TransactionReceiptPage hash={decodeURIComponent(hash)} />
}

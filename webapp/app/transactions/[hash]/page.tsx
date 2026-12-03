import type { Metadata } from "next"
import { TransactionReceiptPage } from "./transaction-receipt-page"

export const metadata: Metadata = {
  title: "Transaction receipt",
  description: "View a transaction receipt.",
}

export default async function TransactionPage({ params }: { params: Promise<{ hash: string }> }) {
  const { hash } = await params
  return <TransactionReceiptPage hash={decodeURIComponent(hash)} />
}

"use client"

import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { AVANA_EXTERNAL_LINKS } from "@/app/components/external-links"
import { ArrowUpRight } from "@/app/components/icons"
import {
  SUPPORT_MESSAGE_MAX,
  SUPPORT_MESSAGE_MIN,
  SupportUnavailableError,
  submitSupportRequest,
  supportErrorCode,
} from "@/app/lib/support/submit-support-request"

type SupportArticle = {
  title: string
  body: string
}

type SupportTopic = {
  value: string
  label: string
  articles: SupportArticle[]
}

type SupportCategory = {
  value: string
  label: string
  topics: SupportTopic[]
}

type Translate = (key: string) => string

/** The docs page each topic's articles come from; a topic the docs do not cover keeps its articles as text. */
const TOPIC_DOCS: Readonly<Record<string, string>> = {
  "what-is-avana": "/developers/introduction",
  "how-earn-works": "/developers/architecture/lend-spoke",
  "what-is-umbrella": "/developers/safety/insurance",
  "cannot-withdraw": "/developers/architecture/lend-spoke",
  "capacity-calculation": "/developers/architecture/collateral-factors",
  "borrow-apy": "/developers/introduction/key-concepts",
  "capacity-changes": "/developers/integrations/price-oracles",
  "multiple-positions": "/developers/introduction/key-concepts",
  "health-factor": "/developers/architecture/health-factor",
  "liquidation-flow": "/developers/liquidation/flow",
  "low-health": "/developers/getting-started/manage-loans",
  "how-loop-works": "/newsroom/yield-looping-playbook",
  "loop-close": "/developers/getting-started/manage-loans",
  "loop-health": "/developers/architecture/health-factor",
  "interface-fees": "/developers/architecture/platform-fees",
  "fee-changes": "/developers/architecture/platform-fees",
  "main-risks": "/developers/safety",
  "security-guidance": "/developers/reference/security",
}

function topicDocsHref(topic: string): string | null {
  const path = TOPIC_DOCS[topic]
  return path ? `${AVANA_EXTERNAL_LINKS.home}${path}` : null
}

/** Built with literal `t("…")` keys so i18n parity extracts every support string. */
function getSupportCategories(t: Translate): SupportCategory[] {
  return [
    {
      value: "core-concepts",
      label: t("Core Concepts"),
      topics: [
        {
          value: "what-is-avana",
          label: t("What is Avana?"),
          articles: [
            {
              title: t("Protocol overview"),
              body: t("Avana is built on Aave V4's Hub and Spokes: deposit to earn, borrow against LP positions, leverage and swap in one app."),
            },
            {
              title: t("Why it exists"),
              body: t(
                "The goal is to let liquidity providers borrow against active positions without unwinding the pool position first.",
              ),
            },
          ],
        },
        {
          value: "what-is-sandbox",
          label: t("What is Sandbox?"),
          articles: [
            {
              title: t("Sandbox"),
              body: t("Sandbox is a practice copy of Avana with test balances. Every action works and no real money moves."),
            },
            {
              title: t("Testnet"),
              body: t("Sepolia is Ethereum's public testnet: connect a wallet and claim test tokens to try the same actions on chain."),
            },
          ],
        },
      ],
    },
    {
      value: "earn-umbrella",
      label: t("Earn & Umbrella"),
      topics: [
        {
          value: "how-earn-works",
          label: t("How does Earn work?"),
          articles: [
            {
              title: t("Deposit APY"),
              body: t(
                "Deposit an asset into the Hub to earn its Deposit APY, paid by borrowers. The green +X% under it is what their risk premiums add.",
              ),
            },
            {
              title: t("Withdraw"),
              body: t("Withdraw any time the Hub has the liquidity to pay it out."),
            },
          ],
        },
        {
          value: "what-is-umbrella",
          label: t("What is Umbrella?"),
          articles: [
            {
              title: t("Staking reward"),
              body: t("Stake in Umbrella to cover the Hub's bad debt and earn its staking reward."),
            },
            {
              title: t("Cooldown"),
              body: t("To unstake, start a cooldown. When it ends, withdraw within the window."),
            },
          ],
        },
        {
          value: "cannot-withdraw",
          label: t("I can't withdraw"),
          articles: [
            {
              title: t("Hub liquidity"),
              body: t("Withdrawals are paid from what the Hub has not lent out. When that is low, withdraw less or try again later."),
            },
            {
              title: t("Cooldown"),
              body: t("To unstake, start a cooldown. When it ends, withdraw within the window."),
            },
          ],
        },
      ],
    },
    {
      value: "borrowing-capacity",
      label: t("Borrowing Capacity & Valuation"),
      topics: [
        {
          value: "capacity-calculation",
          label: t("How is borrowing capacity calculated?"),
          articles: [
            {
              title: t("Adjusted collateral value"),
              body: t("Each pledged LP is valued on its own, then its Max LTV sets how much of that value you can borrow."),
            },
            {
              title: t("Safe max"),
              body: t("Safe max stops at a health factor of 1.10, a little below Max LTV × the LP's value."),
            },
          ],
        },
        {
          value: "borrow-apy",
          label: t("What makes up my Borrow APY?"),
          articles: [
            {
              title: t("Base APY"),
              body: t("The base rate follows the Hub's utilization: the more is borrowed, the higher it goes."),
            },
            {
              title: t("Risk premium"),
              body: t("Your collateral adds a risk premium, the green +X% under the rate. Safer collateral pays less."),
            },
          ],
        },
        {
          value: "capacity-changes",
          label: t("Why did my capacity change?"),
          articles: [
            {
              title: t("Market movement"),
              body: t("Capacity can change when the underlying assets move or when recoverable value shifts."),
            },
            {
              title: t("Risk settings"),
              body: t("Max LTV and a market's other risk settings can also change the amount shown."),
            },
          ],
        },
        {
          value: "transaction-failed",
          label: t("My transaction failed"),
          articles: [
            {
              title: t("Common causes"),
              body: t("A transaction can fail when prices move before it lands, the wallet runs out of gas, or the amount passes your limit."),
            },
            {
              title: t("Try again"),
              body: t("Check the amount and the network fee, then send it again."),
            },
          ],
        },
        {
          value: "multiple-positions",
          label: t("Can one account use multiple LP positions?"),
          articles: [
            {
              title: t("Multiple positions"),
              body: t(
                "Yes. A single account can combine supported LP positions so long as each position passes the protocol's checks.",
              ),
            },
            {
              title: t("Per-position risk"),
              body: t(
                "Each position is evaluated on its own terms before being included in the final borrowing capacity.",
              ),
            },
          ],
        },
      ],
    },
    {
      value: "health-liquidation",
      label: t("Health & Liquidation"),
      topics: [
        {
          value: "health-factor",
          label: t("What is the health factor?"),
          articles: [
            {
              title: t("How to read health"),
              body: t(
                "Health factor expresses the relationship between adjusted collateral value and outstanding debt inside one Borrow Spoke.",
              ),
            },
            {
              title: t("What it means for users"),
              body: t(
                "As the buffer shrinks, the position becomes more exposed to liquidation if market conditions move against it.",
              ),
            },
          ],
        },
        {
          value: "liquidation-flow",
          label: t("When can liquidation happen?"),
          articles: [
            {
              title: t("Triggers"),
              body: t(
                "If market moves weaken health enough, the position can become liquidatable under the spoke's rules.",
              ),
            },
            {
              title: t("What happens next"),
              body: t(
                "The spoke monitors risk continuously and routes liquidation behavior while the Hub keeps reserves coordinated.",
              ),
            },
          ],
        },
        {
          value: "low-health",
          label: t("My health factor is low"),
          articles: [
            {
              title: t("Add collateral"),
              body: t("Pledge more collateral or repay part of the debt to raise your health factor."),
            },
            {
              title: t("Price moves"),
              body: t("Prices keep moving after you borrow, so check your health factor when markets move fast."),
            },
          ],
        },
      ],
    },
    {
      value: "loop",
      label: t("Leverage"),
      topics: [
        {
          value: "how-loop-works",
          label: t("How does Leverage work?"),
          articles: [
            {
              title: t("Leverage"),
              body: t("Leverage borrows against your position and adds the loan back to it in one transaction, up to the market's leverage."),
            },
            {
              title: t("Net APY"),
              body: t("Net APY is the collateral's yield at your leverage, less what the debt costs."),
            },
          ],
        },
        {
          value: "loop-pending",
          label: t("My Leverage position is pending"),
          articles: [
            {
              title: t("Pending transaction"),
              body: t("A Leverage position is pending until the network confirms it. Its receipt updates once it lands."),
            },
            {
              title: t("Still pending"),
              body: t("If it stays pending for long, speed it up or cancel it in your wallet, then try again."),
            },
          ],
        },
        {
          value: "loop-close",
          label: t("I can't close or deleverage"),
          articles: [
            {
              title: t("Close position"),
              body: t("Closing swaps collateral back to repay the debt in one transaction, so the pool needs the liquidity for that swap."),
            },
            {
              title: t("Smaller steps"),
              body: t("If it fails, deleverage part of it first or try again later."),
            },
          ],
        },
        {
          value: "loop-health",
          label: t("Why did my health factor drop?"),
          articles: [
            {
              title: t("Price and interest"),
              body: t("Health falls when the collateral's price moves against the debt, or as the debt grows with interest."),
            },
            {
              title: t("Raise it"),
              body: t("Deleverage or repay part of the debt to raise it."),
            },
          ],
        },
      ],
    },
    {
      value: "swap-rewards",
      label: t("Swap & Rewards"),
      topics: [
        {
          value: "how-swap-works",
          label: t("How does Swap work?"),
          articles: [
            {
              title: t("Price impact"),
              body: t("The review shows the price impact and the least you will receive before you confirm."),
            },
            {
              title: t("Avana fee"),
              body: t("Each swap pays the Avana fee, shown before you confirm."),
            },
          ],
        },
        {
          value: "swap-less",
          label: t("My swap got less than expected"),
          articles: [
            {
              title: t("Price impact"),
              body: t("A large swap in a small pool moves its price against you. Swap less, or in parts, for a better rate."),
            },
            {
              title: t("Max slippage"),
              body: t("Max slippage in Settings caps how far the price can move before the swap is refused."),
            },
          ],
        },
        {
          value: "how-rewards-work",
          label: t("How do Rewards work?"),
          articles: [
            {
              title: t("AVA points"),
              body: t("Earn AVA from quests, from the Avana fee you pay (1 AVA per $1) and from each month as a member."),
            },
            {
              title: t("Redeem"),
              body: t("Redeem AVA for a lower Avana fee for a set time."),
            },
          ],
        },
      ],
    },
    {
      value: "fees-policy",
      label: t("Fees"),
      topics: [
        {
          value: "interface-fees",
          label: t("What does Avana charge?"),
          articles: [
            {
              title: t("Avana fee"),
              body: t(
                "Avana charges 10 bps (0.10%) of each action that moves value, shown before you confirm. A cooldown or a redemption pays none.",
              ),
            },
            {
              title: t("Network fee"),
              body: t("The network fee is separate: it pays for gas and goes to the network, not to Avana."),
            },
          ],
        },
        {
          value: "fee-changes",
          label: t("Can the fee change?"),
          articles: [
            {
              title: t("Fee discount"),
              body: t("Your time as a member and redeemed AVA lower the rate."),
            },
            {
              title: t("Max fee"),
              body: t("Avana can change the rate, but never above 25 bps (0.25%) without a new governance vote."),
            },
          ],
        },
      ],
    },
    {
      value: "risk-security",
      label: t("Risk & Security"),
      topics: [
        {
          value: "main-risks",
          label: t("What are the main risks?"),
          articles: [
            {
              title: t("Market and liquidity risk"),
              body: t(
                "The main risks are market moves in the underlying assets, impermanent loss, and range drift for concentrated positions.",
              ),
            },
            {
              title: t("Liquidation risk"),
              body: t(
                "If the health buffer weakens while debt remains outstanding, the position can become liquidatable.",
              ),
            },
          ],
        },
        {
          value: "security-guidance",
          label: t("How should I think about security?"),
          articles: [
            {
              title: t("Protocol guidance"),
              body: t(
                "Use the same caution you would for any LP position and follow the protocol's risk guidance closely.",
              ),
            },
            {
              title: t("Support request"),
              body: t("If something looks off, send the details and our team can help you triage the issue."),
            },
          ],
        },
      ],
    },
  ]
}

type SendStatus = "idle" | "sending" | "sent" | "error"

/** Longest drafted message taken from the URL. */
const MAX_PREFILL = 1_000

function sendErrorText(error: unknown, t: Translate) {
  if (error instanceof SupportUnavailableError) return t("Support requests are not set up on this server yet.")
  if (supportErrorCode(error) === "RATE_LIMITED") {
    return t("Too many support requests in the last hour. Try again later.")
  }
  return t("Something went wrong. Please try again.")
}

/** Requests are stored in Convex (`submitSupportRequest`) in every network mode, with or without a signed-in wallet, and the confirmation shows only once the backend has the request. */
/**
 * The Category and Topic lists open below their field, in the room down to the footer, and scroll there: flipped up
 * where they did not fit below, they covered the site header.
 */
const LIST_BELOW = {
  side: "bottom",
  avoidCollisions: false,
  collisionPadding: { top: 8, bottom: 40 },
  className: "max-h-[min(420px,var(--radix-select-content-available-height))]",
} as const

export function SupportCenterClient() {
  const { t } = useTranslation()
  const [stage, setStage] = useState<1 | 2 | 3>(1)
  const [categoryValue, setCategoryValue] = useState("")
  const [topicValue, setTopicValue] = useState("")
  const [message, setMessage] = useState("")
  const [prefill, setPrefill] = useState("")
  useEffect(() => {
    const drafted = new URLSearchParams(window.location.search).get("message")?.trim().slice(0, MAX_PREFILL) ?? ""
    if (!drafted) return
    setPrefill(drafted)
    setMessage(drafted)
  }, [])
  const [sendStatus, setSendStatus] = useState<SendStatus>("idle")
  const [sendError, setSendError] = useState<string | null>(null)

  const categories = useMemo(() => getSupportCategories(t), [t])
  const selectedCategory = useMemo(
    () => categories.find((category) => category.value === categoryValue),
    [categories, categoryValue],
  )
  const selectedTopic = useMemo(
    () => selectedCategory?.topics.find((topic) => topic.value === topicValue),
    [selectedCategory, topicValue],
  )

  const hasArticles = Boolean(selectedTopic && stage >= 2)
  const docsHref = selectedTopic ? topicDocsHref(selectedTopic.value) : null
  const canContinue = Boolean(selectedTopic)
  const canSend = message.trim().length >= SUPPORT_MESSAGE_MIN && sendStatus !== "sending"
  const footerLabel = stage === 3 ? (sendStatus === "sending" ? t("Sending…") : t("Send")) : t("Continue")

  const handleCategoryChange = (value: string) => {
    setCategoryValue(value)
    setTopicValue("")
    setMessage(prefill)
    setStage(2)
  }

  const handleTopicChange = (value: string) => {
    setTopicValue(value)
    setMessage(prefill)
  }

  const handleBack = () => {
    if (stage === 3) {
      setStage(2)
      return
    }

    if (topicValue) {
      setTopicValue("")
      setMessage(prefill)
      return
    }

    if (categoryValue) {
      setCategoryValue("")
      setTopicValue("")
      setMessage(prefill)
      setStage(1)
    }
  }

  const handleContinue = () => {
    if (canContinue) {
      setStage(3)
    }
  }

  const handleSend = useCallback(async () => {
    if (!selectedCategory || !selectedTopic || message.trim().length < SUPPORT_MESSAGE_MIN) return
    setSendStatus("sending")
    setSendError(null)
    try {
      await submitSupportRequest({
        category: selectedCategory.value,
        categoryLabel: selectedCategory.label,
        topic: selectedTopic.value,
        topicLabel: selectedTopic.label,
        message: message.trim(),
      })
      setSendStatus("sent")
    } catch (error) {
      setSendStatus("error")
      setSendError(sendErrorText(error, t))
    }
  }, [message, selectedCategory, selectedTopic, t])

  const handleReset = useCallback(() => {
    setStage(1)
    setCategoryValue("")
    setTopicValue("")
    setMessage("")
    setPrefill("")
    setSendStatus("idle")
    setSendError(null)
  }, [])

  useLayoutEffect(() => {
    if (sendStatus !== "sent") return
    return handleReset
  }, [handleReset, sendStatus])

  return (
    // No min height of its own: the site's column already fills the screen, and 100vh less 56px overran the header and the Sandbox banner, so the page scrolled 89px with nothing below.
    <main className="bg-background text-foreground">
      <div className="mx-auto w-full max-w-[960px] px-4 pb-16 pt-8 sm:px-6 sm:pt-12 lg:px-8">
        <header className="border-b border-border pb-6 sm:pb-8">
          <h1 className="max-w-[20ch] text-[24px] font-medium leading-[1.15] tracking-[-0.03em] sm:text-[28px]">
            {t("How can we help?")}
          </h1>
        </header>

        <div className="mt-6 grid gap-7 sm:mt-8 lg:grid-cols-[210px_minmax(0,1fr)] lg:gap-14">
          <aside aria-label={t("Support progress")} className="lg:border-r lg:border-border lg:pr-8">
            <ol className="grid grid-cols-3 gap-2 lg:flex lg:flex-col lg:gap-6">
              {[
                [t("Choose topic"), stage >= 1],
                [t("Review resources"), Boolean(selectedTopic)],
                [t("Contact support"), stage === 3],
              ].map(([label, isActive], index) => (
                <li key={label as string} className="flex min-w-0 flex-col gap-2 lg:flex-row lg:items-center lg:gap-3">
                  <span
                    className={`flex size-7 shrink-0 items-center justify-center rounded-full border text-[12px] font-medium ${
                      isActive
                        ? "border-brand bg-brand text-white"
                        : "border-border bg-background text-muted-foreground"
                    }`}
                  >
                    {index + 1}
                  </span>
                  <span
                    className={`text-[11px] font-medium leading-tight sm:text-[12px] lg:text-[14px] ${
                      isActive ? "text-foreground" : "text-muted-foreground"
                    }`}
                  >
                    {label as string}
                  </span>
                </li>
              ))}
            </ol>
          </aside>

          <section className="min-w-0">
            {sendStatus === "sent" ? (
              <div className="max-w-[560px]">
                <div role="status" className="rounded-radius-md border border-border bg-card p-6 sm:p-8">
                  <div className="flex size-11 items-center justify-center rounded-full bg-brand-light/40 text-[hsl(var(--brand))]">
                    <svg viewBox="0 0 24 24" fill="none" className="size-6" aria-hidden>
                      <path
                        d="M5 13l4 4L19 7"
                        stroke="currentColor"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </div>
                  <h2 className="mt-4 text-[22px] font-medium tracking-[-0.03em] text-foreground sm:text-[24px]">
                    {t("Request received")}
                  </h2>
                  <p className="mt-2 text-[15px] leading-6 text-muted-foreground">
                    {t("Thanks — we’ve logged your message about")}{" "}
                    <span className="font-medium text-foreground">{selectedTopic?.label}</span>{" "}
                    {t("and the Avana team will read it. You can submit another request any time.")}
                  </p>
                  <Button
                    type="button"
                    onClick={handleReset}
                    className="mt-6 h-10 rounded-xs bg-brand px-5 text-[14px] font-medium text-white hover:bg-brand/90"
                  >
                    {t("Submit another request")}
                  </Button>
                </div>
              </div>
            ) : stage !== 3 ? (
              <div className="max-w-[560px] space-y-6 sm:space-y-7">
                <div>
                  <h2 className="text-[22px] font-medium tracking-[-0.03em] text-foreground sm:text-[24px]">
                    {t("Tell us what happened")}
                  </h2>
                  <p className="mt-2 text-[15px] leading-6 text-muted-foreground">
                    {t("Choose the closest match so we can show the most relevant guidance first.")}
                  </p>
                </div>

                <div className="space-y-5">
                  <div className="space-y-2">
                    <label htmlFor="support-category" className="block text-[14px] font-medium text-foreground">
                      {t("Category")}
                    </label>
                    <Select value={categoryValue} onValueChange={handleCategoryChange}>
                      <SelectTrigger
                        id="support-category"
                        className="h-11 w-full border-border bg-background px-3.5 text-[16px] font-normal shadow-none sm:text-[15px]"
                      >
                        <SelectValue placeholder={t("Select...")} />
                      </SelectTrigger>
                      <SelectContent {...LIST_BELOW}>
                        {categories.map((category) => (
                          <SelectItem
                            key={category.value}
                            value={category.value}
                            className="py-3 text-[15px] font-normal"
                          >
                            {category.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  {categoryValue ? (
                    <div className="space-y-2">
                      <label htmlFor="support-topic" className="block text-[14px] font-medium text-foreground">
                        {t("Topic")}
                      </label>
                      <Select value={topicValue} onValueChange={handleTopicChange}>
                        <SelectTrigger
                          id="support-topic"
                          className="h-11 w-full border-border bg-background px-3.5 text-[16px] font-normal shadow-none sm:text-[15px]"
                        >
                          <SelectValue placeholder={t("Select...")} />
                        </SelectTrigger>
                        <SelectContent {...LIST_BELOW}>
                          {selectedCategory?.topics.map((topic) => (
                            <SelectItem key={topic.value} value={topic.value} className="py-3 text-[15px] font-normal">
                              {topic.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  ) : null}
                </div>

                {hasArticles ? (
                  <div className="border-y border-border py-5">
                    <h3 className="text-[15px] font-semibold text-foreground">{t("Recommended articles")}</h3>
                    <div className="mt-3 divide-y divide-border">
                      {selectedTopic?.articles.map((article) => (
                        <div key={article.title} className="py-3">
                          {docsHref ? (
                            // The docs live on the website: a new tab keeps the support form as it is.
                            <a
                              href={docsHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[15px] font-medium text-foreground hover:text-brand hover:underline"
                            >
                              {article.title}
                              <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                            </a>
                          ) : (
                            <div className="text-[15px] font-medium text-foreground">{article.title}</div>
                          )}
                          <p className="mt-1 max-w-[56ch] text-[13px] leading-5 text-muted-foreground">
                            {article.body}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="max-w-[560px] space-y-6 sm:space-y-7">
                <div className="border-b border-border pb-5">
                  <h2 className="text-[22px] font-medium tracking-[-0.03em] text-foreground sm:text-[24px]">
                    {t("Contact support")}
                  </h2>
                  <p className="mt-2 text-[15px] leading-6 text-muted-foreground">
                    {/* A question reads after a colon ("Tell us more about: What is Avana?"). */}
                    {t("Tell us more about")}
                    {/\?$/.test(selectedTopic?.label ?? "") ? ":" : null}{" "}
                    <span className="font-medium text-foreground">{selectedTopic?.label}</span>
                    {/* A topic asked as a question keeps its own mark: "…the health factor?." had a stray period. */}
                    {/[.?!]$/.test(selectedTopic?.label ?? "") ? null : "."}
                  </p>
                </div>

                <dl className="grid gap-x-6 gap-y-3 text-[13px] sm:grid-cols-2">
                  <div>
                    <dt className="font-medium text-muted-foreground">{t("Category")}</dt>
                    <dd className="mt-1 text-foreground">{selectedCategory?.label}</dd>
                  </div>
                  <div>
                    <dt className="font-medium text-muted-foreground">{t("Topic")}</dt>
                    <dd className="mt-1 text-foreground">{selectedTopic?.label}</dd>
                  </div>
                </dl>

                <div className="space-y-2">
                  <label htmlFor="support-message" className="block text-[14px] font-medium text-foreground">
                    {t("Describe the issue")}
                  </label>
                  <textarea
                    id="support-message"
                    value={message}
                    maxLength={SUPPORT_MESSAGE_MAX}
                    onChange={(event) => setMessage(event.target.value)}
                    className="h-[220px] w-full resize-none rounded-radius-sm border border-border bg-background px-3.5 py-3 text-[16px] leading-6 text-foreground outline-none transition-colors placeholder:text-muted-foreground/70 focus:border-brand focus:ring-2 focus:ring-brand-light/50 sm:h-[260px] sm:text-[15px]"
                    placeholder={t(
                      "Include what you were trying to do, what happened, and any transaction or market details that may help.",
                    )}
                  />
                </div>
              </div>
            )}

            {sendStatus !== "sent" ? (
              <>
                {sendStatus === "error" && sendError ? (
                  <p
                    role="alert"
                    className="mt-5 max-w-[560px] rounded-radius-sm border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-[13px] leading-5 text-rose-600 dark:text-rose-400"
                  >
                    {sendError}
                  </p>
                ) : null}
                <div className="mt-7 flex max-w-[560px] items-center justify-between gap-3 border-t border-border pt-5 sm:mt-9">
                  {/* Step 1 has nothing to go back to: picking a category alone is still step 1 (no topic yet). */}
                  {stage === 3 || selectedTopic ? (
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={handleBack}
                      disabled={sendStatus === "sending"}
                      className="h-10 px-0 text-[14px] font-medium text-brand hover:bg-transparent hover:text-brand/80 sm:h-9"
                    >
                      {t("Back")}
                    </Button>
                  ) : null}

                  <Button
                    type="button"
                    onClick={stage === 3 ? handleSend : handleContinue}
                    disabled={stage !== 3 ? !canContinue : !canSend}
                    className="ms-auto h-10 rounded-xs bg-brand px-5 text-[14px] font-medium text-white hover:bg-brand/90 disabled:cursor-not-allowed disabled:bg-surface-inset disabled:text-muted-foreground sm:h-9"
                  >
                    {footerLabel}
                  </Button>
                </div>
              </>
            ) : null}
          </section>
        </div>
      </div>
    </main>
  )
}

import { ASK_AI_ROOT_CLASS, AskAIMobileHeader, AskAIMobileNotice } from "./components/ask-ai-frame"
import { AskAIHeaderTitleSkeleton, AskAILoadingBody } from "./components/ask-ai-skeleton"

// The real /ask frame (the phones' header and the full-height body, from ask-ai-frame) with the page's own loading
// body, so the route-level loading state is the page before its data and nothing moves when the page hydrates.
export default function AskAILoading() {
  return (
    <div className={ASK_AI_ROOT_CLASS}>
      <AskAIMobileHeader title={<AskAIHeaderTitleSkeleton />} />
      <AskAIMobileNotice />
      <AskAILoadingBody />
    </div>
  )
}

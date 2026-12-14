import { ASK_AI_ROOT_CLASS, AskAIMobileNotice } from "./components/ask-ai-frame"
import { AskAILoadingBody } from "./components/ask-ai-skeleton"

// The real /ask frame (the full-height body under the site header, from ask-ai-frame) with the page's own loading
// body, so the route-level loading state is the page before its data and nothing moves when the page hydrates.
export default function AskAILoading() {
  return (
    <div className={ASK_AI_ROOT_CLASS}>
      <AskAIMobileNotice />
      <AskAILoadingBody />
    </div>
  )
}

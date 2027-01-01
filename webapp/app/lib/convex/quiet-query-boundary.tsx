"use client"

import { Component, type ReactNode } from "react"

/** How long a failed read waits before it subscribes again. */
export const QUIET_RETRY_MS = 15_000

type Props = { children: ReactNode; retryMs?: number }
type State = { failed: boolean; attempt: number }

/**
 * For a part of the page that only reads (a hydrator or a sync that renders nothing): a Convex query that fails
 * ("Server Error" on a busy deployment) throws while rendering, and without this the page's error screen replaces the
 * whole page. Here the part stops for a moment, the page keeps what it last had, and the read starts again.
 */
export class QuietQueryBoundary extends Component<Props, State> {
  state: State = { failed: false, attempt: 0 }
  private timer: ReturnType<typeof setTimeout> | null = null

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true }
  }

  componentDidCatch() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      this.setState((s) => ({ failed: false, attempt: s.attempt + 1 }))
    }, this.props.retryMs ?? QUIET_RETRY_MS)
  }

  componentWillUnmount() {
    if (this.timer) clearTimeout(this.timer)
  }

  render() {
    if (this.state.failed) return null
    return <QuietAttempt key={this.state.attempt}>{this.props.children}</QuietAttempt>
  }
}

function QuietAttempt({ children }: { children: ReactNode }) {
  return <>{children}</>
}

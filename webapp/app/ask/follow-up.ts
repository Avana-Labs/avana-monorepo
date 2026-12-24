/**
 * An answer's last line "→ <what the person would ask next>" (agentInstructions): taken off the text and shown as a
 * one-tap reply, so a chat goes back and forth (Josue, 23 Dec). While it streams, a started "→" line is hidden too.
 */
// Sometimes it follows the last sentence on the same line ("…are separate. → How much …?").
const FOLLOW_UP_LINE = /(?:\n|(?<=[.!?。！？)*])[ \t]*)[ \t]*(?:→|->)[ \t]*([^\n]*)\s*$/
export function splitAskAIFollowUp(text: string): { text: string; followUp: string | null } {
  const match = FOLLOW_UP_LINE.exec(`\n${text}`)
  if (!match) return { text, followUp: null }
  const body = `\n${text}`.slice(0, match.index).replace(/^\n/, "").trimEnd()
  const followUp = (match[1] ?? "").replace(/^["“]|["”]$/g, "").trim()
  return { text: body, followUp: followUp && followUp.length <= 120 ? followUp : null }
}

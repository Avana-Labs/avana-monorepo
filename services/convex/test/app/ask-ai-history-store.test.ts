// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// OpenAI keeps no copy of a chat (`store: false`), so nothing sent to it may point at a stored item: earlier answers go
// as their words, and a turn of several steps carries its own reasoning, encrypted. Real provider, fetch replaced.

import { createOpenAI } from "@ai-sdk/openai"
import { generateText, stepCountIs, tool, type ModelMessage } from "ai"
import { expect, test } from "vitest"
import { z } from "zod"
import { plainHistory } from "../../convex/lib/askAI/plainHistory"
import { askAIRequestPolicy } from "../../convex/lib/askAI/requestPolicy"

const EARLIER: ModelMessage[] = [
  { role: "user", content: "What is my risk?" },
  {
    role: "assistant",
    content: [
      { type: "reasoning", text: "", providerOptions: { openai: { itemId: "rs_old", reasoningEncryptedContent: null } } },
      { type: "text", text: "Low.", providerOptions: { openai: { itemId: "msg_old", phase: "final_answer" } } },
    ],
  },
  { role: "assistant", content: [{ type: "reasoning", text: "", providerOptions: { openai: { itemId: "rs_cut" } } }] },
  { role: "assistant", content: [{ type: "tool-call", toolCallId: "call_old", toolName: "price", input: {}, providerOptions: { openai: { itemId: "fc_old" } } }] },
  { role: "tool", content: [{ type: "tool-result", toolCallId: "call_old", toolName: "price", output: { type: "text", value: "1" } }] },
]

test("an earlier answer goes as its words, without the ids of items OpenAI does not have", () => {
  expect(plainHistory(EARLIER)).toEqual([
    EARLIER[0],
    { role: "assistant", content: [{ type: "text", text: "Low.", providerOptions: { openai: { phase: "final_answer" } } }] },
  ])
})

test("a tool step hands its reasoning back encrypted and refers to no stored item", async () => {
  const sent: Array<Record<string, unknown> & { input: Array<Record<string, unknown>> }> = []
  const outputs = [
    [
      { type: "reasoning", id: "rs_1", summary: [], encrypted_content: "sealed" },
      { type: "function_call", id: "fc_1", call_id: "call_1", name: "price", arguments: '{"symbol":"ETH"}', status: "completed" },
    ],
    [{ type: "message", id: "msg_1", role: "assistant", status: "completed", content: [{ type: "output_text", text: "ETH is $3,000.", annotations: [] }] }],
  ]
  const openai = createOpenAI({
    apiKey: "test",
    fetch: async (_url, init) => {
      sent.push(JSON.parse(String(init?.body)))
      const body = { id: `resp_${sent.length}`, object: "response", created_at: 1, model: "gpt-6-luna", output: outputs[sent.length - 1], usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } }
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })
    },
  })
  const { text } = await generateText({
    model: openai("gpt-6-luna"),
    messages: [...plainHistory(EARLIER), { role: "user", content: "ETH price?" }],
    tools: { price: tool({ inputSchema: z.object({ symbol: z.string() }), execute: async () => ({ usd: 3000 }) }) },
    stopWhen: stepCountIs(3),
    providerOptions: { openai: askAIRequestPolicy({}) },
  })
  expect(text).toBe("ETH is $3,000.")
  expect(sent).toHaveLength(2)
  for (const request of sent) {
    expect(request.store).toBe(false)
    expect(request.include).toContain("reasoning.encrypted_content")
    expect(JSON.stringify(request)).not.toMatch(/item_reference|rs_old|msg_old|rs_cut|call_old|fc_old/)
  }
  expect(sent[1]!.input).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ type: "reasoning", encrypted_content: "sealed" }),
      expect.objectContaining({ type: "function_call", call_id: "call_1" }),
      expect.objectContaining({ type: "function_call_output", call_id: "call_1" }),
    ]),
  )
})

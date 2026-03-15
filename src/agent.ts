/// <reference types="@cloudflare/workers-types/latest" />
import { AIChatAgent } from "@cloudflare/ai-chat";
import { createWorkersAI } from "workers-ai-provider";
import { streamText, convertToModelMessages } from "ai";
import type { Env } from "./index";

const MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

const SYSTEM_PROMPT =
  "You are 0012, a helpful AI assistant. Be concise and clear. " +
  "You support markdown in your responses, use it when it helps readability";

export class ChatAgent extends AIChatAgent<Env> {
  /*
   * onChatMessage fires every time the user sends a message. this.messages has
   * the full conversation history because AIChatAgent persists it in the DO's
   * SQLite automatically. convertToModelMessages strips the UI-only fields the
   * SDK attaches so the model only sees clean role/content pairs
   */
  async onChatMessage() {
    const workersai = createWorkersAI({ binding: this.env.AI });

    const result = streamText({
      model: workersai(MODEL),
      system: SYSTEM_PROMPT,
      messages: await convertToModelMessages(this.messages),
    });

    // wraps the stream in the format useAgentChat expects
    return result.toUIMessageStreamResponse();
  }
}

import { GoogleGenAI } from "@google/genai";
import { config } from "../../config/index.js";
import { AppError } from "../../utils/AppError.js";
import type { ChatMessage } from "./chat.interface.js";
import { systemPrompt } from "./chat.prompt.js";

let client: { key: string; ai: GoogleGenAI } | null = null;
function gemini() {
  const key = config.gemini.apiKey;
  if (!key) throw new AppError(503, "The assistant is not available right now", "CHAT_NOT_CONFIGURED");
  if (client?.key !== key) client = { key, ai: new GoogleGenAI({ apiKey: key }) };
  return client.ai;
}

// gemini wants the chat to start with the user, so a greeting from the bot on top is dropped
function toContents(messages: ChatMessage[]) {
  const start = messages.findIndex((m) => m.role === "user");
  return messages.slice(start).map((m) => ({ role: m.role, parts: [{ text: m.text }] }));
}

// yields the answer piece by piece as gemini writes it
async function* stream(messages: ChatMessage[]): AsyncGenerator<string> {
  const response = await gemini().models.generateContentStream({
    model: config.gemini.model,
    contents: toContents(messages),
    config: { systemInstruction: systemPrompt(), temperature: 0.4, maxOutputTokens: 1024 },
  });
  for await (const chunk of response) {
    if (chunk.text) yield chunk.text;
  }
}

export const chatService = { stream };

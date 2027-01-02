import { readFile } from "node:fs/promises";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { env } from "../env.js";
import { buildIdentifyPrompt, extractIdentifyJson } from "./prompt.js";
import type { IdentifyInput, IdentifyResult } from "./types.js";

let proxyReady = false;

async function ensureProxy() {
  if (proxyReady || !env.httpsProxy) return;
  const undici = await import("undici");
  undici.setGlobalDispatcher(new undici.ProxyAgent(env.httpsProxy));
  proxyReady = true;
}

/** Single Gemini call — health / retry owned by orchestrator. */
export async function identifyWithGemini(input: IdentifyInput): Promise<IdentifyResult> {
  const bytes = await readFile(input.imagePath);
  return extractIdentifyJson(await callGeminiVision(buildIdentifyPrompt(input), input.mimeType, bytes));
}

export async function callGeminiVision(
  text: string, mimeType: string, bytes: Buffer, signal?: AbortSignal,
): Promise<string> {
  if (!env.geminiApiKey) {
    throw new Error("GEMINI_API_KEY is not set");
  }
  await ensureProxy();
  signal?.throwIfAborted();
  const genAI = new GoogleGenerativeAI(env.geminiApiKey);
  const model = genAI.getGenerativeModel({ model: env.geminiModel });
  const result = await model.generateContent([
    { text },
    {
      inlineData: {
        mimeType,
        data: bytes.toString("base64"),
      },
    },
  ], { signal });
  return result.response.text();
}

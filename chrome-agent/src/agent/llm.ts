import { Decision } from "../types";

export interface ChatMessage { role: "system" | "user" | "assistant"; content: string }

export interface Llm {
  complete(messages: readonly ChatMessage[], signal: AbortSignal): Promise<string>;
}

export class LlmError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

export function createLlm(cfg: { apiKey: string; baseUrl: string; model: string }): Llm {
  return {
    async complete(messages, signal) {
      if (!cfg.apiKey) throw new LlmError("No API key set. Open Settings in the panel and paste your key.");
      const timeout = AbortSignal.timeout(60_000);
      let res: Response;
      try {
        res = await fetch(`${cfg.baseUrl.replace(/\/$/, "")}/chat/completions`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${cfg.apiKey}` },
          body: JSON.stringify({ model: cfg.model, temperature: 0, max_tokens: 1200, messages }),
          signal: AbortSignal.any([signal, timeout]),
        });
      } catch (e) {
        if (signal.aborted) throw e;
        if (timeout.aborted) throw new LlmError("The model did not answer within 60 seconds.");
        throw new LlmError(`Could not reach the model endpoint (${e instanceof Error ? e.message : "network error"}).`);
      }
      if (res.status === 401 || res.status === 403) throw new LlmError("The API key was rejected (HTTP " + res.status + ").", res.status);
      if (res.status === 429) throw new LlmError("Rate limited by the model provider (HTTP 429). Try again shortly.", 429);
      if (!res.ok) throw new LlmError(`Model endpoint returned HTTP ${res.status}.`, res.status);
      const body: unknown = await res.json();
      const content = extractContent(body);
      if (content === undefined) throw new LlmError("The model response had no message content.");
      return content;
    },
  };
}

function extractContent(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null || !("choices" in body)) return undefined;
  const choices = body.choices;
  if (!Array.isArray(choices)) return undefined;
  const first: unknown = choices[0];
  if (typeof first !== "object" || first === null || !("message" in first)) return undefined;
  const message = first.message;
  if (typeof message !== "object" || message === null || !("content" in message)) return undefined;
  return typeof message.content === "string" ? message.content : undefined;
}

export function extractJson(text: string): unknown {
  const start = text.indexOf("{");
  if (start === -1) throw new Error("no JSON object found");
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === "\\") i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return JSON.parse(text.slice(start, i + 1));
  }
  throw new Error("unterminated JSON object");
}

export type ParsedDecision = { ok: true; decision: Decision } | { ok: false; error: string };

export function parseDecision(text: string): ParsedDecision {
  let raw: unknown;
  try {
    raw = extractJson(text);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "invalid JSON" };
  }
  const parsed = Decision.safeParse(raw);
  if (parsed.success) return { ok: true, decision: parsed.data };
  return { ok: false, error: parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ") };
}

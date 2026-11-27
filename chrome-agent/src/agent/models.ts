import { z } from "zod";

export interface ModelOption {
  readonly id: string;
  readonly name: string;
  readonly context?: number | undefined;
  readonly promptPerMTok?: number | undefined;
  readonly tools: boolean;
}

const Raw = z.object({
  id: z.string().min(1),
  name: z.string().optional(),
  context_length: z.number().nullish(),
  pricing: z.object({ prompt: z.union([z.string(), z.number()]).optional() }).partial().nullish(),
  supported_parameters: z.array(z.string()).nullish(),
});
const Body = z.object({ data: z.array(z.unknown()) });

const PREFERRED = ["anthropic/", "openai/", "google/", "x-ai/", "deepseek/", "qwen/", "meta-llama/", "mistralai/"];

function rank(id: string): number {
  const i = PREFERRED.findIndex((p) => id.startsWith(p));
  return i === -1 ? PREFERRED.length : i;
}

/** Parses an OpenRouter-style `/models` body. Bad entries are dropped, not fatal. */
export function parseModels(body: unknown): ModelOption[] {
  const parsed = Body.safeParse(body);
  if (!parsed.success) return [];
  const out: ModelOption[] = [];
  for (const item of parsed.data.data) {
    const m = Raw.safeParse(item);
    if (!m.success) continue;
    const price = Number(m.data.pricing?.prompt);
    out.push({
      id: m.data.id,
      name: m.data.name ?? m.data.id,
      context: m.data.context_length ?? undefined,
      promptPerMTok: Number.isFinite(price) ? price * 1_000_000 : undefined,
      tools: m.data.supported_parameters?.includes("tools") ?? false,
    });
  }
  return out.sort((a, b) => Number(b.tools) - Number(a.tools) || rank(a.id) - rank(b.id) || a.name.localeCompare(b.name));
}

export function filterModels(models: readonly ModelOption[], query: string, limit = 60): ModelOption[] {
  const q = query.trim().toLowerCase();
  const hits = q === "" ? models : models.filter((m) => m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q));
  return hits.slice(0, limit);
}

export async function fetchModels(baseUrl: string, signal?: AbortSignal): Promise<ModelOption[]> {
  const res = await fetch(`${baseUrl.replace(/\/$/, "")}/models`, { signal: signal ?? AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`Model list returned HTTP ${res.status}.`);
  const list = parseModels(await res.json());
  if (list.length === 0) throw new Error("The model list was empty.");
  return list;
}

export const ModelsCache = z.object({
  baseUrl: z.string(),
  at: z.number(),
  items: z.array(z.object({
    id: z.string(), name: z.string(), context: z.number().optional(), promptPerMTok: z.number().optional(), tools: z.boolean(),
  })),
});

import fs from 'node:fs';
import path from 'node:path';
import { home } from './store.js';

export const PRESETS = {
  ollama: { baseUrl: 'http://localhost:11434/v1', model: 'qwen3:8b', apiKeyEnv: null },
  openrouter: { baseUrl: 'https://openrouter.ai/api/v1', model: 'minimax/minimax-m3', apiKeyEnv: 'OPENROUTER_API_KEY' },
};

const settingsFile = () => path.join(home(), 'settings.json');

function readSaved() {
  try { return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')).llm ?? null; } catch { return null; }
}

/**
 * Precedence: flags, then MRLEBRON_* env, then the saved choice (`/model`), then OpenRouter
 * if OPENROUTER_API_KEY is set, else local Ollama. The key itself is never stored, only its env var name.
 */
export function resolveLlm(flags = {}) {
  const base = readSaved() ?? (process.env.OPENROUTER_API_KEY ? PRESETS.openrouter : PRESETS.ollama);
  return {
    baseUrl: flags['base-url'] ?? process.env.MRLEBRON_BASE_URL ?? base.baseUrl,
    model: flags.model ?? process.env.MRLEBRON_MODEL ?? base.model,
    apiKeyEnv: base.apiKeyEnv ?? null,
  };
}

export function apiKey(llm) {
  return (llm.apiKeyEnv && process.env[llm.apiKeyEnv]) || process.env.MRLEBRON_API_KEY || null;
}

export function requestHeaders(llm) {
  const key = apiKey(llm);
  if (llm.apiKeyEnv && !key) {
    throw new Error(`${llm.apiKeyEnv} is not set. Run: export ${llm.apiKeyEnv}=...   (or /model ollama for the local model)`);
  }
  return {
    'content-type': 'application/json',
    ...(key ? { authorization: `Bearer ${key}` } : {}),
    'x-title': 'MrLebron',
  };
}

export const describeLlm = (llm) => `${llm.model} via ${llm.baseUrl}${llm.apiKeyEnv ? ` (key from $${llm.apiKeyEnv}${apiKey(llm) ? '' : ', NOT SET'})` : ''}`;

/**
 * `model` | `model ollama [name]` | `model openrouter [id]` | `model custom <baseUrl> <model> [KEY_ENV]`.
 * Mutates `llm` in place so a running agent switches immediately, and saves the choice.
 */
export function applyModelCommand(args, llm) {
  const [kind, a, b, c] = args;
  if (kind) {
    let next;
    if (kind === 'custom') {
      if (!a || !b) throw new Error('Usage: model custom <baseUrl> <model> [API_KEY_ENV]');
      next = { baseUrl: a, model: b, apiKeyEnv: c ?? null };
    } else if (PRESETS[kind]) {
      next = { ...PRESETS[kind], model: a ?? PRESETS[kind].model };
    } else {
      throw new Error(`Unknown provider "${kind}". Use ollama, openrouter or custom.`);
    }
    Object.assign(llm, next);
    fs.mkdirSync(home(), { recursive: true });
    fs.writeFileSync(settingsFile(), JSON.stringify({ llm: next }, null, 2));
  }
  return describeLlm(llm);
}

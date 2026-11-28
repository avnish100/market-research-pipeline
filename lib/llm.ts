export type LlmProvider = "openai" | "gemini";
export type LlmConfig = { provider: LlmProvider; apiKey: string; model: string; fallbackModels: string[]; timeoutMs: number; baseURL?: string };

// Gemini is called through Google's OpenAI-compatible endpoint, so the `openai` SDK serves both providers.
export const GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai/";
export const DEFAULT_MODELS: Record<LlmProvider, string> = { openai: "gpt-5-mini", gemini: "gemini-3.8-flash" };

// Tried in order, after the configured model, when it is overloaded, too slow or returns nothing usable.
export const DEFAULT_FALLBACKS: Record<LlmProvider, string[]> = { openai: [], gemini: ["gemini-3.5-flash-lite", "gemini-3.6-flash"] };
export const DEFAULT_TIMEOUT_MS = 45_000;

type Env = Record<string, string | undefined>;
const value = (env: Env, key: string) => env[key]?.trim() || "";

function configFor(provider: LlmProvider, env: Env): LlmConfig | null {
  const apiKey = value(env, provider === "gemini" ? "GEMINI_API_KEY" : "OPENAI_API_KEY");
  if (!apiKey) return null;
  const model = value(env, provider === "gemini" ? "GEMINI_MODEL" : "OPENAI_MODEL") || DEFAULT_MODELS[provider];
  const configured = value(env, provider === "gemini" ? "GEMINI_FALLBACK_MODELS" : "OPENAI_FALLBACK_MODELS");
  const fallbacks = configured ? configured.split(",").map(x => x.trim()).filter(Boolean) : DEFAULT_FALLBACKS[provider];
  const timeout = Number(value(env, "LLM_TIMEOUT_MS"));
  const config: LlmConfig = { provider, apiKey, model, fallbackModels: [...new Set(fallbacks)].filter(x => x !== model), timeoutMs: timeout > 0 ? timeout : DEFAULT_TIMEOUT_MS };
  return provider === "gemini" ? { ...config, baseURL: GEMINI_BASE_URL } : config;
}

/** Picks the LLM used by the analyze stage. `LLM_PROVIDER` forces a choice; otherwise Gemini, then OpenAI, by whichever key is set. */
export function resolveLlm(env: Env = process.env): LlmConfig | null {
  const forced = value(env, "LLM_PROVIDER").toLowerCase();
  if (forced === "none") return null;
  if (forced === "openai" || forced === "gemini") return configFor(forced, env);
  if (forced) console.warn(`Unknown LLM_PROVIDER "${forced}"; expected openai, gemini or none. Auto-detecting instead.`);
  return configFor("gemini", env) || configFor("openai", env);
}

/** Parses a JSON reply, tolerating a ```json fenced block some models wrap around it. */
export function parseJsonReply<T>(text: string | null | undefined): T {
  const trimmed = (text || "{}").trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return JSON.parse(fenced ? fenced[1] : trimmed) as T;
}

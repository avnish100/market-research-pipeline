import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_FALLBACKS, DEFAULT_MODELS, DEFAULT_TIMEOUT_MS, GEMINI_BASE_URL, parseJsonReply, resolveLlm } from "../lib/llm";

test("no keys means no LLM", () => {
  assert.equal(resolveLlm({}), null);
  assert.equal(resolveLlm({ OPENAI_API_KEY: "  ", GEMINI_API_KEY: "" }), null);
});

test("a Gemini key alone selects Gemini through the OpenAI-compatible endpoint", () => {
  assert.deepEqual(resolveLlm({ GEMINI_API_KEY: "g-key" }), { provider: "gemini", apiKey: "g-key", model: DEFAULT_MODELS.gemini, fallbackModels: DEFAULT_FALLBACKS.gemini, timeoutMs: DEFAULT_TIMEOUT_MS, baseURL: GEMINI_BASE_URL });
});

test("an OpenAI key alone keeps the existing OpenAI behaviour", () => {
  assert.deepEqual(resolveLlm({ OPENAI_API_KEY: "o-key", OPENAI_MODEL: "gpt-custom" }), { provider: "openai", apiKey: "o-key", model: "gpt-custom", fallbackModels: [], timeoutMs: DEFAULT_TIMEOUT_MS });
});

test("auto-detection prefers Gemini; LLM_PROVIDER overrides it", () => {
  const both = { OPENAI_API_KEY: "o-key", GEMINI_API_KEY: "g-key" };
  assert.equal(resolveLlm(both)?.provider, "gemini");
  assert.equal(resolveLlm({ ...both, LLM_PROVIDER: "OpenAI" })?.provider, "openai");
  assert.equal(resolveLlm({ ...both, LLM_PROVIDER: "none" }), null);
});

test("a forced provider without its key disables the LLM rather than switching", () => {
  assert.equal(resolveLlm({ LLM_PROVIDER: "gemini", OPENAI_API_KEY: "o-key" }), null);
});

test("GEMINI_MODEL overrides the default model", () => {
  assert.equal(resolveLlm({ GEMINI_API_KEY: "g-key", GEMINI_MODEL: "gemini-other" })?.model, "gemini-other");
});

test("backup models skip the primary and can be configured, as can the timeout", () => {
  assert.deepEqual(resolveLlm({ GEMINI_API_KEY: "g", GEMINI_MODEL: "gemini-3.5-flash-lite" })?.fallbackModels, ["gemini-3.6-flash"]);
  const custom = resolveLlm({ GEMINI_API_KEY: "g", GEMINI_FALLBACK_MODELS: " a, b ,a", LLM_TIMEOUT_MS: "1000" });
  assert.deepEqual(custom?.fallbackModels, ["a", "b"]);
  assert.equal(custom?.timeoutMs, 1000);
});

test("JSON replies parse with or without a markdown fence", () => {
  assert.deepEqual(parseJsonReply('{"insights":[]}'), { insights: [] });
  assert.deepEqual(parseJsonReply('```json\n{"insights":[1]}\n```'), { insights: [1] });
  assert.deepEqual(parseJsonReply(null), {});
});

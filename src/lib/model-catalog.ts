import type { ModelPreference } from "@/types/council";

export const MODEL_CATALOG: ModelPreference[] = [
  {
    id: "anthropic/claude-opus-4.1",
    label: "Claude Opus 4.1",
    provider: "Anthropic",
    thinking: true,
    enabled: false,
    isCustom: false,
  },
  {
    id: "openai/gpt-5.2",
    label: "GPT-5.2",
    provider: "OpenAI",
    thinking: true,
    enabled: true,
    isCustom: false,
  },
  {
    id: "google/gemini-3-flash-preview",
    label: "Gemini 3 Flash Preview",
    provider: "Google",
    thinking: true,
    enabled: true,
    isCustom: false,
  },
  {
    id: "moonshotai/kimi-k2.5",
    label: "Kimi K2.5",
    provider: "MoonshotAI",
    thinking: true,
    enabled: true,
    isCustom: false,
  },
  {
    id: "x-ai/grok-4",
    label: "Grok 4",
    provider: "xAI",
    thinking: false,
    enabled: false,
    isCustom: false,
  },
  {
    id: "meta-llama/llama-4-maverick",
    label: "Llama 4 Maverick",
    provider: "Meta",
    thinking: false,
    enabled: false,
    isCustom: false,
  },
  {
    id: "deepseek/deepseek-r1-0528",
    label: "DeepSeek R1",
    provider: "DeepSeek",
    thinking: true,
    enabled: false,
    isCustom: false,
  },
];

export const DEFAULT_SYNTHESIS_MODEL = "openai/gpt-5.2";

export function getDefaultCouncilModels() {
  return MODEL_CATALOG.filter((model) => model.enabled).slice(0, 3);
}

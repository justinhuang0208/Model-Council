import { DEFAULT_SYNTHESIS_MODEL, MODEL_CATALOG } from "@/lib/model-catalog";
import type { ModelPreference } from "@/types/council";

export const COUNCIL_STORAGE_KEY = "model-council-clone-v1";

export type CouncilPersistedState = {
  threads?: unknown[];
  activeThreadId?: string;
  models?: ModelPreference[];
  synthesisModel?: string;
  webSearch?: boolean;
};

export type CouncilPreferences = {
  models: ModelPreference[];
  synthesisModel: string;
  webSearch: boolean;
};

function sanitizeModel(model: unknown): ModelPreference | null {
  if (!model || typeof model !== "object") {
    return null;
  }

  const candidate = model as Partial<ModelPreference>;
  const id = String(candidate.id ?? "").trim();
  const label = String(candidate.label ?? "").trim();
  const provider = String(candidate.provider ?? "").trim();

  if (!id || !label || !provider) {
    return null;
  }

  return {
    id,
    label,
    provider,
    thinking: Boolean(candidate.thinking),
    enabled: Boolean(candidate.enabled),
    isCustom: Boolean(candidate.isCustom),
  };
}

function getDefaultModels(): ModelPreference[] {
  return MODEL_CATALOG.map((model) => ({
    ...model,
    isCustom: Boolean(model.isCustom),
  }));
}

export function getDefaultCouncilPreferences(): CouncilPreferences {
  const models = getDefaultModels();

  return {
    models,
    synthesisModel: models.some((model) => model.id === DEFAULT_SYNTHESIS_MODEL)
      ? DEFAULT_SYNTHESIS_MODEL
      : models[0]?.id ?? DEFAULT_SYNTHESIS_MODEL,
    webSearch: true,
  };
}

export function readCouncilPersistedState(): CouncilPersistedState | null {
  if (typeof window === "undefined") {
    return null;
  }

  const raw = localStorage.getItem(COUNCIL_STORAGE_KEY);
  if (!raw) {
    return null;
  }

  try {
    const parsed = JSON.parse(raw) as CouncilPersistedState;
    if (!parsed || typeof parsed !== "object") {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function getCouncilPreferences(state?: CouncilPersistedState | null): CouncilPreferences {
  const defaults = getDefaultCouncilPreferences();
  const source = state ?? readCouncilPersistedState();

  const models = Array.isArray(source?.models)
    ? source.models.map((model) => sanitizeModel(model)).filter((model): model is ModelPreference => model !== null)
    : defaults.models;

  const normalizedModels = models.length > 0 ? models : defaults.models;

  const synthesisCandidate = String(source?.synthesisModel ?? defaults.synthesisModel).trim();
  const synthesisModel = normalizedModels.some((model) => model.id === synthesisCandidate)
    ? synthesisCandidate
    : normalizedModels.some((model) => model.id === DEFAULT_SYNTHESIS_MODEL)
      ? DEFAULT_SYNTHESIS_MODEL
      : normalizedModels[0]?.id ?? defaults.synthesisModel;

  return {
    models: normalizedModels,
    synthesisModel,
    webSearch: typeof source?.webSearch === "boolean" ? source.webSearch : defaults.webSearch,
  };
}

export function updateCouncilPersistedState(patch: Partial<CouncilPersistedState>) {
  if (typeof window === "undefined") {
    return;
  }

  const current = readCouncilPersistedState();
  const next: CouncilPersistedState = {
    ...(current ?? {}),
    ...patch,
  };

  localStorage.setItem(COUNCIL_STORAGE_KEY, JSON.stringify(next));
}

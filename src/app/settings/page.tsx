"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

import { DEFAULT_SYNTHESIS_MODEL } from "@/lib/model-catalog";
import {
  getCouncilPreferences,
  readCouncilPersistedState,
  updateCouncilPersistedState,
} from "@/lib/council-storage";
import type { ModelPreference } from "@/types/council";

function inferProviderFromModelId(modelId: string) {
  const provider = modelId.split("/")[0]?.trim();
  if (!provider) {
    return "Custom";
  }
  return provider.charAt(0).toUpperCase() + provider.slice(1);
}

function inferLabelFromModelId(modelId: string) {
  const modelName = modelId.split("/")[1]?.trim();
  if (!modelName) {
    return modelId;
  }
  return modelName
    .split("-")
    .map((segment) => segment.charAt(0).toUpperCase() + segment.slice(1))
    .join(" ");
}

export default function SettingsPage() {
  const [models, setModels] = useState<ModelPreference[]>(
    () => getCouncilPreferences(readCouncilPersistedState()).models,
  );
  const [synthesisModel, setSynthesisModel] = useState(
    () => getCouncilPreferences(readCouncilPersistedState()).synthesisModel,
  );
  const [webSearch, setWebSearch] = useState(
    () => getCouncilPreferences(readCouncilPersistedState()).webSearch,
  );
  const [error, setError] = useState("");

  const [customModelId, setCustomModelId] = useState("");
  const [customModelLabel, setCustomModelLabel] = useState("");
  const [customModelProvider, setCustomModelProvider] = useState("");
  const [customThinking, setCustomThinking] = useState(false);

  const enabledModels = useMemo(() => models.filter((model) => model.enabled), [models]);

  useEffect(() => {
    updateCouncilPersistedState({
      models,
      synthesisModel,
      webSearch,
    });
  }, [models, synthesisModel, webSearch]);

  const toggleModel = (id: string) => {
    setModels((current) => {
      const target = current.find((model) => model.id === id);
      if (!target) {
        return current;
      }

      if (!target.enabled) {
        const enabledCount = current.filter((model) => model.enabled).length;
        if (enabledCount >= 3) {
          setError("最多只能啟用 3 個模型。請先取消一個模型再啟用新模型。");
          return current;
        }
      }

      setError("");
      return current.map((model) =>
        model.id === id
          ? {
              ...model,
              enabled: !model.enabled,
            }
          : model,
      );
    });
  };

  const toggleThinking = (id: string) => {
    setModels((current) =>
      current.map((model) =>
        model.id === id
          ? {
              ...model,
              thinking: !model.thinking,
            }
          : model,
      ),
    );
  };

  const addCustomModel = () => {
    const modelId = customModelId.trim();
    if (!modelId || !modelId.includes("/")) {
      setError("模型 ID 格式需為 provider/model，例如 openai/gpt-5.2。");
      return;
    }

    const duplicated = models.some((model) => model.id.toLowerCase() === modelId.toLowerCase());
    if (duplicated) {
      setError("這個模型 ID 已存在。請改用其他 ID。");
      return;
    }

    const label = customModelLabel.trim() || inferLabelFromModelId(modelId);
    const provider = customModelProvider.trim() || inferProviderFromModelId(modelId);

    setModels((current) => [
      ...current,
      {
        id: modelId,
        label,
        provider,
        thinking: customThinking,
        enabled: false,
        isCustom: true,
      },
    ]);

    setCustomModelId("");
    setCustomModelLabel("");
    setCustomModelProvider("");
    setCustomThinking(false);
    setError("");
  };

  const removeCustomModel = (id: string) => {
    setModels((current) => current.filter((model) => !(model.id === id && model.isCustom)));

    if (synthesisModel === id) {
      const fallback = models.find((model) => model.id === DEFAULT_SYNTHESIS_MODEL)?.id ?? models[0]?.id;
      setSynthesisModel(fallback ?? DEFAULT_SYNTHESIS_MODEL);
    }
  };

  return (
    <main className="min-h-screen bg-[radial-gradient(circle_at_20%_20%,#dbeafe_0%,#f8fafc_45%),radial-gradient(circle_at_90%_5%,#fef3c7_0%,#f8fafc_55%)] px-4 py-8 text-slate-900 lg:px-8">
      <div className="mx-auto max-w-4xl rounded-3xl border border-slate-200 bg-white/90 p-6 shadow-sm lg:p-8">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-sky-700">Settings</p>
            <h1 className="text-2xl font-semibold">模型與研究設定</h1>
            <p className="mt-1 text-sm text-slate-600">這裡的設定會套用到首頁所有新查詢。</p>
          </div>
          <Link
            href="/"
            className="inline-flex items-center rounded-full border border-slate-300 px-4 py-2 text-sm font-medium hover:bg-slate-100"
          >
            返回首頁
          </Link>
        </header>

        <section className="mt-6 rounded-2xl border border-slate-200 bg-slate-50 p-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="rounded-full bg-white px-3 py-1">已啟用模型：{enabledModels.length}/3</span>
            <span className="rounded-full bg-white px-3 py-1">Web Search：{webSearch ? "開啟" : "關閉"}</span>
            <span className="rounded-full bg-emerald-50 px-3 py-1 text-emerald-700">設定變更會自動儲存</span>
          </div>

          {enabledModels.length !== 3 && (
            <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
              建議啟用剛好 3 個模型，否則首頁送出查詢時會被擋下。
            </p>
          )}

          {error && <p className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
        </section>

        <section className="mt-5 rounded-2xl border border-slate-200 p-4">
          <h2 className="text-lg font-semibold">全域選項</h2>

          <div className="mt-3 flex flex-wrap gap-3">
            <label className="inline-flex items-center gap-2 rounded-full border border-slate-300 px-3 py-1.5 text-sm">
              <input type="checkbox" checked={webSearch} onChange={(event) => setWebSearch(event.target.checked)} />
              Web search
            </label>

            <label className="inline-flex items-center gap-2 rounded-full border border-slate-300 px-3 py-1.5 text-sm">
              Synthesizer
              <select
                className="bg-transparent text-sm outline-none"
                value={synthesisModel}
                onChange={(event) => setSynthesisModel(event.target.value)}
              >
                {models.map((model) => (
                  <option key={model.id} value={model.id}>
                    {model.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </section>

        <section className="mt-5 rounded-2xl border border-slate-200 p-4">
          <h2 className="text-lg font-semibold">模型清單（最多啟用 3 個）</h2>

          <div className="mt-3 space-y-2">
            {models.map((model) => (
              <div key={model.id} className="rounded-xl border border-slate-200 bg-white p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={model.enabled} onChange={() => toggleModel(model.id)} />
                    <span className="font-medium">{model.label}</span>
                    <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">{model.id}</code>
                  </label>

                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">{model.provider}</span>
                </div>

                <div className="mt-2 flex items-center justify-between">
                  <label className="flex items-center gap-2 text-xs text-slate-600">
                    <span>Thinking</span>
                    <input type="checkbox" checked={model.thinking} onChange={() => toggleThinking(model.id)} />
                  </label>

                  {model.isCustom && (
                    <button
                      type="button"
                      className="rounded-md border border-rose-200 px-2 py-1 text-xs text-rose-600 hover:bg-rose-50"
                      onClick={() => removeCustomModel(model.id)}
                    >
                      刪除自訂模型
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="mt-5 rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-4">
          <h2 className="text-lg font-semibold">新增自訂模型</h2>
          <p className="mt-1 text-xs text-slate-500">ID 格式：provider/model，例如 moonshotai/kimi-k2.5</p>

          <div className="mt-3 space-y-2">
            <input
              value={customModelId}
              onChange={(event) => setCustomModelId(event.target.value)}
              placeholder="Model ID（必填）"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none ring-sky-400 focus:ring"
            />

            <div className="grid gap-2 md:grid-cols-2">
              <input
                value={customModelLabel}
                onChange={(event) => setCustomModelLabel(event.target.value)}
                placeholder="顯示名稱（選填）"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none ring-sky-400 focus:ring"
              />
              <input
                value={customModelProvider}
                onChange={(event) => setCustomModelProvider(event.target.value)}
                placeholder="Provider（選填）"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none ring-sky-400 focus:ring"
              />
            </div>

            <div className="flex items-center justify-between">
              <label className="flex items-center gap-2 text-sm text-slate-600">
                <span>預設 Thinking</span>
                <input type="checkbox" checked={customThinking} onChange={(event) => setCustomThinking(event.target.checked)} />
              </label>

              <button
                type="button"
                className="rounded-full bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
                onClick={addCustomModel}
              >
                新增模型
              </button>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}

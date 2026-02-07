"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { DEFAULT_SYNTHESIS_MODEL, MODEL_CATALOG, getDefaultCouncilModels } from "@/lib/model-catalog";
import type { ChatMessage, CouncilRun, ModelPreference } from "@/types/council";

type Thread = {
  id: string;
  title: string;
  messages: ChatMessage[];
  runs: CouncilRun[];
  createdAt: string;
  updatedAt: string;
};

const STORAGE_KEY = "model-council-clone-v1";

function createId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }

  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function nowIso() {
  return new Date().toISOString();
}

function createEmptyThread(): Thread {
  const timestamp = nowIso();
  return {
    id: createId(),
    title: "新對話",
    messages: [],
    runs: [],
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

function formatMoney(cost: number) {
  return new Intl.NumberFormat("zh-TW", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 4,
    maximumFractionDigits: 4,
  }).format(cost);
}

function formatPercent(value: number) {
  return `${Math.round(value * 100)}%`;
}

function formatTime(isoTime: string) {
  return new Intl.DateTimeFormat("zh-TW", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(isoTime));
}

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

function getThreadSubtitle(thread: Thread) {
  if (thread.messages.length === 0) {
    return "尚無提問";
  }

  return thread.messages[thread.messages.length - 1].content.slice(0, 24);
}

function RunPanel({ run }: { run: CouncilRun }) {
  return (
    <section className="mt-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Council Synthesis</p>
          <h3 className="text-lg font-semibold text-slate-900">綜合研判</h3>
        </div>
        <div className="flex flex-wrap gap-2 text-xs text-slate-600">
          <span className="rounded-full bg-slate-100 px-3 py-1">信心 {formatPercent(run.synthesis.confidence)}</span>
          <span className="rounded-full bg-slate-100 px-3 py-1">Token {run.totals.totalTokens}</span>
          <span className="rounded-full bg-slate-100 px-3 py-1">成本 {formatMoney(run.totals.totalCost)}</span>
          <span className="rounded-full bg-slate-100 px-3 py-1">耗時 {run.totals.totalLatencyMs} ms</span>
        </div>
      </header>

      <p className="mt-4 whitespace-pre-wrap text-sm leading-7 text-slate-800">{run.synthesis.finalAnswer}</p>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <article className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
          <h4 className="text-sm font-semibold text-emerald-900">模型共識</h4>
          <ul className="mt-2 space-y-2 text-sm text-emerald-900">
            {run.synthesis.consensus.map((item, index) => (
              <li key={`${item.point}-${index}`} className="rounded-lg bg-white/80 p-2">
                <p>{item.point}</p>
                <p className="mt-1 text-xs text-emerald-800">支持模型：{item.supportingModels.join("、")}</p>
              </li>
            ))}
          </ul>
        </article>

        <article className="rounded-xl border border-amber-200 bg-amber-50 p-3">
          <h4 className="text-sm font-semibold text-amber-900">模型分歧</h4>
          <div className="mt-2 space-y-2 text-sm text-amber-900">
            {run.synthesis.disagreements.length === 0 ? (
              <p className="rounded-lg bg-white/80 p-2">目前沒有顯著分歧。</p>
            ) : (
              run.synthesis.disagreements.map((item, index) => (
                <div key={`${item.topic}-${index}`} className="rounded-lg bg-white/80 p-2">
                  <p className="font-medium">{item.topic}</p>
                  {item.positions.map((position) => (
                    <p key={`${position.model}-${position.stance}`} className="mt-1 text-xs">
                      {position.model}：{position.stance}
                    </p>
                  ))}
                </div>
              ))
            )}
          </div>
        </article>
      </div>

      {run.synthesis.citations.length > 0 && (
        <article className="mt-4 rounded-xl border border-sky-200 bg-sky-50 p-3">
          <h4 className="text-sm font-semibold text-sky-900">引用來源</h4>
          <ul className="mt-2 space-y-2">
            {run.synthesis.citations.map((citation) => (
              <li key={citation.url} className="rounded-lg bg-white/90 p-2 text-sm">
                <a
                  className="font-medium text-sky-700 underline decoration-dotted underline-offset-4"
                  href={citation.url}
                  target="_blank"
                  rel="noreferrer"
                >
                  {citation.title}
                </a>
                <p className="mt-1 text-slate-700">{citation.claim}</p>
                <p className="mt-1 text-xs text-slate-500">支持模型：{citation.supportedByModels.join("、")}</p>
              </li>
            ))}
          </ul>
        </article>
      )}

      <article className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3">
        <h4 className="text-sm font-semibold text-slate-900">各模型輸出</h4>
        <div className="mt-3 space-y-3">
          {run.modelRuns.map((modelRun) => (
            <details key={modelRun.modelId} className="rounded-lg border border-slate-200 bg-white p-3" open>
              <summary className="cursor-pointer list-none">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-medium text-slate-900">{modelRun.modelLabel}</p>
                  <div className="flex gap-2 text-xs text-slate-600">
                    <span className="rounded-full bg-slate-100 px-2 py-1">{modelRun.provider}</span>
                    <span className="rounded-full bg-slate-100 px-2 py-1">
                      Thinking {modelRun.thinking ? "ON" : "OFF"}
                    </span>
                    <span className="rounded-full bg-slate-100 px-2 py-1">{formatPercent(modelRun.analysis.confidence)}</span>
                  </div>
                </div>
              </summary>

              <p className="mt-2 text-sm text-slate-700">{modelRun.analysis.answer}</p>
              <div className="mt-2 grid gap-2 md:grid-cols-2">
                <div className="rounded-md bg-slate-50 p-2">
                  <p className="text-xs font-semibold text-slate-600">關鍵點</p>
                  {modelRun.analysis.keyPoints.map((point, index) => (
                    <p key={`${point}-${index}`} className="mt-1 text-xs text-slate-700">
                      {index + 1}. {point}
                    </p>
                  ))}
                </div>
                <div className="rounded-md bg-rose-50 p-2">
                  <p className="text-xs font-semibold text-rose-700">風險提醒</p>
                  {modelRun.analysis.risks.map((risk, index) => (
                    <p key={`${risk}-${index}`} className="mt-1 text-xs text-rose-700">
                      {index + 1}. {risk}
                    </p>
                  ))}
                </div>
              </div>

              {modelRun.error && <p className="mt-2 text-xs text-red-600">警告：{modelRun.error}</p>}
            </details>
          ))}
        </div>
      </article>
    </section>
  );
}

export function CouncilApp() {
  const [threads, setThreads] = useState<Thread[]>(() => [createEmptyThread()]);
  const [activeThreadId, setActiveThreadId] = useState<string>("");
  const [composer, setComposer] = useState("");
  const [models, setModels] = useState<ModelPreference[]>(MODEL_CATALOG);
  const [synthesisModel, setSynthesisModel] = useState(DEFAULT_SYNTHESIS_MODEL);
  const [webSearch, setWebSearch] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [customModelId, setCustomModelId] = useState("");
  const [customModelLabel, setCustomModelLabel] = useState("");
  const [customModelProvider, setCustomModelProvider] = useState("");
  const [customThinking, setCustomThinking] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const activeThread = useMemo(
    () => threads.find((thread) => thread.id === activeThreadId) ?? threads[0],
    [threads, activeThreadId],
  );

  const enabledModels = useMemo(() => models.filter((model) => model.enabled), [models]);

  useEffect(() => {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const defaults = getDefaultCouncilModels();
      setModels((current) =>
        current.map((model) => ({
          ...model,
          enabled: defaults.some((candidate) => candidate.id === model.id),
        })),
      );
      return;
    }

    try {
      const parsed = JSON.parse(raw) as {
        threads?: Thread[];
        activeThreadId?: string;
        models?: ModelPreference[];
        synthesisModel?: string;
        webSearch?: boolean;
      };

      if (Array.isArray(parsed.threads) && parsed.threads.length > 0) {
        setThreads(parsed.threads);
      }
      if (typeof parsed.activeThreadId === "string") {
        setActiveThreadId(parsed.activeThreadId);
      }
      if (Array.isArray(parsed.models)) {
        setModels(
          parsed.models.map((model) => ({
            ...model,
            isCustom: Boolean(model.isCustom),
          })),
        );
      }
      if (typeof parsed.synthesisModel === "string") {
        setSynthesisModel(parsed.synthesisModel);
      }
      if (typeof parsed.webSearch === "boolean") {
        setWebSearch(parsed.webSearch);
      }
    } catch {
      // ignore invalid local storage
    }
  }, []);

  useEffect(() => {
    if (!activeThreadId && threads.length > 0) {
      setActiveThreadId(threads[0].id);
    }
  }, [threads, activeThreadId]);

  useEffect(() => {
    if (threads.length === 0) {
      return;
    }

    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        threads,
        activeThreadId,
        models,
        synthesisModel,
        webSearch,
      }),
    );
  }, [threads, activeThreadId, models, synthesisModel, webSearch]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [activeThread?.messages.length, loading]);

  const createThread = () => {
    const thread = createEmptyThread();
    setThreads((current) => [thread, ...current]);
    setActiveThreadId(thread.id);
    setError("");
  };

  const updateActiveThread = (updater: (thread: Thread) => Thread) => {
    setThreads((current) =>
      current.map((thread) => {
        if (thread.id !== activeThread.id) {
          return thread;
        }
        return updater(thread);
      }),
    );
  };

  const toggleModel = (id: string) => {
    setModels((current) => {
      const target = current.find((model) => model.id === id);
      if (!target) {
        return current;
      }

      if (!target.enabled) {
        const enabledCount = current.filter((model) => model.enabled).length;
        if (enabledCount >= 3) {
          setError("Council 模式需選擇 3 個模型；目前已達上限。可先取消一個再加入新模型。");
          return current;
        }
      }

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
    const hasProviderSeparator = modelId.includes("/");
    if (!modelId || !hasProviderSeparator) {
      setError("模型 ID 格式需為 provider/model，例如 openai/gpt-5.2。");
      return;
    }

    const duplicated = models.some((model) => model.id.toLowerCase() === modelId.toLowerCase());
    if (duplicated) {
      setError("這個模型 ID 已存在，請使用不同的模型。");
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
      setSynthesisModel(DEFAULT_SYNTHESIS_MODEL);
    }
  };

  const submit = async () => {
    const query = composer.trim();
    if (!query || loading) {
      return;
    }

    if (enabledModels.length !== 3) {
      setError("Model Council 需要剛好 3 個啟用模型。");
      return;
    }

    setError("");
    setComposer("");
    setLoading(true);

    const userMessage: ChatMessage = {
      id: createId(),
      role: "user",
      content: query,
      createdAt: nowIso(),
    };

    const nextMessages = [...activeThread.messages, userMessage];

    updateActiveThread((thread) => ({
      ...thread,
      title: thread.messages.length === 0 ? query.slice(0, 20) : thread.title,
      messages: nextMessages,
      updatedAt: nowIso(),
    }));

    try {
      const response = await fetch("/api/council", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          query,
          selectedModels: enabledModels,
          synthesisModel,
          webSearch,
          history: activeThread.messages.map((message) => ({
            role: message.role,
            content: message.content,
          })),
        }),
      });

      const payload = (await response.json()) as CouncilRun | { error?: string };
      if (!response.ok || !("id" in payload)) {
        throw new Error("error" in payload ? payload.error : "請求失敗");
      }

      const assistantMessage: ChatMessage = {
        id: createId(),
        role: "assistant",
        content: payload.synthesis.finalAnswer,
        createdAt: nowIso(),
        runId: payload.id,
      };

      updateActiveThread((thread) => ({
        ...thread,
        messages: [...thread.messages, assistantMessage],
        runs: [...thread.runs, payload],
        updatedAt: nowIso(),
      }));
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "送出失敗");
    } finally {
      setLoading(false);
    }
  };

  if (!activeThread) {
    return null;
  }

  return (
    <div className="min-h-screen bg-[radial-gradient(circle_at_15%_20%,#dbeafe_0%,#f8fafc_45%),radial-gradient(circle_at_85%_0%,#fef3c7_0%,#f8fafc_50%)] text-slate-900">
      <div className="mx-auto grid min-h-screen max-w-[1380px] grid-cols-1 lg:grid-cols-[300px_1fr]">
        <aside className="border-b border-slate-200/70 bg-white/70 p-4 backdrop-blur lg:border-r lg:border-b-0">
          <header className="flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-sky-700">Model Council</p>
              <h1 className="text-xl font-semibold">Research Workspace</h1>
            </div>
            <button
              type="button"
              className="rounded-full border border-slate-300 px-3 py-1 text-xs font-medium hover:bg-slate-100"
              onClick={createThread}
            >
              新對話
            </button>
          </header>

          <div className="mt-4 space-y-2">
            {threads.map((thread) => {
              const active = thread.id === activeThread.id;
              return (
                <button
                  key={thread.id}
                  type="button"
                  className={`w-full rounded-xl border p-3 text-left transition ${
                    active
                      ? "border-sky-300 bg-sky-50 shadow-sm"
                      : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"
                  }`}
                  onClick={() => setActiveThreadId(thread.id)}
                >
                  <p className="truncate text-sm font-medium">{thread.title}</p>
                  <p className="mt-1 truncate text-xs text-slate-500">{getThreadSubtitle(thread)}</p>
                  <p className="mt-1 text-[11px] text-slate-400">{formatTime(thread.updatedAt)}</p>
                </button>
              );
            })}
          </div>
        </aside>

        <main className="flex min-h-screen flex-col">
          <header className="sticky top-0 z-10 border-b border-slate-200/70 bg-white/80 px-4 py-3 backdrop-blur lg:px-8">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-slate-900 px-3 py-1 text-xs font-medium text-white">Council mode</span>

              <div className="relative">
                <button
                  type="button"
                  className="rounded-full border border-slate-300 bg-white px-3 py-1 text-xs font-medium hover:bg-slate-100"
                  onClick={() => setPickerOpen((open) => !open)}
                >
                  {enabledModels.length} models
                </button>

                {pickerOpen && (
                  <div className="absolute left-0 mt-2 w-[360px] rounded-2xl border border-slate-200 bg-white p-3 shadow-xl">
                    <div className="mb-2 flex items-center justify-between">
                      <p className="text-sm font-semibold">模型席次（需 3 個）</p>
                      <button
                        type="button"
                        className="text-xs text-slate-500 hover:text-slate-700"
                        onClick={() => setPickerOpen(false)}
                      >
                        關閉
                      </button>
                    </div>

                    <div className="space-y-2">
                      {models.map((model) => (
                        <div key={model.id} className="rounded-xl border border-slate-200 p-2">
                          <div className="flex items-center justify-between gap-2">
                            <label className="flex items-center gap-2 text-sm">
                              <input
                                type="checkbox"
                                checked={model.enabled}
                                onChange={() => toggleModel(model.id)}
                              />
                              <span>{model.label}</span>
                            </label>
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600">
                              {model.provider}
                            </span>
                          </div>

                          <div className="mt-2 flex items-center justify-between text-xs text-slate-600">
                            <label className="flex items-center gap-2">
                              <span>Thinking</span>
                              <input
                                type="checkbox"
                                checked={model.thinking}
                                onChange={() => toggleThinking(model.id)}
                              />
                            </label>

                            {model.isCustom && (
                              <button
                                type="button"
                                className="rounded-md border border-rose-200 px-2 py-1 text-[11px] text-rose-600 hover:bg-rose-50"
                                onClick={() => removeCustomModel(model.id)}
                              >
                                刪除
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="mt-3 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3">
                      <p className="text-xs font-semibold text-slate-700">新增自訂模型</p>
                      <p className="mt-1 text-[11px] text-slate-500">ID 格式：`provider/model`，例如 `openai/gpt-5.2`</p>
                      <div className="mt-2 space-y-2">
                        <input
                          value={customModelId}
                          onChange={(event) => setCustomModelId(event.target.value)}
                          placeholder="Model ID (required)"
                          className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs outline-none ring-sky-400 focus:ring"
                        />
                        <div className="grid grid-cols-2 gap-2">
                          <input
                            value={customModelLabel}
                            onChange={(event) => setCustomModelLabel(event.target.value)}
                            placeholder="顯示名稱 (optional)"
                            className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs outline-none ring-sky-400 focus:ring"
                          />
                          <input
                            value={customModelProvider}
                            onChange={(event) => setCustomModelProvider(event.target.value)}
                            placeholder="Provider (optional)"
                            className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs outline-none ring-sky-400 focus:ring"
                          />
                        </div>
                        <div className="flex items-center justify-between">
                          <label className="flex items-center gap-2 text-xs text-slate-600">
                            <span>預設 Thinking</span>
                            <input
                              type="checkbox"
                              checked={customThinking}
                              onChange={(event) => setCustomThinking(event.target.checked)}
                            />
                          </label>
                          <button
                            type="button"
                            className="rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                            onClick={addCustomModel}
                          >
                            新增模型
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <label className="ml-1 flex items-center gap-2 rounded-full border border-slate-300 bg-white px-3 py-1 text-xs font-medium">
                <input
                  type="checkbox"
                  checked={webSearch}
                  onChange={(event) => setWebSearch(event.target.checked)}
                />
                Web search
              </label>

              <label className="flex items-center gap-2 rounded-full border border-slate-300 bg-white px-3 py-1 text-xs font-medium">
                Synthesizer
                <select
                  className="bg-transparent text-xs outline-none"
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
          </header>

          <section className="flex-1 space-y-4 overflow-y-auto px-4 py-5 lg:px-8">
            {activeThread.messages.length === 0 && (
              <div className="mx-auto max-w-3xl rounded-3xl border border-slate-200 bg-white/80 p-8 shadow-sm">
                <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">Model Council Clone</p>
                <h2 className="mt-2 text-3xl font-semibold leading-tight">
                  三模型並行研究，
                  <br />
                  一次看共識與分歧
                </h2>
                <p className="mt-4 text-sm leading-7 text-slate-600">
                  選 3 個模型同時回答，再由 Synthesizer 模型整合成一份可行動的研究結論。這個介面完整支援：模型切換、Thinking toggle、來源引用、以及逐模型明細檢視。
                </p>
              </div>
            )}

            {activeThread.messages.map((message) => {
              const run = message.runId ? activeThread.runs.find((item) => item.id === message.runId) : undefined;

              return (
                <article key={message.id} className={message.role === "user" ? "ml-auto max-w-2xl" : "mr-auto max-w-4xl"}>
                  <div
                    className={`rounded-2xl px-4 py-3 text-sm leading-7 shadow-sm ${
                      message.role === "user"
                        ? "bg-slate-900 text-white"
                        : "border border-slate-200 bg-white/90 text-slate-900"
                    }`}
                  >
                    <p className="whitespace-pre-wrap">{message.content}</p>
                  </div>

                  {run && <RunPanel run={run} />}
                </article>
              );
            })}

            {loading && (
              <article className="mr-auto max-w-4xl rounded-2xl border border-slate-200 bg-white/90 px-4 py-3 text-sm text-slate-600 shadow-sm">
                Council 正在彙整 3 個模型的輸出，請稍候...
              </article>
            )}

            <div ref={bottomRef} />
          </section>

          <footer className="border-t border-slate-200/80 bg-white/80 px-4 py-4 backdrop-blur lg:px-8">
            {error && <p className="mb-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
            <div className="flex items-end gap-2">
              <textarea
                value={composer}
                onChange={(event) => setComposer(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    void submit();
                  }
                }}
                placeholder="輸入你的研究問題（Enter 送出，Shift+Enter 換行）"
                className="h-28 w-full resize-none rounded-2xl border border-slate-300 bg-white px-4 py-3 text-sm outline-none ring-sky-400 focus:ring"
              />
              <button
                type="button"
                className="h-11 rounded-full bg-slate-900 px-5 text-sm font-medium text-white disabled:cursor-not-allowed disabled:bg-slate-400"
                onClick={() => {
                  void submit();
                }}
                disabled={loading || composer.trim().length === 0}
              >
                送出
              </button>
            </div>
          </footer>
        </main>
      </div>
    </div>
  );
}

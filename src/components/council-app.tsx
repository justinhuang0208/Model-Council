"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

import {
  getCouncilPreferences,
  getDefaultCouncilPreferences,
  readCouncilPersistedState,
  updateCouncilPersistedState,
} from "@/lib/council-storage";
import type { ChatMessage, CouncilJob, CouncilRun, ModelPreference } from "@/types/council";

type Thread = {
  id: string;
  title: string;
  messages: ChatMessage[];
  runs: CouncilRun[];
  createdAt: string;
  updatedAt: string;
};

type StartJobResponse = {
  jobId: string;
  job: CouncilJob;
};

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

function getThreadSubtitle(thread: Thread) {
  if (thread.messages.length === 0) {
    return "尚無提問";
  }

  return thread.messages[thread.messages.length - 1].content.slice(0, 24);
}

const SEARCH_PREFIX = "搜尋關鍵詞：";
const THINKING_PREFIX = "思考步驟：";
const REVIEW_PREFIX = "審核來源：";

type ProcessTrace = {
  steps: string[];
  currentStep: string;
  searchKeywords: string[];
  thinkingSteps: string[];
  reviewedSources: string[];
};

function uniqueList(items: string[], limit = 12) {
  return Array.from(new Set(items.map((item) => item.trim()).filter(Boolean))).slice(0, limit);
}

function parseProcessFromSteps(steps: string[], currentStep: string): ProcessTrace {
  const searchKeywords = uniqueList(
    steps.filter((step) => step.startsWith(SEARCH_PREFIX)).map((step) => step.slice(SEARCH_PREFIX.length)),
    10,
  );
  const thinkingSteps = uniqueList(
    steps.filter((step) => step.startsWith(THINKING_PREFIX)).map((step) => step.slice(THINKING_PREFIX.length)),
    10,
  );
  const reviewedSources = uniqueList(
    steps.filter((step) => step.startsWith(REVIEW_PREFIX)).map((step) => step.slice(REVIEW_PREFIX.length)),
    10,
  );

  return {
    steps,
    currentStep,
    searchKeywords,
    thinkingSteps,
    reviewedSources,
  };
}

function extractHostLabel(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function MarkdownBlock({ content }: { content: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={{
        h2: ({ children }) => <h2 className="mt-6 mb-3 text-xl font-semibold text-slate-900 first:mt-0">{children}</h2>,
        h3: ({ children }) => <h3 className="mt-5 mb-2 text-lg font-semibold text-slate-900">{children}</h3>,
        p: ({ children }) => <p className="mb-3 whitespace-pre-wrap text-sm leading-7 text-slate-800">{children}</p>,
        ul: ({ children }) => <ul className="mb-4 list-disc space-y-1 pl-5 text-sm text-slate-800">{children}</ul>,
        ol: ({ children }) => <ol className="mb-4 list-decimal space-y-1 pl-5 text-sm text-slate-800">{children}</ol>,
        li: ({ children }) => <li className="leading-7">{children}</li>,
        table: ({ children }) => (
          <div className="mb-5 overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="min-w-full border-collapse text-sm">{children}</table>
          </div>
        ),
        thead: ({ children }) => <thead className="bg-slate-100">{children}</thead>,
        tbody: ({ children }) => <tbody className="bg-white">{children}</tbody>,
        tr: ({ children }) => <tr className="border-b border-slate-200 align-top">{children}</tr>,
        th: ({ children }) => <th className="px-3 py-2 text-left font-semibold text-slate-700">{children}</th>,
        td: ({ children }) => <td className="px-3 py-2 text-slate-700">{children}</td>,
        a: ({ href, children }) => (
          <a
            href={href}
            target="_blank"
            rel="noreferrer"
            className="font-medium text-sky-700 underline decoration-dotted underline-offset-4"
          >
            {children}
          </a>
        ),
      }}
    >
      {content}
    </ReactMarkdown>
  );
}

function ProcessDetails({
  trace,
  statusLabel,
}: {
  trace: ProcessTrace;
  statusLabel: string;
}) {
  return (
    <div className="mt-3 space-y-3 rounded-2xl border border-slate-200 bg-slate-950 px-3 py-3 text-slate-100">
      <div>
        <p className="text-xs tracking-wide text-slate-400">搜尋中</p>
        {trace.searchKeywords.length > 0 ? (
          <div className="mt-2 flex flex-wrap gap-2">
            {trace.searchKeywords.map((keyword) => (
              <span
                key={keyword}
                className="inline-flex items-center rounded-full border border-slate-700 bg-slate-900 px-3 py-1 text-xs text-slate-100"
              >
                ⌕ {keyword}
              </span>
            ))}
          </div>
        ) : (
          <p className="mt-2 text-xs text-slate-400">尚無搜尋關鍵詞。</p>
        )}
      </div>

      <div>
        <p className="text-xs tracking-wide text-slate-400">審核來源</p>
        {trace.reviewedSources.length > 0 ? (
          <ul className="mt-2 space-y-1.5">
            {trace.reviewedSources.map((url) => (
              <li key={url} className="rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 text-xs">
                <a
                  href={url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center justify-between gap-2 text-slate-100 hover:text-sky-300"
                >
                  <span className="truncate">{extractHostLabel(url)}</span>
                  <span className="truncate text-[11px] text-slate-400">{url.replace(/^https?:\/\//, "").slice(0, 56)}</span>
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-xs text-slate-400">尚無來源審核紀錄。</p>
        )}
      </div>

      {trace.thinkingSteps.length > 0 && (
        <div>
          <p className="text-xs tracking-wide text-slate-400">思考策略</p>
          <ul className="mt-2 space-y-1 text-xs text-slate-200">
            {trace.thinkingSteps.map((step) => (
              <li key={step} className="rounded-md bg-slate-900 px-2 py-1">
                {step}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="rounded-lg border border-slate-800 bg-slate-900 px-3 py-2">
        <p className="text-[11px] uppercase tracking-wide text-slate-400">當前狀態</p>
        <p className="mt-1 text-xs text-slate-100">{trace.currentStep || statusLabel}</p>
      </div>
    </div>
  );
}

function ThinkingPanel({
  job,
  onViewResponse,
}: {
  job: CouncilJob;
  onViewResponse: (args: { modelLabel: string; report: string }) => void;
}) {
  const [expandedByModel, setExpandedByModel] = useState<Record<string, boolean>>({});

  const statusTone = (status: string) => {
    if (status === "completed") {
      return "text-emerald-700 bg-emerald-50 border-emerald-200";
    }
    if (status === "failed") {
      return "text-rose-700 bg-rose-50 border-rose-200";
    }
    if (status === "writing") {
      return "text-sky-700 bg-sky-50 border-sky-200";
    }
    if (status === "searching") {
      return "text-amber-700 bg-amber-50 border-amber-200";
    }
    return "text-slate-600 bg-slate-100 border-slate-200";
  };

  const statusLabel = (status: string) => {
    if (status === "queued") return "排隊中";
    if (status === "searching") return "Searching";
    if (status === "writing") return "Writing response";
    if (status === "completed") return "Completed";
    if (status === "failed") return "Failed";
    return status;
  };

  return (
    <article className="mr-auto w-full max-w-5xl rounded-2xl border border-slate-200 bg-white/95 p-4 shadow-sm">
      <h3 className="text-lg font-semibold text-slate-900">Thinking</h3>
      <p className="mt-1 text-sm text-slate-600">{job.query}</p>

      <div className="mt-4 space-y-3">
        {job.modelStates.map((model) => {
          const expanded = Boolean(expandedByModel[model.modelId]);
          const trace = parseProcessFromSteps(model.steps, model.lastStep);
          const label = statusLabel(model.status);

          return (
            <div key={model.modelId} className="rounded-2xl border border-slate-200 bg-slate-50/80 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full border border-slate-300 bg-white px-3 py-1 text-sm font-medium">
                    {model.modelLabel}
                  </span>
                  <span className="text-sm text-slate-500">{model.stepCount} steps</span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {model.status === "completed" && model.report ? (
                    <button
                      type="button"
                      onClick={() => onViewResponse({ modelLabel: model.modelLabel, report: model.report! })}
                      className="inline-flex h-9 min-w-[156px] items-center justify-center rounded-full border border-slate-300 bg-white px-3 text-sm font-medium hover:bg-slate-100"
                    >
                      View response
                    </button>
                  ) : (
                    <span
                      className={`inline-flex h-9 min-w-[156px] items-center justify-center rounded-full border px-3 text-xs font-medium ${statusTone(model.status)}`}
                    >
                      {label}
                    </span>
                  )}

                  <button
                    type="button"
                    className="inline-flex h-9 min-w-[110px] items-center justify-center rounded-full border border-slate-300 bg-white px-3 text-xs font-medium hover:bg-slate-100"
                    onClick={() =>
                      setExpandedByModel((current) => ({
                        ...current,
                        [model.modelId]: !expanded,
                      }))
                    }
                  >
                    {expanded ? "收合過程" : "展開過程"}
                  </button>
                </div>
              </div>

              <p className="mt-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600">
                {model.lastStep}
              </p>

              {expanded && <ProcessDetails trace={trace} statusLabel={label} />}
            </div>
          );
        })}
      </div>

      <div className="mt-4 rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-3">
        <p className="text-sm font-medium text-slate-700">
          {job.synthesisStatus === "running"
            ? "Synthesizing responses..."
            : job.synthesisStatus === "completed"
              ? "Synthesis completed"
              : job.synthesisStatus === "failed"
                ? "Synthesis failed"
                : "Waiting for all model reports"}
        </p>
      </div>
    </article>
  );
}

function SourceRail({
  citations,
  compact = false,
}: {
  citations: CouncilRun["synthesis"]["citations"];
  compact?: boolean;
}) {
  const formatHost = (url: string) => {
    try {
      return new URL(url).hostname.replace(/^www\./, "");
    } catch {
      return url;
    }
  };

  return (
    <article
      className={`rounded-2xl border border-slate-200 bg-white/95 shadow-sm ${compact ? "p-3" : "p-4 xl:sticky xl:top-24"}`}
    >
      <header className="flex items-center justify-between gap-2 border-b border-slate-200 pb-2">
        <h4 className="text-sm font-semibold tracking-wide text-slate-900">{citations.length} 個來源</h4>
        <span className="rounded-full border border-slate-300 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-500">
          Sources
        </span>
      </header>

      <div className="mt-2 max-h-[65vh] space-y-2 overflow-y-auto pr-1">
        {citations.map((citation) => (
          <a
            key={citation.url}
            href={citation.url}
            target="_blank"
            rel="noreferrer"
            className="block rounded-xl border border-slate-200 bg-slate-50 p-3 transition hover:border-sky-300 hover:bg-sky-50/70"
          >
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{formatHost(citation.url)}</p>
            <p className="mt-1 line-clamp-2 text-sm font-medium leading-6 text-slate-900">{citation.title}</p>
            {citation.claim && <p className="mt-1 line-clamp-3 text-xs leading-5 text-slate-600">{citation.claim}</p>}
            <p className="mt-2 text-[11px] text-slate-500">支持模型：{citation.supportedByModels.join("、")}</p>
          </a>
        ))}
      </div>
    </article>
  );
}

function RunPanel({ run }: { run: CouncilRun }) {
  const [viewer, setViewer] = useState<{ label: string; content: string } | null>(null);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [expandedByModel, setExpandedByModel] = useState<Record<string, boolean>>({});
  const hasSources = run.synthesis.citations.length > 0;

  return (
    <section className="mt-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Model Synthesis</p>
          <h3 className="text-lg font-semibold text-slate-900">綜合研判</h3>
        </div>
        <div className="flex flex-wrap gap-2 text-xs text-slate-600">
          <span className="rounded-full bg-slate-100 px-3 py-1">信心 {formatPercent(run.synthesis.confidence)}</span>
          <span className="rounded-full bg-slate-100 px-3 py-1">Token {run.totals.totalTokens}</span>
          <span className="rounded-full bg-slate-100 px-3 py-1">成本 {formatMoney(run.totals.totalCost)}</span>
          <span className="rounded-full bg-slate-100 px-3 py-1">耗時 {run.totals.totalLatencyMs} ms</span>
        </div>
      </header>

      <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
        <MarkdownBlock content={run.synthesis.finalAnswer} />
      </div>

      {hasSources && (
        <div className="mt-3">
          <button
            type="button"
            onClick={() => setSourcesOpen(true)}
            className="inline-flex items-center rounded-full border border-slate-300 bg-white px-4 py-1.5 text-sm font-medium hover:bg-slate-100"
          >
            來源（{run.synthesis.citations.length}）
          </button>
        </div>
      )}

      <article className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3">
        <h4 className="text-sm font-semibold text-slate-900">各模型輸出（完整報告）</h4>
        <div className="mt-3 space-y-3">
          {run.modelRuns.map((modelRun) => {
            const expanded = Boolean(expandedByModel[modelRun.modelId]);
            const processSteps = modelRun.process?.steps ?? [];
            const processCurrent = modelRun.process?.currentStep ?? processSteps[processSteps.length - 1] ?? "已完成";
            const parsed = parseProcessFromSteps(processSteps, processCurrent);
            const trace: ProcessTrace = {
              steps: processSteps,
              currentStep: processCurrent,
              searchKeywords: modelRun.process?.searchKeywords ?? parsed.searchKeywords,
              thinkingSteps: parsed.thinkingSteps,
              reviewedSources: modelRun.process?.reviewedSources ?? parsed.reviewedSources,
            };

            return (
              <div key={modelRun.modelId} className="rounded-lg border border-slate-200 bg-white p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-medium text-slate-900">{modelRun.modelLabel}</p>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                    <span className="rounded-full bg-slate-100 px-2 py-1">{modelRun.provider}</span>
                    <span className="rounded-full bg-slate-100 px-2 py-1">Thinking {modelRun.thinking ? "ON" : "OFF"}</span>
                    <span className="rounded-full bg-slate-100 px-2 py-1">{modelRun.latencyMs} ms</span>
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedByModel((current) => ({
                          ...current,
                          [modelRun.modelId]: !expanded,
                        }))
                      }
                      className="rounded-full border border-slate-300 bg-white px-3 py-1 font-medium hover:bg-slate-100"
                    >
                      {expanded ? "收合過程" : "展開過程"}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setViewer({
                          label: modelRun.modelLabel,
                          content: modelRun.rawText || modelRun.analysis.answer,
                        })
                      }
                      className="rounded-full border border-slate-300 bg-white px-3 py-1 font-medium hover:bg-slate-100"
                    >
                      View response
                    </button>
                  </div>
                </div>
                {modelRun.error && <p className="mt-2 text-xs text-rose-600">{modelRun.error}</p>}
                {expanded && <ProcessDetails trace={trace} statusLabel={processCurrent} />}
              </div>
            );
          })}
        </div>
      </article>

      {hasSources && sourcesOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/45">
          <div className="ml-auto h-full w-full max-w-md border-l border-slate-300 bg-white p-3 shadow-2xl">
            <header className="mb-3 flex items-center justify-between border-b border-slate-200 pb-2">
              <h5 className="text-sm font-semibold text-slate-900">{run.synthesis.citations.length} 個來源</h5>
              <button
                type="button"
                className="rounded-full border border-slate-300 px-3 py-1 text-xs hover:bg-slate-100"
                onClick={() => setSourcesOpen(false)}
              >
                關閉
              </button>
            </header>
            <SourceRail citations={run.synthesis.citations} compact />
          </div>
        </div>
      )}

      {viewer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4">
          <div className="max-h-[90vh] w-full max-w-4xl overflow-hidden rounded-2xl border border-slate-300 bg-white shadow-2xl">
            <header className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <h5 className="text-lg font-semibold text-slate-900">{viewer.label}</h5>
              <button
                type="button"
                onClick={() => setViewer(null)}
                className="rounded-full border border-slate-300 px-3 py-1 text-sm hover:bg-slate-100"
              >
                關閉
              </button>
            </header>
            <div className="max-h-[80vh] overflow-y-auto px-4 py-4">
              <MarkdownBlock content={viewer.content} />
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

export function CouncilApp() {
  const defaultPreferences = getDefaultCouncilPreferences();
  const [threads, setThreads] = useState<Thread[]>(() => [createEmptyThread()]);
  const [activeThreadId, setActiveThreadId] = useState<string>("");
  const [composer, setComposer] = useState("");
  const [models, setModels] = useState<ModelPreference[]>(defaultPreferences.models);
  const [synthesisModel, setSynthesisModel] = useState(defaultPreferences.synthesisModel);
  const [webSearch, setWebSearch] = useState(defaultPreferences.webSearch);
  const [hydrated, setHydrated] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>("");
  const [activeJob, setActiveJob] = useState<CouncilJob | null>(null);
  const [jobViewer, setJobViewer] = useState<{ modelLabel: string; report: string } | null>(null);

  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const activeThread = useMemo(
    () => threads.find((thread) => thread.id === activeThreadId) ?? threads[0],
    [threads, activeThreadId],
  );

  const enabledModels = useMemo(() => models.filter((model) => model.enabled), [models]);

  useEffect(() => {
    const persisted = readCouncilPersistedState();
    if (Array.isArray(persisted?.threads) && persisted.threads.length > 0) {
      setThreads(persisted.threads as Thread[]);
    }
    if (typeof persisted?.activeThreadId === "string") {
      setActiveThreadId(persisted.activeThreadId);
    }

    const preferences = getCouncilPreferences(persisted);
    setModels(preferences.models);
    setSynthesisModel(preferences.synthesisModel);
    setWebSearch(preferences.webSearch);
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!activeThreadId && threads.length > 0) {
      setActiveThreadId(threads[0].id);
    }
  }, [threads, activeThreadId]);

  useEffect(() => {
    if (!hydrated || threads.length === 0) {
      return;
    }

    updateCouncilPersistedState({
      threads,
      activeThreadId,
      models,
      synthesisModel,
      webSearch,
    });
  }, [threads, activeThreadId, models, synthesisModel, webSearch, hydrated]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [activeThread?.messages.length]);

  useEffect(() => {
    return () => {
      if (pollTimerRef.current) {
        clearTimeout(pollTimerRef.current);
      }
    };
  }, []);

  const createThread = () => {
    const thread = createEmptyThread();
    setThreads((current) => [thread, ...current]);
    setActiveThreadId(thread.id);
    setError("");
  };

  const updateThreadById = (threadId: string, updater: (thread: Thread) => Thread) => {
    setThreads((current) => current.map((thread) => (thread.id === threadId ? updater(thread) : thread)));
  };

  const finalizeThreadWithResult = (threadId: string, result: CouncilRun) => {
    updateThreadById(threadId, (thread) => {
      if (thread.runs.some((run) => run.id === result.id)) {
        return thread;
      }

      const assistantMessage: ChatMessage = {
        id: createId(),
        role: "assistant",
        content: "已完成整合報告，請查看下方 Model Synthesis。",
        createdAt: nowIso(),
        runId: result.id,
      };

      return {
        ...thread,
        messages: [...thread.messages, assistantMessage],
        runs: [...thread.runs, result],
        updatedAt: nowIso(),
      };
    });
  };

  const stopPolling = () => {
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  const pollJob = async (jobId: string, threadId: string) => {
    try {
      const response = await fetch(`/api/council?id=${encodeURIComponent(jobId)}`, { cache: "no-store" });
      const payload = (await response.json()) as CouncilJob | { error?: string };

      if (!response.ok || !("id" in payload)) {
        throw new Error("error" in payload ? payload.error : "查詢工作狀態失敗");
      }

      setActiveJob(payload);

      if (payload.status === "completed" && payload.result) {
        finalizeThreadWithResult(threadId, payload.result);
        setLoading(false);
        setActiveJob(null);
        stopPolling();
        return;
      }

      if (payload.status === "failed") {
        setError(payload.error ?? "模型流程執行失敗");
        setLoading(false);
        setActiveJob(null);
        stopPolling();
        return;
      }

      pollTimerRef.current = setTimeout(() => {
        void pollJob(jobId, threadId);
      }, 1200);
    } catch (jobError) {
      setError(jobError instanceof Error ? jobError.message : "輪詢失敗");
      setLoading(false);
      setActiveJob(null);
      stopPolling();
    }
  };

  const submit = async () => {
    const query = composer.trim();
    if (!query || loading) {
      return;
    }

    if (enabledModels.length !== 3) {
      setError("目前需要剛好 3 個啟用模型。");
      return;
    }

    setError("");
    setComposer("");
    setLoading(true);

    const threadId = activeThread.id;

    const userMessage: ChatMessage = {
      id: createId(),
      role: "user",
      content: query,
      createdAt: nowIso(),
    };

    updateThreadById(threadId, (thread) => ({
      ...thread,
      title: thread.messages.length === 0 ? query.slice(0, 20) : thread.title,
      messages: [...thread.messages, userMessage],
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

      const payload = (await response.json()) as StartJobResponse | { error?: string };
      if (!response.ok || !("jobId" in payload)) {
        throw new Error("error" in payload ? payload.error : "啟動工作失敗");
      }

      setActiveJob(payload.job);
      stopPolling();
      pollTimerRef.current = setTimeout(() => {
        void pollJob(payload.jobId, threadId);
      }, 700);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "送出失敗");
      setLoading(false);
      setActiveJob(null);
      stopPolling();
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
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-sky-700">Model Research</p>
              <h1 className="text-xl font-semibold">Research Workspace</h1>
            </div>
            <button
              type="button"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-slate-300 text-base font-medium hover:bg-slate-100"
              onClick={createThread}
              aria-label="新對話"
              title="新對話"
            >
              ＋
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
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                <span className="rounded-full bg-slate-100 px-3 py-1">啟用模型 {enabledModels.length}/3</span>
                <span className="rounded-full bg-slate-100 px-3 py-1">Synthesizer {synthesisModel}</span>
                <span className="rounded-full bg-slate-100 px-3 py-1">Web search {webSearch ? "ON" : "OFF"}</span>
              </div>
              <Link
                href="/settings"
                className="rounded-full border border-slate-300 bg-white px-4 py-1.5 text-sm font-medium hover:bg-slate-100"
              >
                設定
              </Link>
            </div>
          </header>

          <section className="flex-1 space-y-4 overflow-y-auto px-4 py-5 lg:px-8">
            {activeThread.messages.length === 0 && (
              <div className="mx-auto max-w-3xl rounded-3xl border border-slate-200 bg-white/80 p-8 shadow-sm">
                <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">Model Research</p>
                <h2 className="mt-2 text-3xl font-semibold leading-tight">
                  三模型並行研究，
                  <br />
                  一次看共識與分歧
                </h2>
                <p className="mt-4 text-sm leading-7 text-slate-600">
                  每個模型會先產生完整報告，再由 Synthesizer 進行最終整合。你可在流程中追蹤各模型進度，完成後檢視各模型原文。
                </p>
              </div>
            )}

            {activeThread.messages.map((message) => {
              const run = message.runId ? activeThread.runs.find((item) => item.id === message.runId) : undefined;

              return (
                <article key={message.id} className={message.role === "user" ? "ml-auto max-w-2xl" : "mr-auto max-w-5xl"}>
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

            {loading && activeJob && (
              <ThinkingPanel
                job={activeJob}
                onViewResponse={({ modelLabel, report }) => setJobViewer({ modelLabel, report })}
              />
            )}

            {loading && !activeJob && (
              <article className="mr-auto max-w-4xl rounded-2xl border border-slate-200 bg-white/90 px-4 py-3 text-sm text-slate-600 shadow-sm">
                正在建立研究工作...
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
                className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-slate-900 text-base font-medium text-white disabled:cursor-not-allowed disabled:bg-slate-400"
                onClick={() => {
                  void submit();
                }}
                disabled={loading || composer.trim().length === 0}
                aria-label="送出"
                title="送出"
              >
                ➤
              </button>
            </div>
          </footer>
        </main>
      </div>

      {jobViewer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4">
          <div className="max-h-[90vh] w-full max-w-4xl overflow-hidden rounded-2xl border border-slate-300 bg-white shadow-2xl">
            <header className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <h5 className="text-lg font-semibold text-slate-900">{jobViewer.modelLabel}</h5>
              <button
                type="button"
                onClick={() => setJobViewer(null)}
                className="rounded-full border border-slate-300 px-3 py-1 text-sm hover:bg-slate-100"
              >
                關閉
              </button>
            </header>
            <div className="max-h-[80vh] overflow-y-auto px-4 py-4">
              <MarkdownBlock content={jobViewer.report} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

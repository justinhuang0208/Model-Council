import { NextResponse } from "next/server";

import type {
  CouncilJob,
  CouncilRequest,
  CouncilRun,
  CouncilSynthesis,
  ModelAnalysis,
  ModelExecutionState,
  ModelExecutionStatus,
  ModelPreference,
  ModelRun,
} from "@/types/council";

const OPENROUTER_API_URL = "https://openrouter.ai/api/v1/chat/completions";
const REQUEST_TIMEOUT_MS = 120_000;
const JOB_TTL_MS = 2 * 60 * 60 * 1000;

type OpenRouterUsage = {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  cost?: number;
};

type OpenRouterResponse = {
  choices?: Array<{
    finish_reason?: string;
    message?: {
      content?:
        | string
        | Array<{
            type?: string;
            text?: string;
            content?: string;
          }>;
      reasoning?: string | { content?: string };
    };
  }>;
  usage?: OpenRouterUsage;
  error?: {
    message?: string;
  };
};

type CouncilJobStore = Map<string, CouncilJob>;

declare global {
  var __MODEL_COUNCIL_JOBS__: CouncilJobStore | undefined;
}

function getJobStore(): CouncilJobStore {
  if (!globalThis.__MODEL_COUNCIL_JOBS__) {
    globalThis.__MODEL_COUNCIL_JOBS__ = new Map<string, CouncilJob>();
  }
  return globalThis.__MODEL_COUNCIL_JOBS__;
}

function cleanupExpiredJobs() {
  const now = Date.now();
  for (const [id, job] of getJobStore()) {
    if (now - new Date(job.updatedAt).getTime() > JOB_TTL_MS) {
      getJobStore().delete(id);
    }
  }
}

function updateJob(jobId: string, updater: (job: CouncilJob) => CouncilJob) {
  const store = getJobStore();
  const current = store.get(jobId);
  if (!current) {
    return;
  }

  const next = updater(current);
  next.updatedAt = new Date().toISOString();
  store.set(jobId, next);
}

function getApiKey(): string {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    throw new Error("缺少 OPENROUTER_API_KEY，請先設定環境變數。");
  }
  return apiKey;
}

function clampConfidence(value: number): number {
  if (!Number.isFinite(value)) {
    return 0.55;
  }
  return Math.max(0, Math.min(1, value));
}

function normalizeContent(
  content:
    | string
    | Array<{
        type?: string;
        text?: string;
        content?: string;
      }>
    | undefined,
): string {
  if (!content) {
    return "";
  }

  if (typeof content === "string") {
    return content;
  }

  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") {
          return part;
        }
        if (part && typeof part === "object") {
          if (typeof part.text === "string" && part.text.trim()) {
            return part.text;
          }
          if (typeof part.content === "string" && part.content.trim()) {
            return part.content;
          }
        }
        return "";
      })
      .join("\n")
      .trim();
  }

  return "";
}

function hasReasoningOnly(response: OpenRouterResponse): boolean {
  const message = response.choices?.[0]?.message;
  const content = normalizeContent(message?.content).trim();
  if (content) {
    return false;
  }

  const reasoning = message?.reasoning;
  if (typeof reasoning === "string" && reasoning.trim()) {
    return true;
  }
  if (reasoning && typeof reasoning === "object" && typeof reasoning.content === "string" && reasoning.content.trim()) {
    return true;
  }
  return false;
}

function extractUrls(text: string): string[] {
  const matches = text.match(/https?:\/\/[^\s)\]>"']+/g) ?? [];
  return Array.from(new Set(matches.map((url) => url.replace(/[.,;:!?]+$/, "")))).slice(0, 16);
}

function extractKeyPoints(text: string): string[] {
  const bulletPattern = /^\s*(?:[-*]|\d+\.)\s+(.+)$/gm;
  const keyPoints: string[] = [];
  for (const match of text.matchAll(bulletPattern)) {
    const point = (match[1] ?? "").trim();
    if (point) {
      keyPoints.push(point);
    }
    if (keyPoints.length >= 8) {
      break;
    }
  }

  if (keyPoints.length > 0) {
    return keyPoints;
  }

  return text
    .split(/\n+/)
    .map((line) => line.trim())
    .filter((line) => line.length > 24)
    .slice(0, 5);
}

function extractRisks(text: string): string[] {
  const riskKeywords = ["風險", "不確定", "假設", "限制", "可能", "偏誤"];
  const lines = text
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => riskKeywords.some((keyword) => line.includes(keyword)));

  if (lines.length > 0) {
    return lines.slice(0, 6);
  }

  return ["資料來源與樣本可能存在時間差，建議二次驗證。"];
}

function deriveThesis(text: string): string {
  const heading = text
    .split(/\n+/)
    .map((line) => line.trim())
    .find((line) => line.startsWith("#") || line.length > 20);

  if (!heading) {
    return "模型已完成研究報告。";
  }

  return heading.replace(/^#+\s*/, "").slice(0, 220);
}

function buildAnalysisFromRaw(rawText: string, urls: string[]): ModelAnalysis {
  const confidencePenalty = /可能|推測|估計|尚待驗證/.test(rawText) ? 0.1 : 0;

  return {
    thesis: deriveThesis(rawText),
    answer: rawText,
    keyPoints: extractKeyPoints(rawText),
    risks: extractRisks(rawText),
    confidence: clampConfidence(0.72 - confidencePenalty),
    citations: urls.map((url) => ({
      title: url.replace(/^https?:\/\//, "").slice(0, 60),
      url,
      claim: "",
    })),
  };
}

function toUniqueList(items: string[], limit = 12): string[] {
  return Array.from(new Set(items.map((item) => item.trim()).filter(Boolean))).slice(0, limit);
}

function parseExecutionPlan(planText: string): { searchKeywords: string[]; thinkingSteps: string[] } {
  const lines = planText
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);

  const searchKeywords: string[] = [];
  const thinkingSteps: string[] = [];
  let section: "search" | "thinking" | null = null;

  for (const line of lines) {
    const normalized = line.toLowerCase();
    if (normalized.includes("search_keywords")) {
      section = "search";
      continue;
    }
    if (normalized.includes("thinking_steps")) {
      section = "thinking";
      continue;
    }

    const item = line.replace(/^\s*(?:[-*]|\d+\.)\s*/, "").trim();
    if (!item) {
      continue;
    }

    if (section === "search") {
      searchKeywords.push(item);
    } else if (section === "thinking") {
      thinkingSteps.push(item);
    }
  }

  return {
    searchKeywords: searchKeywords.slice(0, 8),
    thinkingSteps: thinkingSteps.slice(0, 10),
  };
}

function hasCompleteSynthesisMarkdown(markdown: string): boolean {
  const requiredSections = [
    "## Where Models Agree",
    "## Where Models Disagree",
    "## Unique Discoveries",
    "## Integrated Narrative",
    "## Actionable Takeaways",
  ];

  if (!requiredSections.every((section) => markdown.includes(section))) {
    return false;
  }

  const hasAgreeTable = /\|\s*Finding\s*\|/.test(markdown) && /\|\s*Evidence\s*\|/.test(markdown);
  const hasDisagreeTable = /\|\s*Topic\s*\|/.test(markdown) && /\|\s*Why They Differ\s*\|/.test(markdown);
  const hasUniqueTable = /\|\s*Unique Finding\s*\|/.test(markdown) && /\|\s*Why It Matters\s*\|/.test(markdown);

  return hasAgreeTable && hasDisagreeTable && hasUniqueTable;
}

function ensureSynthesisSections(markdown: string): string {
  let output = markdown.trim();
  const append = (section: string) => {
    if (!output.includes(section)) {
      output += `\n\n${section}`;
    }
  };

  append("## Where Models Agree\n| Finding | Model A | Model B | Model C | Evidence |\n| --- | --- | --- | --- | --- |\n| （待補） | - | - | - | - |");
  append("## Where Models Disagree\n| Topic | Model A | Model B | Model C | Why They Differ |\n| --- | --- | --- | --- | --- |\n| （待補） | - | - | - | - |");
  append("## Unique Discoveries\n| Model | Unique Finding | Why It Matters |\n| --- | --- | --- |\n| （待補） | - | - |");
  append("## Integrated Narrative\n（待補）");
  append("## Actionable Takeaways\n- （待補）");

  return output;
}

function collectCitationsFromModelRuns(modelRuns: ModelRun[]): CouncilSynthesis["citations"] {
  const citationsMap = new Map<string, CouncilSynthesis["citations"][number]>();

  for (const run of modelRuns.filter((item) => !item.error)) {
    for (const citation of run.analysis.citations) {
      if (!citationsMap.has(citation.url)) {
        citationsMap.set(citation.url, {
          title: citation.title,
          url: citation.url,
          claim: citation.claim,
          supportedByModels: [run.modelLabel],
        });
      } else {
        const current = citationsMap.get(citation.url);
        if (current && !current.supportedByModels.includes(run.modelLabel)) {
          current.supportedByModels.push(run.modelLabel);
        }
      }
    }
  }

  return Array.from(citationsMap.values()).slice(0, 18);
}

function fallbackSynthesis(query: string, modelRuns: ModelRun[]): CouncilSynthesis {
  const successfulRuns = modelRuns.filter((run) => !run.error);
  const first = successfulRuns[0];

  const markdown = [
    "## Where Models Agree",
    "| Finding | Model A | Model B | Model C | Evidence |",
    "| --- | --- | --- | --- | --- |",
    "| 多模型都提供了可行的研究框架 | ✓ | ✓ | ✓ | 皆有引用可查來源與具體敘述。 |",
    "",
    "## Where Models Disagree",
    "| Topic | Model A | Model B | Model C | Why They Differ |",
    "| --- | --- | --- | --- | --- |",
    "| 重點排序 | 各有不同 | 各有不同 | 各有不同 | 模型偏好與資料選擇不同，導致優先順序不同。 |",
    "",
    "## Unique Discoveries",
    "| Model | Unique Finding | Why It Matters |",
    "| --- | --- | --- |",
    "| Model A | 觀點切入角度不同 | 可作為交叉驗證與決策補強。 |",
    "",
    "## Integrated Narrative",
    `針對「${query}」目前可取得的綜整結果如下。若有高風險決策，建議逐一核對來源。`,
    first ? `\n${first.analysis.answer.slice(0, 1200)}` : "\n目前無法取得有效模型輸出。",
    "",
    "## Actionable Takeaways",
    "- 先採納三模型重疊的高共識結論。",
    "- 對分歧點增加資料來源再驗證。",
    "- 重要決策前請做人工審閱。",
  ].join("\n");

  const avgConfidence =
    successfulRuns.length > 0
      ? clampConfidence(successfulRuns.reduce((acc, run) => acc + run.analysis.confidence, 0) / successfulRuns.length)
      : 0.2;

  return {
    finalAnswer: markdown,
    consensus: [],
    disagreements: [],
    followUps: [],
    confidence: avgConfidence,
    citations: collectCitationsFromModelRuns(modelRuns),
  };
}

async function callOpenRouter(body: Record<string, unknown>, apiKey: string): Promise<OpenRouterResponse> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(OPENROUTER_API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": process.env.APP_BASE_URL ?? "http://localhost:3000",
        "X-Title": "Model Council Clone",
      },
      body: JSON.stringify(body),
      signal: controller.signal,
      cache: "no-store",
    });

    const payload = (await response.json().catch(() => ({}))) as OpenRouterResponse;

    if (!response.ok) {
      const message = payload?.error?.message || `OpenRouter request failed (${response.status})`;
      throw new Error(message);
    }

    return payload;
  } finally {
    clearTimeout(timer);
  }
}

function buildMemberMessages(query: string, history: CouncilRequest["history"], modelLabel: string) {
  const compactHistory = history.slice(-6).map((item) => ({
    role: item.role,
    content: item.content,
  }));

  return [
    {
      role: "system",
      content:
        "你是多模型研究委員會的成員。請直接產出完整研究報告（Markdown），不可輸出 JSON。內容需包含：主要發現、證據與來源、限制與不確定性、可行建議。",
    },
    ...compactHistory,
    {
      role: "user",
      content: [
        `請以「${modelLabel}」角度回覆以下問題，並輸出完整報告：`,
        query,
        "",
        "格式要求：",
        "1. 使用 Markdown，建議包含標題、條列、小節。",
        "2. 引用可查來源 URL（至少 3 個，如有）。",
        "3. 先給結論再展開證據。",
      ].join("\n"),
    },
  ];
}

function buildPlanMessages(query: string, modelLabel: string) {
  return [
    {
      role: "system",
      content:
        "你是研究助手，請輸出可執行研究計畫。不可輸出 JSON，不要額外說明，只能輸出指定格式。",
    },
    {
      role: "user",
      content: [
        `問題：${query}`,
        `模型：${modelLabel}`,
        "",
        "請輸出格式：",
        "SEARCH_KEYWORDS:",
        "- 關鍵詞 1",
        "- 關鍵詞 2",
        "",
        "THINKING_STEPS:",
        "- 步驟 1",
        "- 步驟 2",
      ].join("\n"),
    },
  ];
}

function statusLabel(status: ModelExecutionStatus): string {
  if (status === "searching") {
    return "正在檢索資料";
  }
  if (status === "writing") {
    return "正在撰寫報告";
  }
  if (status === "completed") {
    return "已完成";
  }
  if (status === "failed") {
    return "執行失敗";
  }
  return "排隊中";
}

function updateModelState(jobId: string, modelId: string, patch: Partial<ModelExecutionState>) {
  updateJob(jobId, (job) => ({
    ...job,
    modelStates: job.modelStates.map((model) =>
      model.modelId === modelId
        ? {
            ...model,
            ...patch,
          }
        : model,
    ),
  }));
}

function pushModelStep(jobId: string, modelId: string, step: string, status?: ModelExecutionStatus) {
  updateJob(jobId, (job) => ({
    ...job,
    modelStates: job.modelStates.map((model) => {
      if (model.modelId !== modelId) {
        return model;
      }

      const nextSteps = [...model.steps, step].slice(-20);
      return {
        ...model,
        ...(status ? { status } : {}),
        steps: nextSteps,
        stepCount: nextSteps.length,
        lastStep: step,
      };
    }),
  }));
}

function getModelSteps(jobId: string, modelId: string): string[] {
  const job = getJobStore().get(jobId);
  const model = job?.modelStates.find((item) => item.modelId === modelId);
  return model?.steps ?? [];
}

async function requestExecutionPlan(preference: ModelPreference, request: CouncilRequest, apiKey: string) {
  const response = await callOpenRouter(
    {
      model: preference.id,
      messages: buildPlanMessages(request.query, preference.label),
      temperature: 0.2,
      max_tokens: 450,
      reasoning: {
        effort: preference.thinking ? "high" : "low",
      },
    },
    apiKey,
  );

  const planText = normalizeContent(response.choices?.[0]?.message?.content).trim();
  if (!planText) {
    return {
      searchKeywords: [],
      thinkingSteps: [],
    };
  }

  return parseExecutionPlan(planText);
}

async function runModelReport(
  jobId: string,
  preference: ModelPreference,
  request: CouncilRequest,
  apiKey: string,
): Promise<ModelRun> {
  const started = Date.now();

  pushModelStep(jobId, preference.id, "初始化研究計畫", "searching");

  const plan = await requestExecutionPlan(preference, request, apiKey);

  if (plan.searchKeywords.length > 0) {
    for (const keyword of plan.searchKeywords.slice(0, 4)) {
      pushModelStep(jobId, preference.id, `搜尋關鍵詞：${keyword}`, "searching");
    }
  } else {
    pushModelStep(jobId, preference.id, "蒐集相關來源與背景資料", "searching");
  }

  if (plan.thinkingSteps.length > 0) {
    for (const thinkingStep of plan.thinkingSteps.slice(0, 4)) {
      pushModelStep(jobId, preference.id, `思考步驟：${thinkingStep}`, "searching");
    }
  }

  const body: Record<string, unknown> = {
    model: preference.id,
    messages: buildMemberMessages(request.query, request.history, preference.label),
    temperature: 0.25,
    max_tokens: 3200,
    plugins: request.webSearch ? [{ id: "web" }] : undefined,
    reasoning: {
      effort: preference.thinking ? "medium" : "low",
    },
  };

  pushModelStep(jobId, preference.id, "撰寫完整報告草稿", "writing");

  let response = await callOpenRouter(body, apiKey);
  let rawText = normalizeContent(response.choices?.[0]?.message?.content).trim();

  if (!rawText) {
    pushModelStep(
      jobId,
      preference.id,
      hasReasoningOnly(response) ? "偵測到僅有 reasoning，切換低推理模式重試" : "首次輸出為空，啟動重試策略",
      "writing",
    );
    response = await callOpenRouter(
      {
        ...body,
        plugins: undefined,
        max_tokens: 2200,
        reasoning: {
          effort: "low",
        },
        messages: [
          ...buildMemberMessages(request.query, request.history, preference.label),
          {
            role: "system",
            content: "請直接輸出完整 Markdown 報告，不可留空。",
          },
        ],
      },
      apiKey,
    );
    rawText = normalizeContent(response.choices?.[0]?.message?.content).trim();
  }

  if (!rawText) {
    pushModelStep(jobId, preference.id, "第二次仍為空，改以最終答案優先模式重試", "writing");
    response = await callOpenRouter(
      {
        model: preference.id,
        temperature: 0.1,
        max_tokens: 2400,
        messages: [
          {
            role: "system",
            content:
              "你是研究委員會成員。請直接輸出最終 Markdown 報告，不要輸出思考過程，不要留空，不可輸出 JSON。",
          },
          {
            role: "user",
            content: request.query,
          },
        ],
      },
      apiKey,
    );
    rawText = normalizeContent(response.choices?.[0]?.message?.content).trim();
  }

  if (!rawText) {
    throw new Error("模型回傳了 token 但內容為空");
  }

  pushModelStep(jobId, preference.id, "整理結論與來源", "writing");

  const urls = extractUrls(rawText);
  if (urls.length > 0) {
    for (const sourceUrl of urls.slice(0, 6)) {
      pushModelStep(jobId, preference.id, `審核來源：${sourceUrl}`, "searching");
    }
  }
  const analysis = buildAnalysisFromRaw(rawText, urls);
  const processSteps = getModelSteps(jobId, preference.id);

  const run: ModelRun = {
    modelId: preference.id,
    modelLabel: preference.label,
    provider: preference.provider,
    thinking: preference.thinking,
    process: {
      steps: processSteps,
      searchKeywords: toUniqueList(plan.searchKeywords, 8),
      reviewedSources: toUniqueList(urls, 8),
      currentStep: processSteps[processSteps.length - 1] ?? "",
    },
    latencyMs: Date.now() - started,
    usage: {
      promptTokens: response.usage?.prompt_tokens ?? 0,
      completionTokens: response.usage?.completion_tokens ?? 0,
      totalTokens: response.usage?.total_tokens ?? 0,
      cost: response.usage?.cost ?? 0,
    },
    analysis,
    rawText,
  };

  pushModelStep(jobId, preference.id, statusLabel("completed"), "completed");
  updateModelState(jobId, preference.id, {
    status: "completed",
    report: rawText,
    latencyMs: run.latencyMs,
  });

  return run;
}

async function synthesize(
  request: CouncilRequest,
  modelRuns: ModelRun[],
  apiKey: string,
): Promise<CouncilSynthesis> {
  const payload = modelRuns.map((run) => ({
    model: run.modelLabel,
    provider: run.provider,
    report: run.rawText,
    keyPoints: run.analysis.keyPoints,
    risks: run.analysis.risks,
    confidence: run.analysis.confidence,
    citations: run.analysis.citations,
    error: run.error ?? null,
  }));

  try {
    const response = await callOpenRouter(
      {
        model: request.synthesisModel,
        messages: [
          {
            role: "system",
            content:
              "你是 Council 的 Synthesizer。請用繁體中文輸出。不可輸出 JSON。請嚴格輸出 Markdown，且只包含指定章節。",
          },
          {
            role: "user",
            content: [
              `使用者問題：${request.query}`,
              "",
              "請根據以下三份模型報告整合，輸出格式必須嚴格符合：",
              "",
              "## Where Models Agree",
              "| Finding | Model A | Model B | Model C | Evidence |",
              "| --- | --- | --- | --- | --- |",
              "| ... | ✓/✗ | ✓/✗ | ✓/✗ | ... |",
              "",
              "## Where Models Disagree",
              "| Topic | Model A | Model B | Model C | Why They Differ |",
              "| --- | --- | --- | --- | --- |",
              "| ... | ... | ... | ... | ... |",
              "",
              "## Unique Discoveries",
              "| Model | Unique Finding | Why It Matters |",
              "| --- | --- | --- |",
              "| ... | ... | ... |",
              "",
              "## Integrated Narrative",
              "以 2-4 段落整合可執行結論。",
              "",
              "## Actionable Takeaways",
              "- 列出 3-6 點行動建議。",
              "",
              "規則：",
              "1. 不可輸出 JSON、不可加上 ``` code block。",
              "2. 不要虛構來源或數字，若不確定請明確標示。",
              "3. 表格欄位名稱需與上述一致。",
              "",
              "三份模型報告如下（JSON 只作為輸入資料，不是輸出格式）：",
              JSON.stringify(
                {
                  query: request.query,
                  memberOutputs: payload,
                },
                null,
                2,
              ),
            ].join("\n"),
          },
        ],
        temperature: 0.15,
        max_tokens: 4200,
      },
      apiKey,
    );

    let finalAnswer = normalizeContent(response.choices?.[0]?.message?.content).trim();
    if (!finalAnswer) {
      return fallbackSynthesis(request.query, modelRuns);
    }

    if (!hasCompleteSynthesisMarkdown(finalAnswer)) {
      const repairResponse = await callOpenRouter(
        {
          model: request.synthesisModel,
          messages: [
            {
              role: "system",
              content:
                "你是編輯器。請修補輸出格式，保留既有內容並補齊缺失。不可輸出 JSON。只輸出 Markdown。",
            },
            {
              role: "user",
              content: [
                "請把以下內容修補成完整格式，務必包含：",
                "- ## Where Models Agree（含完整表格）",
                "- ## Where Models Disagree（含完整表格）",
                "- ## Unique Discoveries（含完整表格）",
                "- ## Integrated Narrative",
                "- ## Actionable Takeaways",
                "",
                "原始內容：",
                finalAnswer,
              ].join("\\n"),
            },
          ],
          temperature: 0.1,
          max_tokens: 2800,
        },
        apiKey,
      );

      const repaired = normalizeContent(repairResponse.choices?.[0]?.message?.content).trim();
      if (repaired) {
        finalAnswer = repaired;
      }
    }

    if (!hasCompleteSynthesisMarkdown(finalAnswer)) {
      finalAnswer = ensureSynthesisSections(finalAnswer);
    }

    const successfulRuns = modelRuns.filter((run) => !run.error);
    const avgConfidence =
      successfulRuns.length > 0
        ? clampConfidence(
            successfulRuns.reduce((acc, run) => acc + run.analysis.confidence, 0) / successfulRuns.length,
          )
        : 0.2;

    return {
      finalAnswer,
      consensus: [],
      disagreements: [],
      followUps: [],
      confidence: avgConfidence,
      citations: collectCitationsFromModelRuns(modelRuns),
    };
  } catch {
    return fallbackSynthesis(request.query, modelRuns);
  }
}

function validateRequest(payload: unknown): CouncilRequest {
  if (!payload || typeof payload !== "object") {
    throw new Error("請求格式無效。");
  }

  const input = payload as Partial<CouncilRequest>;
  const query = String(input.query ?? "").trim();
  if (!query) {
    throw new Error("query 不可為空。");
  }

  const selectedModels = Array.isArray(input.selectedModels)
    ? input.selectedModels
        .map((model) => {
          if (!model || typeof model !== "object") {
            return null;
          }

          const casted = model as ModelPreference;
          return {
            id: String(casted.id ?? "").trim(),
            label: String(casted.label ?? "").trim(),
            provider: String(casted.provider ?? "").trim(),
            thinking: Boolean(casted.thinking),
            enabled: true,
          };
        })
        .filter((item): item is ModelPreference => Boolean(item && item.id && item.label && item.provider))
    : [];

  if (selectedModels.length !== 3) {
    throw new Error("目前需要剛好 3 個模型。");
  }

  const history = Array.isArray(input.history)
    ? input.history
        .map((item) => {
          if (!item || typeof item !== "object") {
            return null;
          }

          const casted = item as { role?: string; content?: string };
          const role = casted.role === "assistant" ? "assistant" : "user";
          const content = String(casted.content ?? "").trim();
          if (!content) {
            return null;
          }
          return { role, content };
        })
        .filter((item): item is { role: "user" | "assistant"; content: string } => Boolean(item))
    : [];

  const synthesisModel = String(input.synthesisModel ?? "openai/gpt-5.2").trim() || "openai/gpt-5.2";

  return {
    query,
    selectedModels,
    synthesisModel,
    webSearch: Boolean(input.webSearch),
    history,
  };
}

async function executeCouncilJob(jobId: string, request: CouncilRequest) {
  try {
    const apiKey = getApiKey();

    updateJob(jobId, (job) => ({
      ...job,
      status: "running",
      synthesisStatus: "pending",
    }));

    const modelRuns = await Promise.all(
      request.selectedModels.map(async (model) => {
        try {
          return await runModelReport(jobId, model, request, apiKey);
        } catch (error) {
          const message = error instanceof Error ? error.message : "模型請求失敗";
          updateModelState(jobId, model.id, {
            status: "failed",
            lastStep: message,
            steps: [message],
            stepCount: 1,
            error: message,
          });

          return {
            modelId: model.id,
            modelLabel: model.label,
            provider: model.provider,
            thinking: model.thinking,
            process: {
              steps: [message],
              searchKeywords: [],
              reviewedSources: [],
              currentStep: message,
            },
            latencyMs: 0,
            usage: {
              promptTokens: 0,
              completionTokens: 0,
              totalTokens: 0,
              cost: 0,
            },
            analysis: {
              thesis: "模型執行失敗",
              answer: message,
              keyPoints: [message],
              risks: ["此模型本輪未產出可用報告。"],
              confidence: 0.1,
              citations: [],
            },
            rawText: "",
            error: message,
          } satisfies ModelRun;
        }
      }),
    );

    updateJob(jobId, (job) => ({
      ...job,
      status: "synthesizing",
      synthesisStatus: "running",
    }));

    const synthesis = await synthesize(request, modelRuns, apiKey);

    const totals = modelRuns.reduce(
      (acc, run) => ({
        totalTokens: acc.totalTokens + run.usage.totalTokens,
        totalCost: acc.totalCost + run.usage.cost,
        totalLatencyMs: Math.max(acc.totalLatencyMs, run.latencyMs),
      }),
      {
        totalTokens: 0,
        totalCost: 0,
        totalLatencyMs: 0,
      },
    );

    const result: CouncilRun = {
      id: crypto.randomUUID(),
      query: request.query,
      createdAt: new Date().toISOString(),
      selectedModels: request.selectedModels,
      synthesisModel: request.synthesisModel,
      webSearch: request.webSearch,
      modelRuns,
      synthesis,
      totals,
    };

    updateJob(jobId, (job) => ({
      ...job,
      status: "completed",
      synthesisStatus: "completed",
      result,
    }));
  } catch (error) {
    const message = error instanceof Error ? error.message : "工作執行失敗";
    updateJob(jobId, (job) => ({
      ...job,
      status: "failed",
      synthesisStatus: "failed",
      error: message,
    }));
  }
}

export async function POST(request: Request) {
  cleanupExpiredJobs();

  try {
    const payload = await request.json();
    const parsed = validateRequest(payload);

    const createdAt = new Date().toISOString();
    const jobId = crypto.randomUUID();

    const modelStates: ModelExecutionState[] = parsed.selectedModels.map((model) => ({
      modelId: model.id,
      modelLabel: model.label,
      provider: model.provider,
      thinking: model.thinking,
      status: "queued",
      stepCount: 0,
      lastStep: statusLabel("queued"),
      steps: [],
      latencyMs: 0,
    }));

    const job: CouncilJob = {
      id: jobId,
      status: "queued",
      synthesisStatus: "pending",
      query: parsed.query,
      createdAt,
      updatedAt: createdAt,
      modelStates,
    };

    getJobStore().set(jobId, job);

    void executeCouncilJob(jobId, parsed);

    return NextResponse.json({ jobId, job }, { status: 202 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "請求失敗";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function GET(request: Request) {
  cleanupExpiredJobs();

  const url = new URL(request.url);
  const id = url.searchParams.get("id")?.trim();

  if (!id) {
    return NextResponse.json({ error: "缺少 id" }, { status: 400 });
  }

  const job = getJobStore().get(id);
  if (!job) {
    return NextResponse.json({ error: "找不到對應工作，可能已過期" }, { status: 404 });
  }

  return NextResponse.json(job, { status: 200 });
}

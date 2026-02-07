import { NextResponse } from "next/server";

import type {
  CouncilRequest,
  CouncilRun,
  CouncilSynthesis,
  ModelAnalysis,
  ModelCitation,
  ModelPreference,
  ModelRun,
} from "@/types/council";

const OPENROUTER_API_URL = "https://openrouter.ai/api/v1/chat/completions";
const REQUEST_TIMEOUT_MS = 120_000;

type OpenRouterUsage = {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  cost?: number;
};

type OpenRouterResponse = {
  choices?: Array<{
    message?: {
      content?:
        | string
        | Array<{
            type?: string;
            text?: string;
          }>;
    };
  }>;
  usage?: OpenRouterUsage;
  error?: {
    message?: string;
  };
};

const MODEL_ANALYSIS_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    thesis: { type: "string" },
    answer: { type: "string" },
    keyPoints: {
      type: "array",
      items: { type: "string" },
      minItems: 2,
      maxItems: 8,
    },
    risks: {
      type: "array",
      items: { type: "string" },
      minItems: 1,
      maxItems: 6,
    },
    confidence: { type: "number", minimum: 0, maximum: 1 },
    citations: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          title: { type: "string" },
          url: { type: "string" },
          claim: { type: "string" },
        },
        required: ["title", "url", "claim"],
      },
      minItems: 0,
      maxItems: 12,
    },
  },
  required: ["thesis", "answer", "keyPoints", "risks", "confidence", "citations"],
};

const SYNTHESIS_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    finalAnswer: { type: "string" },
    consensus: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          point: { type: "string" },
          supportingModels: {
            type: "array",
            items: { type: "string" },
            minItems: 2,
            maxItems: 3,
          },
        },
        required: ["point", "supportingModels"],
      },
      minItems: 1,
      maxItems: 6,
    },
    disagreements: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          topic: { type: "string" },
          positions: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              properties: {
                model: { type: "string" },
                stance: { type: "string" },
              },
              required: ["model", "stance"],
            },
            minItems: 2,
            maxItems: 3,
          },
        },
        required: ["topic", "positions"],
      },
      minItems: 0,
      maxItems: 6,
    },
    followUps: {
      type: "array",
      items: { type: "string" },
      minItems: 0,
      maxItems: 5,
    },
    confidence: { type: "number", minimum: 0, maximum: 1 },
    citations: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          title: { type: "string" },
          url: { type: "string" },
          claim: { type: "string" },
          supportedByModels: {
            type: "array",
            items: { type: "string" },
            minItems: 1,
            maxItems: 3,
          },
        },
        required: ["title", "url", "claim", "supportedByModels"],
      },
      minItems: 0,
      maxItems: 12,
    },
  },
  required: [
    "finalAnswer",
    "consensus",
    "disagreements",
    "followUps",
    "confidence",
    "citations",
  ],
};

function getApiKey(): string {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    throw new Error("缺少 OPENROUTER_API_KEY，請先設定環境變數。");
  }
  return apiKey;
}

function normalizeContent(
  content:
    | string
    | Array<{
        type?: string;
        text?: string;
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
        if (part && typeof part === "object" && part.type === "text") {
          return part.text ?? "";
        }
        return "";
      })
      .join("\n")
      .trim();
  }

  return "";
}

function tryParseJson<T>(value: string): T | null {
  try {
    return JSON.parse(value) as T;
  } catch {
    // keep going
  }

  const firstBrace = value.indexOf("{");
  const lastBrace = value.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    const slice = value.slice(firstBrace, lastBrace + 1);
    try {
      return JSON.parse(slice) as T;
    } catch {
      return null;
    }
  }

  return null;
}

function clampConfidence(value: number): number {
  if (!Number.isFinite(value)) {
    return 0.5;
  }
  return Math.max(0, Math.min(1, value));
}

function sanitizeCitations(citations: unknown): ModelCitation[] {
  if (!Array.isArray(citations)) {
    return [];
  }

  return citations
    .map((citation) => {
      if (!citation || typeof citation !== "object") {
        return null;
      }

      const maybe = citation as Record<string, unknown>;
      const title = String(maybe.title ?? "").trim();
      const url = String(maybe.url ?? "").trim();
      const claim = String(maybe.claim ?? "").trim();

      if (!url.startsWith("http")) {
        return null;
      }

      return {
        title: title || "未命名來源",
        url,
        claim: claim || "",
      };
    })
    .filter((item): item is ModelCitation => item !== null);
}

function normalizeModelAnalysis(rawText: string, parsed?: Partial<ModelAnalysis> | null): ModelAnalysis {
  const thesis = String(parsed?.thesis ?? "").trim();
  const answer = String(parsed?.answer ?? "").trim();
  const keyPoints = Array.isArray(parsed?.keyPoints)
    ? parsed?.keyPoints.map((point) => String(point).trim()).filter(Boolean)
    : [];
  const risks = Array.isArray(parsed?.risks)
    ? parsed?.risks.map((risk) => String(risk).trim()).filter(Boolean)
    : [];

  const fallbackAnswer = rawText.trim() || "模型未回傳可讀內容。";

  return {
    thesis: thesis || fallbackAnswer.slice(0, 240),
    answer: answer || fallbackAnswer,
    keyPoints: keyPoints.length > 0 ? keyPoints.slice(0, 8) : ["模型未提供結構化重點。"],
    risks: risks.length > 0 ? risks.slice(0, 6) : ["模型未明確說明風險與不確定性。"],
    confidence: clampConfidence(Number(parsed?.confidence ?? 0.5)),
    citations: sanitizeCitations(parsed?.citations),
  };
}

function fallbackSynthesis(query: string, modelRuns: ModelRun[]): CouncilSynthesis {
  const successfulRuns = modelRuns.filter((run) => !run.error);
  const fallbackText =
    successfulRuns.map((run) => `【${run.modelLabel}】${run.analysis.answer}`).join("\n\n") ||
    "目前沒有可用模型輸出，請稍後重試。";

  const citationsMap = new Map<string, CouncilSynthesis["citations"][number]>();

  for (const run of successfulRuns) {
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

  return {
    finalAnswer: `針對「${query}」的整合結果（fallback）：\n\n${fallbackText}`,
    consensus: [
      {
        point: "多模型都建議在採取行動前進一步核對一次關鍵證據。",
        supportingModels: successfulRuns.slice(0, 3).map((run) => run.modelLabel),
      },
    ].filter((item) => item.supportingModels.length >= 2),
    disagreements:
      successfulRuns.length >= 2
        ? [
            {
              topic: "結論置信度",
              positions: successfulRuns.slice(0, 3).map((run) => ({
                model: run.modelLabel,
                stance: `信心分數約 ${(run.analysis.confidence * 100).toFixed(0)}%。`,
              })),
            },
          ]
        : [],
    followUps: ["需要更多第一手來源時，可重新執行並強化檢索條件。"],
    confidence:
      successfulRuns.length > 0
        ? clampConfidence(
            successfulRuns.reduce((acc, run) => acc + run.analysis.confidence, 0) / successfulRuns.length,
          )
        : 0.2,
    citations: Array.from(citationsMap.values()).slice(0, 12),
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

function buildModelMessages(query: string, history: CouncilRequest["history"]) {
  const compactHistory = history.slice(-6).map((item) => ({
    role: item.role,
    content: item.content,
  }));

  return [
    {
      role: "system",
      content:
        "你是 Council 成員之一。請用繁體中文回覆，重視可驗證性。請先給結論，再列重點與風險，引用可查證來源。",
    },
    ...compactHistory,
    {
      role: "user",
      content: query,
    },
  ];
}

async function runModel(
  preference: ModelPreference,
  request: CouncilRequest,
  apiKey: string,
): Promise<ModelRun> {
  const started = Date.now();

  const baseBody: Record<string, unknown> = {
    model: preference.id,
    messages: buildModelMessages(request.query, request.history),
    temperature: 0.2,
    max_tokens: 1600,
    plugins: request.webSearch ? [{ id: "web" }] : undefined,
    reasoning: {
      effort: preference.thinking ? "high" : "low",
    },
  };

  let rawText = "";
  let parsed: ModelAnalysis | null = null;
  let usage: OpenRouterUsage = {};

  try {
    const structuredResponse = await callOpenRouter(
      {
        ...baseBody,
        response_format: {
          type: "json_schema",
          json_schema: {
            name: "model_council_member_output",
            strict: true,
            schema: MODEL_ANALYSIS_SCHEMA,
          },
        },
      },
      apiKey,
    );

    usage = structuredResponse.usage ?? {};
    rawText = normalizeContent(structuredResponse.choices?.[0]?.message?.content).trim();
    parsed = tryParseJson<ModelAnalysis>(rawText);
  } catch {
    const fallbackResponse = await callOpenRouter(
      {
        ...baseBody,
        messages: [
          ...buildModelMessages(request.query, request.history),
          {
            role: "system",
            content:
              "請只回傳 JSON，欄位必須是 thesis, answer, keyPoints, risks, confidence, citations。citations 需包含 title/url/claim。",
          },
        ],
      },
      apiKey,
    );

    usage = fallbackResponse.usage ?? {};
    rawText = normalizeContent(fallbackResponse.choices?.[0]?.message?.content).trim();
    parsed = tryParseJson<ModelAnalysis>(rawText);
  }

  const analysis = normalizeModelAnalysis(rawText, parsed);

  return {
    modelId: preference.id,
    modelLabel: preference.label,
    provider: preference.provider,
    thinking: preference.thinking,
    latencyMs: Date.now() - started,
    usage: {
      promptTokens: usage.prompt_tokens ?? 0,
      completionTokens: usage.completion_tokens ?? 0,
      totalTokens: usage.total_tokens ?? 0,
      cost: usage.cost ?? 0,
    },
    analysis,
    rawText,
  };
}

async function synthesize(
  request: CouncilRequest,
  modelRuns: ModelRun[],
  apiKey: string,
): Promise<CouncilSynthesis> {
  const payload = modelRuns.map((run) => ({
    model: run.modelLabel,
    provider: run.provider,
    thesis: run.analysis.thesis,
    answer: run.analysis.answer,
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
              "你是 Council 的 Synthesizer。請用繁體中文輸出，整合三個模型的內容，清楚區分共識與分歧，避免超出證據範圍推論。",
          },
          {
            role: "user",
            content: JSON.stringify(
              {
                query: request.query,
                memberOutputs: payload,
              },
              null,
              2,
            ),
          },
        ],
        temperature: 0.1,
        max_tokens: 1800,
        response_format: {
          type: "json_schema",
          json_schema: {
            name: "model_council_synthesis_output",
            strict: true,
            schema: SYNTHESIS_SCHEMA,
          },
        },
      },
      apiKey,
    );

    const rawText = normalizeContent(response.choices?.[0]?.message?.content).trim();
    const parsed = tryParseJson<CouncilSynthesis>(rawText);

    if (!parsed) {
      return fallbackSynthesis(request.query, modelRuns);
    }

    const normalized: CouncilSynthesis = {
      finalAnswer: String(parsed.finalAnswer ?? "").trim(),
      consensus: Array.isArray(parsed.consensus)
        ? parsed.consensus
            .map((item) => ({
              point: String(item.point ?? "").trim(),
              supportingModels: Array.isArray(item.supportingModels)
                ? item.supportingModels.map((name) => String(name).trim()).filter(Boolean)
                : [],
            }))
            .filter((item) => item.point && item.supportingModels.length >= 2)
        : [],
      disagreements: Array.isArray(parsed.disagreements)
        ? parsed.disagreements
            .map((item) => ({
              topic: String(item.topic ?? "").trim(),
              positions: Array.isArray(item.positions)
                ? item.positions
                    .map((position) => ({
                      model: String(position.model ?? "").trim(),
                      stance: String(position.stance ?? "").trim(),
                    }))
                    .filter((position) => position.model && position.stance)
                : [],
            }))
            .filter((item) => item.topic && item.positions.length >= 2)
        : [],
      followUps: Array.isArray(parsed.followUps)
        ? parsed.followUps.map((item) => String(item).trim()).filter(Boolean)
        : [],
      confidence: clampConfidence(Number(parsed.confidence ?? 0.5)),
      citations: Array.isArray(parsed.citations)
        ? parsed.citations
            .map((citation) => ({
              title: String(citation.title ?? "").trim() || "未命名來源",
              url: String(citation.url ?? "").trim(),
              claim: String(citation.claim ?? "").trim(),
              supportedByModels: Array.isArray(citation.supportedByModels)
                ? citation.supportedByModels.map((item) => String(item).trim()).filter(Boolean)
                : [],
            }))
            .filter((citation) => citation.url.startsWith("http"))
        : [],
    };

    if (!normalized.finalAnswer) {
      return fallbackSynthesis(request.query, modelRuns);
    }

    if (normalized.citations.length === 0) {
      const fallback = fallbackSynthesis(request.query, modelRuns);
      normalized.citations = fallback.citations;
    }

    return normalized;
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
    throw new Error("Model Council 需要剛好 3 個模型。");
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

export async function POST(request: Request) {
  try {
    const payload = await request.json();
    const parsed = validateRequest(payload);
    const apiKey = getApiKey();

    const modelRuns = await Promise.all(
      parsed.selectedModels.map(async (model) => {
        try {
          return await runModel(model, parsed, apiKey);
        } catch (error) {
          const message = error instanceof Error ? error.message : "模型請求失敗";
          return {
            modelId: model.id,
            modelLabel: model.label,
            provider: model.provider,
            thinking: model.thinking,
            latencyMs: 0,
            usage: {
              promptTokens: 0,
              completionTokens: 0,
              totalTokens: 0,
              cost: 0,
            },
            analysis: normalizeModelAnalysis(message),
            rawText: "",
            error: message,
          } satisfies ModelRun;
        }
      }),
    );

    const synthesis = await synthesize(parsed, modelRuns, apiKey);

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

    const response: CouncilRun = {
      id: crypto.randomUUID(),
      query: parsed.query,
      createdAt: new Date().toISOString(),
      selectedModels: parsed.selectedModels,
      synthesisModel: parsed.synthesisModel,
      webSearch: parsed.webSearch,
      modelRuns,
      synthesis,
      totals,
    };

    return NextResponse.json(response, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "執行失敗";
    return NextResponse.json(
      {
        error: message,
      },
      { status: 400 },
    );
  }
}

export type Role = "user" | "assistant";

export type ChatMessage = {
  id: string;
  role: Role;
  content: string;
  createdAt: string;
  runId?: string;
};

export type ModelPreference = {
  id: string;
  label: string;
  provider: string;
  thinking: boolean;
  enabled: boolean;
  isCustom?: boolean;
};

export type ModelCitation = {
  title: string;
  url: string;
  claim: string;
};

export type ModelAnalysis = {
  thesis: string;
  answer: string;
  keyPoints: string[];
  risks: string[];
  confidence: number;
  citations: ModelCitation[];
};

export type ModelRun = {
  modelId: string;
  modelLabel: string;
  provider: string;
  thinking: boolean;
  process: {
    steps: string[];
    searchKeywords: string[];
    reviewedSources: string[];
    currentStep: string;
  };
  latencyMs: number;
  usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    cost: number;
  };
  analysis: ModelAnalysis;
  rawText: string;
  error?: string;
};

export type CouncilConsensus = {
  point: string;
  supportingModels: string[];
};

export type CouncilDisagreement = {
  topic: string;
  positions: Array<{
    model: string;
    stance: string;
  }>;
};

export type CouncilSynthesis = {
  finalAnswer: string;
  consensus: CouncilConsensus[];
  disagreements: CouncilDisagreement[];
  followUps: string[];
  confidence: number;
  citations: Array<{
    title: string;
    url: string;
    claim: string;
    supportedByModels: string[];
  }>;
};

export type CouncilRun = {
  id: string;
  query: string;
  createdAt: string;
  selectedModels: ModelPreference[];
  synthesisModel: string;
  webSearch: boolean;
  modelRuns: ModelRun[];
  synthesis: CouncilSynthesis;
  totals: {
    totalTokens: number;
    totalCost: number;
    totalLatencyMs: number;
  };
};

export type ModelExecutionStatus = "queued" | "searching" | "writing" | "completed" | "failed";
export type SynthesisExecutionStatus = "pending" | "running" | "completed" | "failed";
export type CouncilJobStatus = "queued" | "running" | "synthesizing" | "completed" | "failed";

export type ModelExecutionState = {
  modelId: string;
  modelLabel: string;
  provider: string;
  thinking: boolean;
  status: ModelExecutionStatus;
  stepCount: number;
  lastStep: string;
  steps: string[];
  latencyMs: number;
  report?: string;
  error?: string;
};

export type CouncilJob = {
  id: string;
  status: CouncilJobStatus;
  synthesisStatus: SynthesisExecutionStatus;
  query: string;
  createdAt: string;
  updatedAt: string;
  modelStates: ModelExecutionState[];
  result?: CouncilRun;
  error?: string;
};

export type CouncilRequest = {
  query: string;
  selectedModels: ModelPreference[];
  synthesisModel: string;
  webSearch: boolean;
  history: Array<Pick<ChatMessage, "role" | "content">>;
};

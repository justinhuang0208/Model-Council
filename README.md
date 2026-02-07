# Model Council Clone (OpenRouter)

這是一個高擬真複製 Perplexity Model Council 介面與核心流程的 Next.js 專案，支援：

- 3 模型並行回答（OpenRouter）
- 模型席次切換（固定 3 席）
- 自訂模型列表（新增/刪除，持久化儲存）
- 每模型 `Thinking` 開關
- Web Search 插件開關
- Synthesizer 模型整合最終答案
- 顯示共識 / 分歧 / 引用來源 / 每模型明細
- 多對話歷史（瀏覽器 localStorage）

## 技術棧

- Next.js 16 (App Router)
- React 19
- Tailwind CSS 4
- OpenRouter Chat Completions API

## 快速開始

1. 安裝依賴

```bash
npm install
```

2. 設定環境變數

```bash
cp .env.example .env.local
```

填入 `OPENROUTER_API_KEY`。

3. 啟動開發伺服器

```bash
npm run dev
```

開啟 [http://localhost:3000](http://localhost:3000)。

## 指令

```bash
npm run dev
npm run lint
npm run build
npm run start
```

## API

### `POST /api/council`

Request body:

```json
{
  "query": "string",
  "selectedModels": [
    {
      "id": "openai/gpt-5.2",
      "label": "GPT-5.2",
      "provider": "OpenAI",
      "thinking": true,
      "enabled": true
    }
  ],
  "synthesisModel": "openai/gpt-5.2",
  "webSearch": true,
  "history": [
    { "role": "user", "content": "..." },
    { "role": "assistant", "content": "..." }
  ]
}
```

注意：`selectedModels` 必須剛好 3 個。

## 專案結構

- `src/components/council-app.tsx`: 主要 UI 與對話狀態管理
- `src/app/api/council/route.ts`: 3 模型並行 + Synthesizer 協調邏輯
- `src/lib/model-catalog.ts`: 可選模型清單與預設席次
- `src/types/council.ts`: 型別定義

## 對齊的官方行為（參考）

- [Introducing Model Council](https://www.perplexity.ai/hub/blog/introducing-model-council)
- [What is Model Council?](https://www.perplexity.ai/help-center/en/articles/13641704-what-is-model-council)

本專案是工程實作複製，非官方產品。

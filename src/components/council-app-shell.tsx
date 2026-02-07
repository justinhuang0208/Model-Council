"use client";

import dynamic from "next/dynamic";

const CouncilApp = dynamic(
  () => import("@/components/council-app").then((module) => module.CouncilApp),
  {
    ssr: false,
    loading: () => (
      <main className="flex min-h-screen items-center justify-center bg-slate-50 px-6">
        <p className="text-sm text-slate-500">載入 Model Council 介面中...</p>
      </main>
    ),
  },
);

export default function CouncilAppShell() {
  return <CouncilApp />;
}

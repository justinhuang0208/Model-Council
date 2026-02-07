import type { Metadata } from "next";
import { Noto_Sans_TC, Space_Grotesk } from "next/font/google";

import "./globals.css";

const notoSans = Noto_Sans_TC({
  variable: "--font-noto-sans-tc",
  subsets: ["latin"],
});

const spaceGrotesk = Space_Grotesk({
  variable: "--font-space-grotesk",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Model Council Clone",
  description: "Multi-model council experience with OpenRouter",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-Hant">
      <body className={`${notoSans.variable} ${spaceGrotesk.variable} antialiased`}>{children}</body>
    </html>
  );
}

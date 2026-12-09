import type { Metadata, Viewport } from "next";
import { Be_Vietnam_Pro } from "next/font/google";
import Script from "next/script";

import { Providers } from "@/components/providers";
import "./globals.css";

const font = Be_Vietnam_Pro({
  variable: "--font-be-vietnam",
  subsets: ["latin", "vietnamese"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(process.env.CONEXUS_PUBLIC_WEB_URL ?? "http://localhost:3000"),
  title: { default: "CoNexus: Khám phá cuộc thi và tìm đồng đội", template: "%s · CoNexus" },
  description: "Nền tảng khám phá cuộc thi và hình thành đội nhóm sinh viên liên trường.",
  applicationName: "CoNexus",
  openGraph: { siteName: "CoNexus", locale: "vi_VN", type: "website" },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#1c1e22" },
  ],
};

// Applies a saved theme before first paint so there is no flash; falls back to the OS preference.
const themeScript = `try{var t=localStorage.getItem("conexus-theme");if(t==="dark"||t==="light")document.documentElement.dataset.theme=t}catch(e){}`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="vi" className={font.variable} suppressHydrationWarning>
      <body className="flex min-h-dvh flex-col antialiased">
        <Script id="theme" strategy="beforeInteractive">{themeScript}</Script>
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-3 focus:z-50 focus:rounded-md focus:bg-surface focus:px-3 focus:py-2">
          Bỏ qua điều hướng
        </a>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}

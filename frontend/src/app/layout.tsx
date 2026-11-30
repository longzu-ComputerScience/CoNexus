import type { Metadata, Viewport } from "next";
import { Be_Vietnam_Pro } from "next/font/google";
import Link from "next/link";
import Script from "next/script";

import { Header } from "@/components/header";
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
  title: { default: "CoNexus — Khám phá cuộc thi và tìm đồng đội", template: "%s · CoNexus" },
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
        <Providers>
          <Header />
          <main id="main" className="flex-1">
            {children}
          </main>
          <footer className="border-t border-line">
            <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-6 text-[13px] text-ink-3 sm:px-6">
              <span>© {new Date().getFullYear()} CoNexus</span>
              <Link href="/about/data" className="hover:text-ink">Nguồn dữ liệu</Link>
              <Link href="/about/privacy" className="hover:text-ink">Quyền riêng tư</Link>
              <Link href="/submit" className="hover:text-ink">Gửi thông tin cuộc thi</Link>
            </div>
          </footer>
        </Providers>
      </body>
    </html>
  );
}

import Link from "next/link";

import { AssistantLauncher } from "@/components/assistant/launcher";
import { AssistantProvider } from "@/components/assistant/session";
import { Header } from "@/components/header";

export default function SiteLayout({ children }: LayoutProps<"/">) {
  return (
    <AssistantProvider>
      <Header />
      <main id="main" className="flex-1">
        {children}
      </main>
      <footer className="border-t border-line">
        {/* Below lg the links can reach the bottom right: the extra bottom room keeps the last row clear of the
            assistant launcher (48 px tall, 16 px up) at the end of every page. */}
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-4 pb-24 pt-6 text-[13px] text-ink-3 sm:px-6 lg:pb-6">
          <span>© {new Date().getFullYear()} CoNexus</span>
          <Link href="/about/data" className="hover:text-ink">Nguồn dữ liệu</Link>
          <Link href="/privacy" className="hover:text-ink">Chính sách bảo mật</Link>
          <Link href="/terms" className="hover:text-ink">Điều khoản sử dụng</Link>
          <Link href="/submit" className="hover:text-ink">Gửi thông tin cuộc thi</Link>
        </div>
      </footer>
      <AssistantLauncher />
    </AssistantProvider>
  );
}

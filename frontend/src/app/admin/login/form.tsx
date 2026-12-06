"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useSWRConfig } from "swr";

import { Logo } from "@/components/brand";
import { Button, Field, Input, Note } from "@/components/ui";
import { apiSend } from "@/lib/api";
import type { Me } from "@/lib/types";

const STAFF = new Set<Me["role"]>(["moderator", "admin"]);

export function AdminLoginForm({ next, signedInAs }: { next: string; signedInAs: string | null }) {
  const router = useRouter();
  const { mutate } = useSWRConfig();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await apiSend<{ user: Me }>("POST", "/api/auth/login", { email, password });
      await mutate("/api/auth/me");
      if (!STAFF.has(r.user.role)) {
        // Signed in, but not staff: say so here rather than bouncing to a 403 page.
        setError("Tài khoản này không có quyền quản trị. Quyền kiểm duyệt do quản trị viên cấp.");
        setBusy(false);
        return;
      }
      router.replace(next);
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="w-full max-w-sm">
      <Logo className="mx-auto h-7 w-auto" />
      <h1 className="mt-6 text-center text-[20px] font-semibold tracking-tight">Quản trị CoNexus</h1>
      <p className="mt-1 text-center text-[14px] text-ink-2">Dành cho người kiểm duyệt và quản trị viên.</p>
      <form onSubmit={submit} className="mt-6 space-y-4 rounded-lg border border-line bg-surface p-5" noValidate>
        {signedInAs && !error && (
          <Note tone="warn">Bạn đang đăng nhập bằng {signedInAs}, tài khoản không có quyền quản trị. Đăng nhập bằng tài khoản khác để tiếp tục.</Note>
        )}
        {error && <Note tone="bad">{error}</Note>}
        <Field label="Email" htmlFor="email">
          <Input id="email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Mật khẩu" htmlFor="password">
          <Input id="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Button type="submit" className="w-full" loading={busy}>Đăng nhập</Button>
      </form>
      <p className="mt-4 text-center text-[13px] text-ink-3">
        <Link href="/forgot-password" className="hover:text-ink">Quên mật khẩu?</Link>
        <span aria-hidden> · </span>
        <Link href="/" className="hover:text-ink">Về trang CoNexus</Link>
      </p>
    </div>
  );
}

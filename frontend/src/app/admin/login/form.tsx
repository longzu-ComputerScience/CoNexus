"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useSWRConfig } from "swr";

import { isAdminKey } from "@/components/admin/shell";
import { Logo } from "@/components/brand";
import { Button, Field, Input, Note } from "@/components/ui";
import { apiSend } from "@/lib/api";
import type { Me } from "@/lib/types";

/** Signs in to the admin portal only. The site session in this browser, if any, is a different one and stays as it is. */
export function AdminLoginForm({ next }: { next: string }) {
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
      // The API checks the role before starting a portal session; a non-staff account gets an error and no session.
      await apiSend<{ user: Me }>("POST", "/api/admin/auth/login", { email, password });
      await mutate(isAdminKey, undefined, { revalidate: false });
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

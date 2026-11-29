"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";

import { AuthShell } from "@/components/auth-shell";
import { Button, ButtonLink, Field, Input, Note } from "@/components/ui";
import { apiSend } from "@/lib/api";

function ResetForm() {
  const params = useSearchParams();
  const [password, setPassword] = useState("");
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiSend("POST", "/api/auth/reset-password", { token: params.get("token") ?? "", password });
      setDone(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <AuthShell title="Đặt mật khẩu mới">
      {done ? (
        <Note tone="good" title="Đã đổi mật khẩu" action={<ButtonLink href="/login" size="sm">Đăng nhập</ButtonLink>}>
          Các phiên đăng nhập cũ đã được đăng xuất.
        </Note>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          {error && <Note tone="bad">{error}</Note>}
          <Field label="Mật khẩu mới" htmlFor="password" hint="Ít nhất 8 ký tự.">
            <Input id="password" type="password" autoComplete="new-password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          <Button type="submit" className="w-full" loading={busy}>Lưu mật khẩu</Button>
        </form>
      )}
    </AuthShell>
  );
}

export default function ResetPasswordPage() {
  return <Suspense><ResetForm /></Suspense>;
}

"use client";

import Link from "next/link";
import { useState } from "react";

import { AuthShell } from "@/components/auth-shell";
import { Button, Field, Input, Note } from "@/components/ui";
import { apiSend } from "@/lib/api";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await apiSend<{ dev_link?: string }>("POST", "/api/auth/forgot-password", { email });
      if (r.dev_link) console.info("Liên kết đặt lại mật khẩu (môi trường phát triển):", r.dev_link);
      setSent(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <AuthShell title="Quên mật khẩu" subtitle="Nhập email đã đăng ký, chúng tôi sẽ gửi liên kết đặt lại mật khẩu." footer={<Link href="/login" className="link">Quay lại đăng nhập</Link>}>
      {sent ? (
        <Note tone="good" title="Kiểm tra hộp thư của bạn">Nếu email tồn tại trong hệ thống, bạn sẽ nhận được liên kết trong vài phút. Liên kết có hiệu lực 1 giờ.</Note>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          {error && <Note tone="bad">{error}</Note>}
          <Field label="Email" htmlFor="email">
            <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Button type="submit" className="w-full" loading={busy}>Gửi liên kết</Button>
        </form>
      )}
    </AuthShell>
  );
}

"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { useSWRConfig } from "swr";

import { AuthShell } from "@/components/auth-shell";
import { GoogleButton, googleStartHref, OrDivider, useGoogleAvailable } from "@/components/google-sign-in";
import { Button, Field, Input, Note } from "@/components/ui";
import { ApiError, apiSend } from "@/lib/api";

function RegisterForm() {
  const router = useRouter();
  const params = useSearchParams();
  const { mutate } = useSWRConfig();
  const [form, setForm] = useState({ display_name: "", email: "", password: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const google = useGoogleAvailable();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!form.display_name.trim()) errs.display_name = "Nhập tên hiển thị.";
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.email)) errs.email = "Email không hợp lệ.";
    if (form.password.length < 8) errs.password = "Mật khẩu cần ít nhất 8 ký tự.";
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    setError(null);
    try {
      const r = await apiSend<{ dev_link?: string }>("POST", "/api/auth/register", form);
      if (r.dev_link) console.info("Liên kết xác nhận email (môi trường phát triển):", r.dev_link);
      await mutate("/api/auth/me");
      const next = params.get("next");
      router.replace(`/onboarding${next ? `?next=${encodeURIComponent(next)}` : ""}`);
    } catch (err) {
      const e = err as ApiError;
      if (e.code === "email_taken") setErrors({ email: e.message });
      else if (e.code === "weak_password") setErrors({ password: e.message });
      else setError(e.message);
      setBusy(false);
    }
  }

  return (
    <AuthShell
      title="Tạo tài khoản"
      subtitle="Dành cho sinh viên mọi ngành tại TP.HCM. Không cần kết nối GitHub."
      footer={<>Đã có tài khoản? <Link href="/login" className="link">Đăng nhập</Link></>}
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        {error && <Note tone="bad">{error}</Note>}
        {google && (
          <>
            <GoogleButton href={googleStartHref("login", params.get("next"))} />
            <OrDivider />
          </>
        )}
        <Field label="Tên hiển thị" htmlFor="display_name" error={errors.display_name} hint="Tên bạn muốn đồng đội thấy.">
          <Input id="display_name" autoComplete="name" maxLength={80} aria-invalid={Boolean(errors.display_name)} value={form.display_name} onChange={(e) => setForm({ ...form, display_name: e.target.value })} />
        </Field>
        <Field label="Email" htmlFor="email" error={errors.email}>
          <Input id="email" type="email" autoComplete="email" aria-invalid={Boolean(errors.email)} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </Field>
        <Field label="Mật khẩu" htmlFor="password" error={errors.password} hint="Ít nhất 8 ký tự.">
          <Input id="password" type="password" autoComplete="new-password" aria-invalid={Boolean(errors.password)} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
        </Field>
        <Button type="submit" className="w-full" size="lg" loading={busy}>Tạo tài khoản</Button>
        <p className="text-[12px] leading-relaxed text-ink-3">
          Khi tạo tài khoản, bạn đồng ý với <Link href="/terms" className="link">Điều khoản sử dụng</Link> và để CoNexus xử lý
          thông tin hồ sơ nhằm gợi ý cuộc thi và đồng đội theo <Link href="/privacy" className="link">Chính sách bảo mật</Link>. Bạn có
          thể ẩn hồ sơ, tải xuống hoặc xóa toàn bộ dữ liệu bất kỳ lúc nào.
        </p>
      </form>
    </AuthShell>
  );
}

export default function RegisterPage() {
  return <Suspense><RegisterForm /></Suspense>;
}

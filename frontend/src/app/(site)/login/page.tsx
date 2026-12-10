"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { useSWRConfig } from "swr";

import { AuthShell, safeNext } from "@/components/auth-shell";
import { GoogleButton, GoogleResult, googleStartHref, OrDivider, useGoogleAvailable } from "@/components/google-sign-in";
import { Button, Field, Input, Note } from "@/components/ui";
import { apiSend } from "@/lib/api";

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const { mutate } = useSWRConfig();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const google = useGoogleAvailable();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await apiSend<{ user: { onboarded: boolean } }>("POST", "/api/auth/login", { email, password });
      await mutate("/api/auth/me");
      const next = safeNext(params.get("next"), r.user.onboarded ? "/" : "/onboarding");
      router.replace(next);
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <AuthShell
      title="Đăng nhập"
      subtitle="Tiếp tục tìm cuộc thi và đồng đội."
      footer={<>Chưa có tài khoản? <Link href={`/register${params.get("next") ? `?next=${encodeURIComponent(params.get("next")!)}` : ""}`} className="link">Tạo tài khoản</Link></>}
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        <GoogleResult code={params.get("google")} />
        {error && <Note tone="bad">{error}</Note>}
        {google && (
          <>
            <GoogleButton href={googleStartHref("login", params.get("next"))} />
            <OrDivider />
          </>
        )}
        <Field label="Email" htmlFor="email">
          <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Mật khẩu" htmlFor="password">
          <Input id="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Button type="submit" className="w-full" size="lg" loading={busy}>Đăng nhập</Button>
        <p className="text-center text-[13px]"><Link href="/forgot-password" className="text-ink-3 hover:text-ink">Quên mật khẩu?</Link></p>
        <p className="text-center text-[12px] text-ink-3">
          <Link href="/terms" className="hover:text-ink">Điều khoản sử dụng</Link> · <Link href="/privacy" className="hover:text-ink">Chính sách bảo mật</Link>
        </p>
      </form>
    </AuthShell>
  );
}

export default function LoginPage() {
  return <Suspense><LoginForm /></Suspense>;
}

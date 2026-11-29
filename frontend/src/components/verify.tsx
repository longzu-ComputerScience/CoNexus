"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { useSWRConfig } from "swr";

import { AuthShell } from "@/components/auth-shell";
import { ButtonLink, Note, Spinner } from "@/components/ui";
import { apiSend } from "@/lib/api";

function Verify({ endpoint, success }: { endpoint: string; success: string }) {
  const params = useSearchParams();
  const { mutate } = useSWRConfig();
  const [state, setState] = useState<"working" | "ok" | "error">("working");
  const [message, setMessage] = useState("");
  const ran = useRef(false);
  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    const token = params.get("token");
    if (!token) {
      setState("error");
      setMessage("Liên kết thiếu mã xác nhận.");
      return;
    }
    apiSend<{ institution?: string }>("POST", endpoint, { token })
      .then((r) => {
        setState("ok");
        setMessage(r.institution ? `${success} (${r.institution})` : success);
        mutate("/api/auth/me");
      })
      .catch((e) => {
        setState("error");
        setMessage((e as Error).message);
      });
  }, [params, endpoint, success, mutate]);
  return (
    <AuthShell title="Xác nhận">
      {state === "working" && <Spinner label="Đang xác nhận…" />}
      {state === "ok" && <Note tone="good" title={message} action={<ButtonLink href="/" size="sm">Tiếp tục</ButtonLink>} />}
      {state === "error" && <Note tone="bad" title="Không xác nhận được">{message}</Note>}
    </AuthShell>
  );
}

export function VerifyPage({ endpoint, success }: { endpoint: string; success: string }) {
  return <Suspense><Verify endpoint={endpoint} success={success} /></Suspense>;
}


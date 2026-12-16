"use client";

import { Copy, GitFork, RefreshCw, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import useSWR from "swr";

import { useToast } from "@/components/toast";
import { Badge, Button, Checkbox, Input, Note, Spinner } from "@/components/ui";
import { apiSend } from "@/lib/api";
import { timeAgo } from "@/lib/format";
import { SkillInfo } from "./info";

type Status = { connected: boolean; login?: string; verified?: boolean; verification_code?: string | null; oauth_available: boolean; last_synced_at?: string | null };
type Repo = { id: string; full_name: string; description: string | null; url: string; is_fork: boolean; is_archived: boolean; is_template: boolean; selected: boolean; analysis_status: string; analysis_error: string | null; analyzed_at: string | null; summary: { evidence_items?: number; attribution?: { commit_share?: number }; manifests?: string[] } };

// Result of the GitHub sign-in round trip (the API redirects back with ?github=<result>).
const OAUTH_RESULT: Record<string, { tone: "good" | "warn" | "bad"; text: string }> = {
  connected: { tone: "good", text: "Đã kết nối và xác minh tài khoản GitHub. Bấm “Tải danh sách repo” để chọn repository." },
  denied: { tone: "warn", text: "Bạn đã hủy đăng nhập GitHub. Chưa có gì thay đổi." },
  invalid_state: { tone: "bad", text: "Phiên đăng nhập GitHub đã hết hạn hoặc không hợp lệ. Hãy thử lại." },
  failed: { tone: "bad", text: "GitHub không xác nhận được phiên đăng nhập. Hãy thử lại sau ít phút." },
  taken: { tone: "bad", text: "Tài khoản GitHub này đã được kết nối với một người dùng CoNexus khác." },
};

function useOAuthResult() {
  // The panel only renders after its data loads on the client, so reading the URL here cannot cause a mismatch.
  const [result, setResult] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    const value = new URL(window.location.href).searchParams.get("github");
    return value && value in OAUTH_RESULT ? value : null;
  });
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has("github")) return;
    url.searchParams.delete("github");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  }, []);
  return [result, () => setResult(null)] as const;
}

function RepositoryPrivacy() {
  return (
    <div className="flex items-center gap-1 text-[13px] text-ink-2">
      <p>CoNexus chỉ phân tích kho mã công khai bạn chọn.</p>
      <SkillInfo label="Cách phân tích GitHub">
        CoNexus đọc thư viện, cấu hình, câu lệnh import và tỷ lệ commit của bạn. Hệ thống không chạy mã, đọc tệp bí mật hay gửi mã nguồn cho bên thứ ba.
      </SkillInfo>
    </div>
  );
}

export function GitHubPanel({ onChanged }: { onChanged: () => void }) {
  const toast = useToast();
  const [oauth, dismissOAuth] = useOAuthResult();
  const { data: st, mutate } = useSWR<Status>("/api/me/github");
  // The panel sits low on the page; bring the outcome of the GitHub round trip into view once it renders.
  const noticeRef = useRef<HTMLDivElement>(null);
  const hasNotice = Boolean(oauth && st);
  useEffect(() => {
    if (hasNotice) noticeRef.current?.scrollIntoView({ block: "center" });
  }, [hasNotice]);
  const notice = oauth && (
    <div ref={noticeRef}>
      <Note
        tone={OAUTH_RESULT[oauth].tone}
        action={<Button size="sm" variant="ghost" onClick={dismissOAuth} aria-label="Đóng thông báo"><X className="size-4" /></Button>}
      >
        {OAUTH_RESULT[oauth].text}
      </Note>
    </div>
  );
  const { data: repos, mutate: reloadRepos } = useSWR<{ repos: Repo[] }>(st?.verified ? "/api/me/github/repos" : null, {
    refreshInterval: (d) => (d?.repos.some((r) => r.analysis_status === "queued" || r.analysis_status === "running") ? 3000 : 0),
  });
  const [login, setLogin] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  async function run(key: string, fn: () => Promise<unknown>, ok?: string) {
    setBusy(key);
    try {
      await fn();
      if (ok) toast("good", ok);
    } catch (e) {
      toast("bad", (e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  if (!st) return <Spinner />;
  if (!st.connected) {
    return (
      <div className="space-y-3">
        {notice}
        <RepositoryPrivacy />
        <div className="flex flex-col gap-2 sm:flex-row">
          <label htmlFor="gh-login" className="sr-only">Tên tài khoản GitHub</label>
          <Input id="gh-login" placeholder="Tên tài khoản GitHub" value={login} onChange={(e) => setLogin(e.target.value.trim())} />
          <Button variant="secondary" loading={busy === "connect"} disabled={!login} onClick={() => run("connect", () => apiSend("POST", "/api/me/github/connect", { login }).then(() => mutate()))}>
            Kết nối
          </Button>
          {st.oauth_available && <a href="/api/me/github/oauth/start" className="inline-flex h-10 items-center rounded-md border border-line-strong px-4 text-sm">Đăng nhập GitHub</a>}
        </div>
      </div>
    );
  }
  if (!st.verified) {
    return (
      <div className="space-y-3">
        {notice}
        <Note tone="unknown" title={`Xác minh bạn sở hữu tài khoản ${st.login}`}>
          Thêm mã dưới đây vào phần <strong>Bio</strong> trong hồ sơ GitHub (Settings → Public profile), lưu lại rồi bấm “Kiểm tra”.
          Sau khi xác minh, bạn có thể xóa mã khỏi Bio.
        </Note>
        <div className="flex items-center gap-2">
          <code className="rounded-md border border-line bg-surface-2 px-3 py-2 font-mono text-sm">{st.verification_code}</code>
          <Button variant="ghost" size="sm" onClick={() => navigator.clipboard.writeText(st.verification_code ?? "")} aria-label="Sao chép mã"><Copy className="size-4" /></Button>
        </div>
        <div className="flex gap-2">
          <Button loading={busy === "verify"} onClick={() => run("verify", () => apiSend("POST", "/api/me/github/verify").then(() => mutate()), "Đã xác minh tài khoản GitHub.")}>Kiểm tra</Button>
          <Button variant="ghost" onClick={() => run("disc", () => apiSend("DELETE", "/api/me/github").then(() => mutate()))}>Hủy kết nối</Button>
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      {notice}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm">
          Đã kết nối <a className="link" href={`https://github.com/${st.login}`} target="_blank" rel="noopener noreferrer">{st.login}</a>
          {st.last_synced_at && <span className="text-ink-3"> · đồng bộ {timeAgo(st.last_synced_at)}</span>}
        </p>
        <div className="flex gap-2">
          <Button size="sm" variant="secondary" loading={busy === "sync"} onClick={() => run("sync", () => apiSend("POST", "/api/me/github/sync").then(() => reloadRepos()))}>
            <RefreshCw className="size-3.5" /> Tải danh sách repo
          </Button>
          <Button size="sm" variant="ghost" loading={busy === "disc"} onClick={() => {
            if (confirm("Ngắt kết nối sẽ xóa mọi bằng chứng lấy từ GitHub. Tiếp tục?")) run("disc", () => apiSend("DELETE", "/api/me/github").then(() => { mutate(); onChanged(); }), "Đã ngắt kết nối GitHub.");
          }}>Ngắt kết nối</Button>
        </div>
      </div>
      <RepositoryPrivacy />
      {repos && repos.repos.length === 0 && <p className="text-sm text-ink-3">Bấm “Tải danh sách repo” để chọn repository muốn phân tích.</p>}
      {repos && repos.repos.length > 0 && (
        <ul className="max-h-[420px] divide-y divide-line overflow-auto rounded-md border border-line">
          {repos.repos.map((r) => (
            <li key={r.id} className="flex items-start gap-3 px-3 py-2.5">
              <div className="pt-1">
                <Checkbox
                  label={<span className="sr-only">Phân tích {r.full_name}</span>}
                  checked={r.selected}
                  onChange={(e) => run(r.id, () => apiSend("POST", `/api/me/github/repos/${r.id}/select`, { selected: e.target.checked }).then(() => { reloadRepos(); onChanged(); }))}
                />
              </div>
              <div className="min-w-0 flex-1 text-sm">
                <p className="flex flex-wrap items-center gap-1.5">
                  <a href={r.url} className="min-w-0 break-words font-medium hover:underline" target="_blank" rel="noopener noreferrer">{r.full_name.split("/")[1]}</a>
                  {r.is_fork && <Badge><GitFork className="size-3" /> fork</Badge>}
                  {r.is_archived && <Badge>lưu trữ</Badge>}
                  {r.is_template && <Badge>template</Badge>}
                </p>
                {r.description && <p className="line-clamp-1 text-[13px] text-ink-3">{r.description}</p>}
                {r.selected && (
                  <p className="mt-0.5 text-[12px] text-ink-3">
                    {r.analysis_status === "done" && <>Đã phân tích {r.analyzed_at ? timeAgo(r.analyzed_at) : ""} · {r.summary.evidence_items ?? 0} bằng chứng{typeof r.summary.attribution?.commit_share === "number" ? ` · bạn viết ${Math.round(r.summary.attribution.commit_share * 100)}% commit` : ""}</>}
                    {(r.analysis_status === "queued" || r.analysis_status === "running") && "Đang phân tích…"}
                    {r.analysis_status === "failed" && <span className="text-bad">{r.analysis_error}</span>}
                  </p>
                )}
              </div>
              {r.selected && r.analysis_status === "done" && (
                <Button size="sm" variant="ghost" onClick={() => run(`a${r.id}`, () => apiSend("POST", `/api/me/github/repos/${r.id}/analyze`).then(() => reloadRepos()))} aria-label={`Phân tích lại ${r.full_name}`}>
                  <RefreshCw className="size-3.5" />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

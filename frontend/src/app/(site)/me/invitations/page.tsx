"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import useSWR from "swr";

import { LoadFailed } from "@/components/load-failed";
import { Tabs, TabPanel } from "@/components/overlay";
import { RequireLogin } from "@/components/require-login";
import { ApplicationActions } from "@/components/team/application-actions";
import { useToast } from "@/components/toast";
import { Badge, Button, EmptyState, Skeleton } from "@/components/ui";
import { apiSend } from "@/lib/api";
import { timeAgo } from "@/lib/format";
import type { ApplicationView } from "@/lib/types";

type Apps = { invitations: ApplicationView[]; requests: ApplicationView[]; to_review: ApplicationView[] };
type Conn = { id: string; status: string; incoming: boolean; message: string | null; created_at: string; user: { user_id: string; handle: string; display_name: string; contact: string | null } };

const STATUS: Record<string, { label: string; tone: "neutral" | "good" | "bad" | "brand" }> = {
  pending: { label: "Đang chờ", tone: "brand" }, accepted: { label: "Đã đồng ý", tone: "good" }, declined: { label: "Đã từ chối", tone: "neutral" },
  withdrawn: { label: "Đã thu hồi", tone: "neutral" }, cancelled: { label: "Đã hủy", tone: "neutral" }, expired: { label: "Hết hạn", tone: "neutral" },
};

// Tabs that a link may open directly (`/me/invitations?tab=review`); the choice stays in the URL, so a reload keeps it.
const TABS = ["invites", "requests", "review", "connections"];

function Inbox() {
  const toast = useToast();
  const params = useSearchParams();
  const { data, error, mutate } = useSWR<Apps>("/api/me/applications");
  const { data: conns, error: connsError, mutate: reloadConns } = useSWR<{ connections: Conn[] }>("/api/me/connections");
  const [tab, setTab] = useState(() => {
    const asked = params.get("tab");
    return asked && TABS.includes(asked) ? asked : "invites";
  });
  function choose(next: string) {
    setTab(next);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", next);
    window.history.replaceState(null, "", url);
  }
  const [busy, setBusy] = useState<string | null>(null);
  async function act(path: string, ok: string) {
    if (busy) return; // one answer at a time: a double press must not send two
    setBusy(path);
    try {
      await apiSend("POST", path);
      toast("good", ok);
      await Promise.all([mutate(), reloadConns()]);
    } catch (e) {
      toast("bad", (e as Error).message);
    } finally {
      setBusy(null);
    }
  }
  if (error && !data) return <div className="mx-auto max-w-3xl px-4 py-10"><LoadFailed error={error} retry={() => mutate()} /></div>;
  if (!data) return <div className="mx-auto max-w-3xl px-4 py-10"><Skeleton className="h-60" /></div>;
  const reload = () => Promise.all([mutate(), reloadConns()]);
  const pendingInvites = data.invitations.filter((a) => a.status === "pending").length;
  const incomingConns = (conns?.connections ?? []).filter((c) => c.incoming && c.status === "pending").length;
  return (
    <div className="mx-auto max-w-3xl px-4 pb-16 pt-8 sm:px-6">
      <h1 className="text-[26px] font-semibold tracking-tight">Lời mời và kết nối</h1>
      <Tabs className="mt-5" value={tab} onValueChange={choose} items={[
        { value: "invites", label: "Lời mời vào đội", count: pendingInvites || undefined },
        { value: "requests", label: "Yêu cầu của tôi" },
        { value: "review", label: "Cần tôi duyệt", count: data.to_review.length || undefined },
        { value: "connections", label: "Kết nối", count: incomingConns || undefined },
      ]}>
        <TabPanel value="invites">
          <AppList items={data.invitations} empty="Chưa có lời mời nào." render={(a) => <ApplicationActions app={a} kind="invite" onDone={reload} />} />
        </TabPanel>
        <TabPanel value="requests">
          <AppList items={data.requests} empty="Bạn chưa gửi yêu cầu tham gia đội nào." render={(a) => <ApplicationActions app={a} kind="request" onDone={reload} />} />
        </TabPanel>
        <TabPanel value="review">
          <AppList items={data.to_review} empty="Không có yêu cầu nào cần duyệt." showUser render={(a) => <ApplicationActions app={a} kind="review" onDone={reload} />} />
        </TabPanel>
        <TabPanel value="connections">
          {connsError && !conns ? <LoadFailed error={connsError} retry={() => reloadConns()} /> : !conns ? <Skeleton className="h-32" /> : conns.connections.length === 0 ? <EmptyState title="Chưa có kết nối nào">Kết nối với người trong danh sách tìm đội để trao đổi trước khi lập đội.</EmptyState> : (
            <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
              {conns.connections.map((c) => (
                <li key={c.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
                  <div className="min-w-0 flex-1 text-sm">
                    <Link href={`/u/${c.user.handle}`} className="font-medium hover:underline">{c.user.display_name}</Link>
                    <span className="ml-2"><Badge tone={STATUS[c.status]?.tone ?? "neutral"}>{c.incoming && c.status === "pending" ? "Muốn kết nối với bạn" : STATUS[c.status]?.label ?? c.status}</Badge></span>
                    {c.message && <p className="text-[13px] text-ink-2">“{c.message}”</p>}
                    {c.user.contact && <p className="text-[13px]"><span className="text-ink-3">Liên hệ: </span>{c.user.contact}</p>}
                  </div>
                  {c.incoming && c.status === "pending" && (
                    <div className="flex gap-2">
                      <Button size="sm" disabled={busy !== null} onClick={() => act(`/api/connections/${c.id}/accept`, "Đã kết nối. Hai bạn có thể xem thông tin liên hệ của nhau.")}>Đồng ý</Button>
                      <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => act(`/api/connections/${c.id}/decline`, "Đã từ chối.")}>Từ chối</Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </TabPanel>
      </Tabs>
    </div>
  );
}

function AppList({ items, empty, render, showUser }: { items: ApplicationView[]; empty: string; render: (a: ApplicationView) => React.ReactNode; showUser?: boolean }) {
  if (items.length === 0) return <EmptyState title={empty} />;
  return (
    <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
      {items.map((a) => (
        <li key={a.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1 text-sm">
            <p>
              {showUser && <><Link href={`/u/${a.user.handle}`} className="font-medium hover:underline">{a.user.display_name}</Link> → </>}
              <Link href={`/teams/${a.team.id}`} className="font-medium hover:underline">{a.team.name}</Link>
              <span className="ml-2"><Badge tone={STATUS[a.status]?.tone ?? "neutral"}>{STATUS[a.status]?.label ?? a.status}</Badge></span>
            </p>
            <p className="text-[13px] text-ink-3">{a.team.competition.title}{a.role ? ` · vai trò ${a.role}` : ""} · {timeAgo(a.created_at)}</p>
            {a.message && <p className="text-[13px] text-ink-2">“{a.message}”</p>}
          </div>
          {render(a)}
        </li>
      ))}
    </ul>
  );
}

export default function Page() {
  return <RequireLogin>{() => <Suspense><Inbox /></Suspense>}</RequireLogin>;
}

"use client";

import Link from "next/link";
import { useState } from "react";
import useSWR from "swr";

import { Tabs, TabPanel } from "@/components/overlay";
import { RequireLogin } from "@/components/require-login";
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

function Inbox() {
  const toast = useToast();
  const { data, mutate } = useSWR<Apps>("/api/me/applications");
  const { data: conns, mutate: reloadConns } = useSWR<{ connections: Conn[] }>("/api/me/connections");
  const [tab, setTab] = useState("invites");
  async function act(path: string, ok: string) {
    try {
      await apiSend("POST", path);
      toast("good", ok);
      mutate();
      reloadConns();
    } catch (e) {
      toast("bad", (e as Error).message);
    }
  }
  if (!data) return <div className="mx-auto max-w-3xl px-4 py-10"><Skeleton className="h-60" /></div>;
  const pendingInvites = data.invitations.filter((a) => a.status === "pending").length;
  const incomingConns = (conns?.connections ?? []).filter((c) => c.incoming && c.status === "pending").length;
  return (
    <div className="mx-auto max-w-3xl px-4 pb-16 pt-8 sm:px-6">
      <h1 className="text-[26px] font-semibold tracking-tight">Lời mời và kết nối</h1>
      <Tabs className="mt-5" value={tab} onValueChange={setTab} items={[
        { value: "invites", label: "Lời mời vào đội", count: pendingInvites || undefined },
        { value: "requests", label: "Yêu cầu của tôi" },
        { value: "review", label: "Cần tôi duyệt", count: data.to_review.length || undefined },
        { value: "connections", label: "Kết nối", count: incomingConns || undefined },
      ]}>
        <TabPanel value="invites">
          <AppList items={data.invitations} empty="Chưa có lời mời nào." render={(a) => a.status === "pending" && (
            <div className="flex gap-2">
              <Button size="sm" onClick={() => act(`/api/applications/${a.id}/accept`, `Bạn đã vào đội ${a.team.name}.`)}>Đồng ý</Button>
              <Button size="sm" variant="ghost" onClick={() => act(`/api/applications/${a.id}/decline`, "Đã từ chối lời mời.")}>Từ chối</Button>
            </div>
          )} />
        </TabPanel>
        <TabPanel value="requests">
          <AppList items={data.requests} empty="Bạn chưa gửi yêu cầu tham gia đội nào." render={(a) => a.status === "pending" && (
            <Button size="sm" variant="ghost" onClick={() => act(`/api/applications/${a.id}/withdraw`, "Đã rút yêu cầu.")}>Rút yêu cầu</Button>
          )} />
        </TabPanel>
        <TabPanel value="review">
          <AppList items={data.to_review} empty="Không có yêu cầu nào cần duyệt." showUser render={(a) => (
            <div className="flex gap-2">
              <Button size="sm" onClick={() => act(`/api/applications/${a.id}/accept`, `${a.user.display_name} đã vào đội.`)}>Nhận</Button>
              <Button size="sm" variant="ghost" onClick={() => act(`/api/applications/${a.id}/decline`, "Đã từ chối.")}>Từ chối</Button>
            </div>
          )} />
        </TabPanel>
        <TabPanel value="connections">
          {!conns ? <Skeleton className="h-32" /> : conns.connections.length === 0 ? <EmptyState title="Chưa có kết nối nào">Kết nối với người trong danh sách tìm đội để trao đổi trước khi lập đội.</EmptyState> : (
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
                      <Button size="sm" onClick={() => act(`/api/connections/${c.id}/accept`, "Đã kết nối. Hai bạn có thể xem thông tin liên hệ của nhau.")}>Đồng ý</Button>
                      <Button size="sm" variant="ghost" onClick={() => act(`/api/connections/${c.id}/decline`, "Đã từ chối.")}>Từ chối</Button>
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
  return <RequireLogin>{() => <Inbox />}</RequireLogin>;
}

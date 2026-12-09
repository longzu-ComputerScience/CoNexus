"use client";

import clsx from "clsx";
import { ArrowUp, Flag, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { ReportDialog } from "@/components/hub/actions";
import { LoadFailed } from "@/components/load-failed";
import { Button, EmptyState, Skeleton } from "@/components/ui";
import { ApiError, apiGet, apiSend } from "@/lib/api";
import { useMe } from "@/lib/auth";

type Message = { id: string; seq: number; kind: "text" | "system"; body: string; sender: { id: string; name: string } | null; mine: boolean; created_at: string };
type Page = { messages: Message[]; has_more: boolean; last_read_seq: number; unread: number };
type Outgoing = { client_id: string; body: string; state: "sending" | "failed" };

// Poll every 4 s while the room is active, every 12 s after a quiet minute, never while the tab is hidden, and at
// once when the reader comes back to it. Measured cost per poll: eval/results/chat.json.
const POLL_ACTIVE_MS = 4000;
const POLL_IDLE_MS = 12000;
const IDLE_AFTER_MS = 60000;

const TZ = "Asia/Ho_Chi_Minh";
function time(iso: string) {
  const d = new Date(iso);
  const hm = d.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", timeZone: TZ });
  const day = (x: Date) => x.toLocaleDateString("vi-VN", { day: "numeric", month: "numeric", timeZone: TZ });
  return day(d) === day(new Date()) ? hm : `${hm} ${day(d)}`;
}

/** Records "something happened now" for the idle back-off (outside render, in effects and handlers). */
function touch(ref: { current: number }) {
  ref.current = Date.now();
}

// What was typed but not sent, and sends that failed, per account and team. Switching to another tab of the team
// page unmounts the room; this brings both back. Memory only: nothing is written to storage, and a reload clears it.
const unsent = new Map<string, { text: string; failed: Outgoing[] }>();

function merge(a: Message[], b: Message[]): Message[] {
  const byId = new Map(a.map((m) => [m.id, m]));
  for (const m of b) byId.set(m.id, m);
  return [...byId.values()].sort((x, y) => x.seq - y.seq);
}

/** The team's own room. Readable by current members only; the server enforces it on every request. */
export function TeamChat({ teamId, onRead }: { teamId: string; onRead?: () => void }) {
  const { me } = useMe();
  const key = `${me?.id ?? ""}:${teamId}`;
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [outgoing, setOutgoing] = useState<Outgoing[]>(() => unsent.get(key)?.failed ?? []);
  const [text, setText] = useState(() => unsent.get(key)?.text ?? "");
  const [lost, setLost] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const [reportId, setReportId] = useState<string | null>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const lastSeq = useRef(0);
  const readSent = useRef(0);
  const nearBottom = useRef(true);

  const fail = useCallback((e: unknown) => {
    if (e instanceof ApiError && (e.status === 403 || e.status === 404)) setLost("Bạn không còn là thành viên của đội này.");
  }, []);

  const lastActivity = useRef(0);

  useEffect(() => {
    unsent.set(key, { text, failed: outgoing.filter((o) => o.state === "failed") });
  }, [key, text, outgoing]);

  // First page, then poll for newer messages while the tab is visible. Polling starts only once the first page is
  // in: a room that failed to load shows the failure and a retry instead of an endless placeholder.
  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    touch(lastActivity);
    const poll = async () => {
      if (stop || document.visibilityState !== "visible") return;
      try {
        const p = await apiGet<Page>(`/api/teams/${teamId}/messages?after=${lastSeq.current}`);
        if (!stop && p.messages.length > 0) {
          lastSeq.current = p.messages.at(-1)!.seq;
          touch(lastActivity);
          setMessages((ms) => merge(ms ?? [], p.messages));
        }
      } catch (e) {
        fail(e);
      }
    };
    const schedule = () => {
      const idle = Date.now() - lastActivity.current > IDLE_AFTER_MS;
      timer = setTimeout(async () => {
        await poll();
        if (!stop) schedule();
      }, idle ? POLL_IDLE_MS : POLL_ACTIVE_MS);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void poll();
    };
    apiGet<Page>(`/api/teams/${teamId}/messages`)
      .then((p) => {
        if (stop) return;
        setMessages(p.messages);
        setHasMore(p.has_more);
        setLoadError(null);
        lastSeq.current = p.messages.at(-1)?.seq ?? 0;
        document.addEventListener("visibilitychange", onVisible);
        schedule();
      })
      .catch((e) => {
        if (stop) return;
        fail(e);
        setLoadError(e);
      });
    return () => {
      stop = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [teamId, fail, attempt]);

  // Keep the view at the newest message unless the reader scrolled up; report what has been read.
  useEffect(() => {
    const el = listRef.current;
    if (el && nearBottom.current) el.scrollTop = el.scrollHeight;
    const newest = messages?.at(-1)?.seq ?? 0;
    if (newest > readSent.current) {
      readSent.current = newest;
      apiSend("POST", `/api/teams/${teamId}/messages/read`, { seq: newest }).then(() => onRead?.(), () => undefined);
    }
  }, [messages, outgoing.length, teamId, onRead]);

  async function older() {
    const first = messages?.[0]?.seq;
    if (!first) return;
    const p = await apiGet<Page>(`/api/teams/${teamId}/messages?before=${first}`).catch(() => null);
    if (!p) return;
    nearBottom.current = false;
    setMessages((ms) => merge(p.messages, ms ?? []));
    setHasMore(p.has_more);
  }

  async function deliver(o: Outgoing) {
    setOutgoing((xs) => xs.map((x) => (x.client_id === o.client_id ? { ...x, state: "sending" } : x)));
    try {
      const m = await apiSend<Message>("POST", `/api/teams/${teamId}/messages`, { body: o.body, client_id: o.client_id });
      nearBottom.current = true;
      touch(lastActivity);
      setMessages((ms) => merge(ms ?? [], [m]));
      lastSeq.current = Math.max(lastSeq.current, m.seq);
      setOutgoing((xs) => xs.filter((x) => x.client_id !== o.client_id));
    } catch (e) {
      fail(e);
      setOutgoing((xs) => xs.map((x) => (x.client_id === o.client_id ? { ...x, state: "failed" } : x)));
    }
  }

  function send() {
    const body = text.trim();
    if (!body) return;
    const o: Outgoing = { client_id: crypto.randomUUID(), body, state: "sending" };
    setText("");
    nearBottom.current = true;
    setOutgoing((xs) => [...xs, o]);
    deliver(o);
  }

  if (lost) return <EmptyState title={lost} />;
  if (!messages && loadError) return <LoadFailed error={loadError} retry={() => setAttempt((n) => n + 1)} />;
  if (!messages) return <Skeleton className="h-80" />;

  return (
    <section aria-label="Trò chuyện của đội" className="flex flex-col rounded-lg border border-line bg-surface">
      <ol
        ref={listRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        className="flex max-h-[60vh] min-h-64 flex-col gap-3 overflow-y-auto px-4 py-4"
        aria-live="polite"
      >
        {hasMore && (
          <li className="self-center">
            <Button variant="ghost" size="sm" onClick={older}>Xem tin cũ hơn</Button>
          </li>
        )}
        {messages.length === 0 && outgoing.length === 0 && (
          <li className="m-auto max-w-sm text-center text-sm text-ink-3">
            Chưa có tin nhắn. Chỉ thành viên hiện tại của đội đọc được phòng này; người mới vào thấy tin từ lúc họ tham gia.
          </li>
        )}
        {messages.map((m) =>
          m.kind === "system" ? (
            <li key={m.id} className="self-center text-[12.5px] text-ink-3">{m.body} · {time(m.created_at)}</li>
          ) : (
            <li key={m.id} className={clsx("group flex max-w-[85%] flex-col motion-safe:animate-[fade-in_160ms_ease-out]", m.mine ? "items-end self-end" : "items-start")}>
              <p className="text-[12px] text-ink-3">{m.mine ? "Bạn" : m.sender?.name ?? "Thành viên cũ"} · {time(m.created_at)}</p>
              <div className="flex items-center gap-1">
                {!m.mine && (
                  <button type="button" onClick={() => setReportId(m.id)} className="order-last rounded p-1 text-ink-3 opacity-0 hover:text-ink focus-visible:opacity-100 group-hover:opacity-100" aria-label="Báo cáo tin nhắn">
                    <Flag className="size-3.5" aria-hidden />
                  </button>
                )}
                <p className={clsx("whitespace-pre-wrap break-words rounded-lg px-3 py-2 text-[14.5px]", m.mine ? "bg-brand-soft text-ink" : "bg-surface-2 text-ink")}>{m.body}</p>
              </div>
            </li>
          ),
        )}
        {outgoing.map((o) => (
          <li key={o.client_id} className="flex max-w-[85%] flex-col items-end self-end">
            <p className={clsx("whitespace-pre-wrap break-words rounded-lg bg-brand-soft px-3 py-2 text-[14.5px] text-ink", o.state === "sending" && "opacity-60")}>{o.body}</p>
            {o.state === "sending" ? (
              <p className="text-[12px] text-ink-3">Đang gửi</p>
            ) : (
              <button type="button" onClick={() => deliver(o)} className="mt-0.5 inline-flex items-center gap-1 text-[12px] text-bad hover:underline">
                <RotateCcw className="size-3" aria-hidden /> Chưa gửi được. Gửi lại
              </button>
            )}
          </li>
        ))}
      </ol>
      <form
        className="flex items-end gap-2 border-t border-line p-2"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <label htmlFor={`chat-${teamId}`} className="sr-only">Tin nhắn cho đội</label>
        <textarea
          id={`chat-${teamId}`}
          rows={1}
          maxLength={2000}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }}
          placeholder="Nhắn cho đội"
          className="max-h-32 min-h-9 flex-1 resize-none bg-transparent px-2 py-1.5 text-[15px] text-ink outline-none placeholder:text-ink-3"
        />
        <Button type="submit" size="sm" disabled={!text.trim()} aria-label="Gửi tin nhắn">
          <ArrowUp className="size-4" aria-hidden />
        </Button>
      </form>
      <ReportDialog open={reportId !== null} onOpenChange={(o) => !o && setReportId(null)} targetType="message" targetId={reportId ?? ""} />
    </section>
  );
}

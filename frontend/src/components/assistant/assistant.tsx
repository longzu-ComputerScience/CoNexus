"use client";

import clsx from "clsx";
import { ArrowUp, RotateCcw, Square } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import useSWR from "swr";

import { ApiError, apiSend, fetcher } from "@/lib/api";
import { useMe } from "@/lib/auth";
import type { CompetitionDetail } from "@/lib/types";
import { LoaderMark } from "../brand";
import { Button, Note } from "../ui";
import { type Block, Blocks } from "./blocks";

type ChatResult = {
  answer: string;
  blocks: Block[];
  tools: { name: string; ok: boolean }[];
  mode: "llm" | "direct";
  provider: string | null;
  fallback: { reason?: string; attempts: { provider: string; reason: string }[] } | null;
};
type Turn = { role: "user"; content: string } | { role: "assistant"; content: string; result: ChatResult };

const TOOL_LABEL: Record<string, string> = {
  search_competitions: "tìm cuộc thi",
  get_competition_details: "đọc thông tin cuộc thi",
  check_eligibility: "kiểm tra điều kiện",
  recommend_competitions: "gợi ý theo hồ sơ",
  get_my_profile: "đọc hồ sơ",
  suggest_profile_updates: "rà soát hồ sơ",
  find_teams: "tìm đội",
  team_coverage: "tính độ phủ kỹ năng",
  draft_recruitment: "soạn tin tuyển",
};

function suggestions(focus: boolean, loggedIn: boolean): string[] {
  if (focus)
    return loggedIn
      ? ["Mình có đủ điều kiện tham gia không?", "Đội nào đang tuyển hợp với mình?", "Đội mình còn thiếu kỹ năng gì?", "Soạn mô tả tuyển thành viên cho đội mình"]
      : ["Cuộc thi này yêu cầu những gì?", "Hạn đăng ký và hình thức thi thế nào?"];
  return loggedIn
    ? ["Gợi ý cuộc thi hợp với hồ sơ của mình", "Tìm cuộc thi AI online còn hạn đăng ký", "Hồ sơ của mình nên bổ sung gì?"]
    : ["Tìm cuộc thi AI online còn hạn đăng ký", "Cuộc thi khởi nghiệp cho sinh viên TP.HCM"];
}

export function Assistant({ focusSlug, initialQuestion }: { focusSlug?: string; initialQuestion?: string }) {
  const { loggedIn } = useMe();
  const { data: status } = useSWR<{ llm_available: boolean }>("/api/assistant/status", fetcher);
  const { data: focus } = useSWR<CompetitionDetail>(focusSlug ? `/api/competitions/${focusSlug}` : null, fetcher);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<{ message: string; retry: string } | null>(null);
  const abort = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [turns.length, pending]);
  // No abort on unmount: React may simulate one in development, and the user can stop a request with "Dừng".
  // A question handed over from another screen (profile, team) is asked once, so it need not be typed again.
  const asked = useRef(false);
  useEffect(() => {
    if (initialQuestion && !asked.current) {
      asked.current = true;
      void ask(initialQuestion);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once on mount
  }, []);

  async function ask(text: string) {
    const q = text.trim();
    if (!q || pending) return;
    const prior = turns.slice(-10).map((t) => ({ role: t.role, content: t.content.slice(0, 2000) || "…" }));
    setTurns((ts) => [...ts, { role: "user", content: q }]);
    setInput("");
    setError(null);
    setPending(true);
    const ctrl = new AbortController();
    abort.current = ctrl;
    try {
      const res = await apiSend<ChatResult>(
        "POST",
        "/api/assistant/chat",
        { messages: [...prior, { role: "user", content: q.slice(0, 2000) }], competition_slug: focusSlug ?? null },
        { signal: ctrl.signal },
      );
      setTurns((ts) => [...ts, { role: "assistant", content: res.answer, result: res }]);
    } catch (e) {
      // Drop the unanswered question so the history sent next time stays well-formed.
      setTurns((ts) => ts.slice(0, -1));
      if (e instanceof DOMException && e.name === "AbortError") {
        setInput(q);
      } else {
        setError({ message: e instanceof ApiError ? e.message : "Chưa nhận được trả lời.", retry: q });
      }
    } finally {
      setPending(false);
      abort.current = null;
    }
  }

  return (
    <div className="flex flex-col gap-5">
      {focusSlug && (
        <p className="text-sm text-ink-3">
          Đang hỏi về{" "}
          <Link href={`/competitions/${focusSlug}`} className="link font-medium">
            {focus?.title ?? "cuộc thi đang xem"}
          </Link>
        </p>
      )}
      {status && !status.llm_available && (
        <Note tone="unknown" title="Mô hình AI chưa được bật trên máy chủ này">
          Trợ lý vẫn tra cứu cuộc thi, điều kiện, đội và hồ sơ trực tiếp từ dữ liệu, nhưng trả lời bằng câu mẫu thay vì diễn giải.
        </Note>
      )}

      <ol className="flex flex-col gap-5" aria-live="polite">
        {turns.map((t, i) =>
          t.role === "user" ? (
            <li key={i} className="self-end max-w-[85%] rounded-lg bg-surface-2 px-3.5 py-2 text-sm text-ink">
              {t.content}
            </li>
          ) : (
            <li key={i} className="assistant-turn flex flex-col gap-3">
              {t.content && <p className="whitespace-pre-line text-[15px] leading-relaxed text-ink">{t.content}</p>}
              <Blocks blocks={t.result.blocks} answer={t.result.mode === "llm" ? t.result.answer : null} />
              <p className="text-xs text-ink-3">
                {t.result.tools.length > 0 && <>Đã {t.result.tools.map((x) => TOOL_LABEL[x.name] ?? x.name).join(", ")}. </>}
                {t.result.mode === "direct" ? "Trả lời bằng câu mẫu, không qua mô hình AI." : null}
              </p>
            </li>
          ),
        )}
        {pending && (
          <li className="flex items-center gap-3">
            {/* The long wait of the app (a model call): the mark's nodes, as for a slow page, not a generic spinner. */}
            <span role="status" className="inline-flex items-center gap-2 text-sm text-ink-3">
              <LoaderMark className="size-5" /> Đang tra cứu dữ liệu
            </span>
            <Button variant="ghost" size="sm" onClick={() => abort.current?.abort()}>
              <Square className="size-3.5" aria-hidden /> Dừng
            </Button>
          </li>
        )}
      </ol>

      {error && (
        <Note
          tone="bad"
          title={error.message}
          action={
            <Button variant="secondary" size="sm" onClick={() => ask(error.retry)}>
              <RotateCcw className="size-3.5" aria-hidden /> Thử lại
            </Button>
          }
        />
      )}

      {turns.length === 0 && !pending && (
        <div className="flex flex-wrap gap-2">
          {suggestions(Boolean(focusSlug), loggedIn).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => ask(s)}
              className="rounded-full border border-line px-3 py-1.5 text-sm text-ink-2 transition-colors hover:border-line-strong hover:text-ink focus-visible:outline-2 focus-visible:outline-brand"
            >
              {s}
            </button>
          ))}
        </div>
      )}
      {!loggedIn && (
        <p className="text-sm text-ink-3">
          <Link href="/login?next=/assistant" className="link">Đăng nhập</Link> để kiểm tra điều kiện, nhận gợi ý theo hồ sơ và tìm đội.
        </p>
      )}

      <form
        className="sticky bottom-3 flex items-end gap-2 rounded-lg border border-line-strong bg-surface p-2 shadow-sm"
        onSubmit={(e) => {
          e.preventDefault();
          ask(input);
        }}
      >
        <label htmlFor="assistant-input" className="sr-only">Câu hỏi cho trợ lý</label>
        <textarea
          id="assistant-input"
          rows={1}
          maxLength={2000}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              ask(input);
            }
          }}
          placeholder={focusSlug ? "Hỏi về cuộc thi này" : "Bạn đang tìm cuộc thi hay đồng đội thế nào?"}
          className="max-h-40 min-h-9 flex-1 resize-none bg-transparent px-2 py-1.5 text-[15px] text-ink outline-none placeholder:text-ink-3"
        />
        <Button type="submit" size="sm" disabled={pending || !input.trim()} aria-label="Gửi" className={clsx("shrink-0")}>
          <ArrowUp className="size-4" aria-hidden />
        </Button>
      </form>
      <div ref={endRef} />
    </div>
  );
}

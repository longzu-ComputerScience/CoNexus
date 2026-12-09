"use client";

import clsx from "clsx";
import { ArrowUp, RotateCcw, Square } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import useSWR from "swr";

import { fetcher } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { LoaderMark } from "../brand";
import { Button, Note } from "../ui";
import { Blocks } from "./blocks";
import { type Subject, useAssistant } from "./session";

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

function suggestions(subject: Subject | null, loggedIn: boolean): string[] {
  if (subject?.kind === "team" && loggedIn)
    return ["Đội mình còn thiếu kỹ năng gì?", "Soạn mô tả tuyển thành viên cho đội mình", "Hạn đăng ký và hình thức thi thế nào?"];
  if (subject?.kind === "profile" && loggedIn)
    return ["Hồ sơ của mình nên bổ sung gì?", "Gợi ý cuộc thi hợp với hồ sơ của mình"];
  if (subject?.kind === "competition")
    return loggedIn
      ? ["Mình có đủ điều kiện tham gia không?", "Đội nào đang tuyển hợp với mình?", "Đội mình còn thiếu kỹ năng gì?", "Soạn mô tả tuyển thành viên cho đội mình"]
      : ["Cuộc thi này yêu cầu những gì?", "Hạn đăng ký và hình thức thi thế nào?"];
  return loggedIn
    ? ["Gợi ý cuộc thi hợp với hồ sơ của mình", "Tìm cuộc thi AI online còn hạn đăng ký", "Hồ sơ của mình nên bổ sung gì?"]
    : ["Tìm cuộc thi AI online còn hạn đăng ký", "Cuộc thi khởi nghiệp cho sinh viên TP.HCM"];
}

export function subjectLink(s: Subject): string | null {
  if (s.kind === "competition") return `/competitions/${s.slug}`;
  if (s.kind === "team") return `/teams/${s.teamId}`;
  return "/me/skills";
}

const same = (a: Subject | null, b: Subject | null) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The conversation: turns, the wait, errors and the question box. `page` scrolls with the window; `panel` scrolls
 * inside its own box, so a new answer never moves the page underneath.
 */
export function AssistantView({ variant }: { variant: "page" | "panel" }) {
  const { loggedIn } = useMe();
  const { turns, pending, error, subject, ask, stop } = useAssistant();
  const { data: status } = useSWR<{ llm_available: boolean }>("/api/assistant/status", fetcher);
  const [input, setInput] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (variant === "panel") {
      const el = list.current;
      if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    } else if (turns.length > 0 || pending) {
      end.current?.scrollIntoView({ block: "end", behavior: "smooth" });
    }
  }, [turns.length, pending, variant]);

  async function submit(text: string) {
    if (!text.trim() || pending) return;
    setInput("");
    await ask(text);
  }

  const lastAsked = [...turns].reverse().find((t) => t.role === "user");
  const subjectChanged = lastAsked?.role === "user" && !same(lastAsked.subject, subject);

  const body = (
    <>
      {status && !status.llm_available && (
        <Note tone="unknown" title="Mô hình AI chưa được bật trên máy chủ này">
          Trợ lý vẫn tra cứu cuộc thi, điều kiện, đội và hồ sơ trực tiếp từ dữ liệu, nhưng trả lời bằng câu mẫu thay vì diễn giải.
        </Note>
      )}

      <ol className="flex flex-col gap-5" aria-live="polite">
        {turns.map((t, i) => {
          if (t.role === "user") {
            const prev = turns.slice(0, i).reverse().find((x) => x.role === "user");
            const moved = t.subject && (!prev || prev.role !== "user" || !same(prev.subject, t.subject));
            return (
              <li key={i} className="flex flex-col items-end gap-1">
                {moved && t.subject && <span className="text-[12px] text-ink-3">Về {t.subject.label}</span>}
                <span className="max-w-[85%] rounded-lg bg-surface-2 px-3.5 py-2 text-sm text-ink">{t.content}</span>
              </li>
            );
          }
          return (
            <li key={i} className="assistant-turn flex flex-col gap-3">
              {t.content && <p className="whitespace-pre-line text-[15px] leading-relaxed text-ink">{t.content}</p>}
              <Blocks blocks={t.result.blocks} answer={t.result.mode === "llm" ? t.result.answer : null} />
              <p className="text-xs text-ink-3">
                {t.result.tools.length > 0 && <>Đã {t.result.tools.map((x) => TOOL_LABEL[x.name] ?? x.name).join(", ")}. </>}
                {t.result.mode === "direct" ? "Trả lời bằng câu mẫu, không qua mô hình AI." : null}
              </p>
            </li>
          );
        })}
        {pending && (
          <li className="flex items-center gap-3">
            {/* The long wait of the app (a model call): the mark's nodes, as for a slow page, not a generic spinner. */}
            <span role="status" className="inline-flex items-center gap-2 text-sm text-ink-3">
              <LoaderMark className="size-5" /> Đang tra cứu dữ liệu
            </span>
            <Button variant="ghost" size="sm" onClick={stop}>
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
          {suggestions(subject, loggedIn).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => submit(s)}
              className="rounded-full border border-line px-3 py-1.5 text-left text-sm text-ink-2 transition-colors duration-(--motion-press) hover:border-line-strong hover:text-ink focus-visible:outline-2 focus-visible:outline-brand"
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
    </>
  );

  const form = (
    <form
      className={clsx(
        "flex items-end gap-2 rounded-lg border border-line-strong bg-surface p-2",
        variant === "page" ? "sticky bottom-3 shadow-sm" : "",
      )}
      onSubmit={(e) => {
        e.preventDefault();
        submit(input);
      }}
    >
      <label htmlFor={`assistant-input-${variant}`} className="sr-only">Câu hỏi cho trợ lý</label>
      <textarea
        ref={field}
        id={`assistant-input-${variant}`}
        data-assistant-input
        rows={1}
        maxLength={2000}
        value={input}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            submit(input);
          }
        }}
        placeholder={subject ? `Hỏi về ${subject.kind === "profile" ? "hồ sơ của bạn" : subject.kind === "team" ? "đội này" : "cuộc thi này"}` : "Bạn đang tìm cuộc thi hay đồng đội thế nào?"}
        className="max-h-40 min-h-9 flex-1 resize-none bg-transparent px-2 py-1.5 text-[15px] text-ink outline-none placeholder:text-ink-3"
      />
      <Button type="submit" size="sm" disabled={pending || !input.trim()} aria-label="Gửi" className="shrink-0">
        <ArrowUp className="size-4" aria-hidden />
      </Button>
    </form>
  );

  const about = subject && (
    <p className="text-[13px] text-ink-3">
      {subjectChanged ? "Câu hỏi tiếp theo sẽ về " : "Đang hỏi về "}
      {subjectLink(subject) ? (
        <Link href={subjectLink(subject)!} className="link font-medium">{subject.label}</Link>
      ) : (
        <span className="font-medium text-ink-2">{subject.label}</span>
      )}
    </p>
  );

  if (variant === "panel") {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div ref={list} className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-4">
          {about}
          {body}
        </div>
        <div className="border-t border-line p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">{form}</div>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-5">
      {about}
      {body}
      {form}
      <div ref={end} />
    </div>
  );
}

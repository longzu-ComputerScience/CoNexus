"use client";

import { ArrowUpRight, CircleCheck, CircleHelp, CircleX, X } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef } from "react";
import useSWR from "swr";

import { useMe } from "@/lib/auth";
import { formatDate } from "@/lib/format";
import type { SkillSummary } from "@/lib/types";
import { Skeleton } from "../ui";
import type { Ask } from "./ask";
import { Buddy, type Mood } from "./buddy";
import type { Subject } from "./session";

export type Reaction = "thinking" | "happy" | "calm";

type Glance = {
  slug: string; title: string; status: string; summary: string | null; who: string | null; roles: string[];
  next_round: { name: string; starts_on: string | null; ends_on: string } | null;
  me: { eligibility: "eligible" | "ineligible" | "unknown"; why: string | null; role: string | null; brought: string[]; lacking: string[]; reasons: string[] } | null;
};
type TeamFits = { items: { team: { id: string }; role: string; reasons: string[] }[] };

// One answer per thing for as long as the page lives: putting the character down on the same card again asks nothing.
const ONCE = { revalidateIfStale: false, revalidateOnReconnect: false, dedupingInterval: 300_000 } as const;

const WIDTH = 344;
const GAP = 14;

/**
 * What the character says about the part of the page it was put down on: a small card beside it, or at the bottom of a
 * phone. It is not modal, covers little and closes with Escape, its button, a click elsewhere or a scroll.
 */
export function Hint({ ask, anchor, mood, focus, onClose, onReact, onQuestion }: {
  ask: Ask;
  anchor: { x: number; y: number; size: number };
  /** Its face, drawn in the card on a phone, where the card takes the place it stood. */
  mood: Mood;
  /** Opened with the keyboard: the card takes the focus. */
  focus: boolean;
  onClose: (returnFocus: boolean) => void;
  onReact: (r: Reaction) => void;
  onQuestion: (question: string, about?: Subject) => void;
}) {
  const card = useRef<HTMLDivElement>(null);
  const title = useId();
  const { loggedIn } = useMe();

  // Beside the character, on the side with more room, and whole on the screen whatever it grows to.
  useLayoutEffect(() => {
    const el = card.current!;
    const place = () => {
      if (window.innerWidth < 640) return el.removeAttribute("style"); // a phone: at the bottom, from the stylesheet
      const { x, y, size } = anchor;
      const right = window.innerWidth - x - size / 2 - GAP;
      const left = right >= WIDTH + 8 || right > x ? x + size / 2 + GAP : x - size / 2 - GAP - WIDTH;
      const top = Math.min(Math.max(y - size / 2 - 8, 72), window.innerHeight - el.offsetHeight - 12);
      Object.assign(el.style, { left: `${Math.max(8, Math.min(left, window.innerWidth - WIDTH - 8))}px`, top: `${Math.max(12, top)}px`, width: `${WIDTH}px` });
    };
    place();
    const grown = new ResizeObserver(place);
    grown.observe(el);
    window.addEventListener("resize", place);
    return () => {
      grown.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [anchor]);

  useEffect(() => {
    if (focus) card.current?.querySelector<HTMLElement>("button, a")?.focus({ preventScroll: true });
  }, [focus, ask]);

  useEffect(() => {
    const from = window.scrollY;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose(focus || Boolean(card.current?.contains(document.activeElement)));
    };
    const press = (e: PointerEvent) => {
      const at = e.target as Element;
      if (!card.current?.contains(at) && !at.closest(".launcher")) onClose(false);
    };
    const scroll = () => Math.abs(window.scrollY - from) > 120 && onClose(false);
    document.addEventListener("keydown", key, true);
    document.addEventListener("pointerdown", press, true);
    window.addEventListener("scroll", scroll, { passive: true });
    return () => {
      document.removeEventListener("keydown", key, true);
      document.removeEventListener("pointerdown", press, true);
      window.removeEventListener("scroll", scroll);
    };
  }, [focus, onClose]);

  return (
    <div ref={card} role="dialog" aria-labelledby={title} data-ask-hint className="ask-hint fixed z-40 rounded-xl border border-line bg-surface p-4 text-ink shadow-pop">
      <div className="flex items-start gap-2">
        <Buddy mood={mood} className="-mt-1 size-10 shrink-0 sm:hidden" />
        <p id={title} className="line-clamp-2 min-w-0 flex-1 text-[15px] font-semibold leading-snug">{ask.title}</p>
        <button type="button" onClick={() => onClose(true)} aria-label="Đóng" className="-mr-1.5 -mt-1.5 grid size-8 shrink-0 place-items-center rounded-md text-ink-3 hover:bg-surface-2 hover:text-ink">
          <X className="size-4" aria-hidden />
        </button>
      </div>
      <div aria-live="polite">
        {ask.kind === "competition" && <CompetitionHint ask={ask} loggedIn={loggedIn} onReact={onReact} onQuestion={onQuestion} />}
        {ask.kind === "role" && <RoleHint ask={ask} loggedIn={loggedIn} onReact={onReact} onQuestion={onQuestion} />}
        {ask.kind === "team" && <TeamHint ask={ask} loggedIn={loggedIn} onReact={onReact} onQuestion={onQuestion} />}
        {ask.kind === "note" && (
          <>
            <Lines of={ask.lines} />
            {ask.question && <Questions><Question onClick={() => onQuestion(ask.question!, ask.about && loggedIn ? { kind: "profile", label: "hồ sơ của bạn" } : undefined)}>{ask.question}</Question></Questions>}
          </>
        )}
      </div>
    </div>
  );
}

type Part<K extends Ask["kind"]> = {
  ask: Extract<Ask, { kind: K }>; loggedIn: boolean; onReact: (r: Reaction) => void; onQuestion: (q: string, about?: Subject) => void;
};

/** The face follows what it is doing and what it found: thinking while it reads, glad about a good match. */
function useReaction(waiting: boolean, glad: boolean, onReact: (r: Reaction) => void) {
  useEffect(() => onReact(waiting ? "thinking" : glad ? "happy" : "calm"), [waiting, glad, onReact]);
}

function CompetitionHint({ ask, loggedIn, onReact, onQuestion }: Part<"competition">) {
  const { data, error } = useSWR<Glance>(`/api/competitions/${ask.slug}/glance`, ONCE);
  const me = data?.me;
  useReaction(!data && !error, Boolean(me && me.eligibility === "eligible" && (me.role || me.reasons.length)), onReact);
  const about: Subject = { kind: "competition", slug: ask.slug, label: ask.title };
  const over = data && ["closed", "ended", "cancelled"].includes(data.status);
  return (
    <>
      <Lines of={ask.lines} />
      {!data && !error && <div className="mt-3 space-y-2" aria-label="Đang xem"><Skeleton className="h-3.5 w-11/12" /><Skeleton className="h-3.5 w-3/5" /></div>}
      {error && <p className="mt-2 text-[13px] text-ink-3">Chưa lấy được thêm thông tin. Bạn vẫn mở được trang cuộc thi.</p>}
      {data && (
        <div className="ask-more">
          {data.summary && <p className="mt-2 line-clamp-3 text-[13.5px] leading-relaxed text-ink-2">{data.summary}</p>}
          {me && <Fit me={me} over={Boolean(over)} />}
          <dl className="mt-3 space-y-1.5 text-[13px]">
            {data.who && !(me && me.eligibility === "ineligible") && <Fact name="Dành cho"><span className="line-clamp-2">{data.who.replace(/^[-–•*\s]+/, "")}</span></Fact>}
            {data.roles.length > 0 && !me?.role && <Fact name="Vai trò gợi ý">{data.roles.join(", ")}</Fact>}
            {data.next_round && <Fact name="Sắp tới">{data.next_round.name}, {data.next_round.starts_on && data.next_round.starts_on !== data.next_round.ends_on ? `${formatDate(data.next_round.starts_on)} đến ` : ""}{formatDate(data.next_round.ends_on)}</Fact>}
          </dl>
        </div>
      )}
      <Questions>
        {!over && <Question onClick={() => onQuestion(loggedIn ? "Mình có đủ điều kiện tham gia không?" : "Cuộc thi này yêu cầu những gì?", about)}>{loggedIn ? "Xét kỹ điều kiện" : "Yêu cầu những gì?"}</Question>}
        <Link href={`/competitions/${ask.slug}`} className="inline-flex h-8 items-center gap-1 rounded-full px-2 text-[13px] font-medium text-brand-ink hover:underline underline-offset-4">
          Mở trang <ArrowUpRight className="size-3.5" aria-hidden />
        </Link>
      </Questions>
    </>
  );
}

const VERDICT = {
  eligible: { text: "Hồ sơ của bạn đủ điều kiện", tone: "text-good", Icon: CircleCheck },
  ineligible: { text: "Bạn chưa đáp ứng điều kiện", tone: "text-bad", Icon: CircleX },
  unknown: { text: "Chưa chắc bạn đủ điều kiện", tone: "text-accent-ink", Icon: CircleHelp },
} as const;

function Fit({ me, over }: { me: NonNullable<Glance["me"]>; over: boolean }) {
  const v = VERDICT[me.eligibility];
  return (
    <div className="mt-3 rounded-lg bg-surface-2 p-3 text-[13px] leading-relaxed">
      <p className={`flex items-center gap-1.5 font-medium ${v.tone}`}><v.Icon className="size-4 shrink-0" aria-hidden />{v.text}{over && " (đã đóng đăng ký)"}</p>
      {me.why && <p className="mt-1 text-ink-2">{me.why}</p>}
      {me.role ? (
        <p className="mt-1 text-ink-2">
          Hợp vai trò <b className="font-medium text-ink">{me.role}</b> nhờ {me.brought.join(", ")}.{me.lacking.length > 0 && ` Hồ sơ chưa thể hiện: ${me.lacking.join(", ")}.`}
        </p>
      ) : me.reasons[0] && <p className="mt-1 text-ink-2">{me.reasons[0]}</p>}
    </div>
  );
}

/** A role against the person's own skills, read once for the whole page (the same answer the profile page uses). */
function RoleHint({ ask, loggedIn, onReact, onQuestion }: Part<"role">) {
  const { data, error } = useSWR<{ skills: SkillSummary[] }>(loggedIn ? "/api/me/skills" : null, ONCE);
  const mine = new Set(data?.skills.filter((s) => !s.hidden).map((s) => s.skill.id));
  const key = ask.skills.filter((s) => s.key);
  const have = ask.skills.filter((s) => mine.has(s.id)).map((s) => s.name);
  const miss = key.filter((s) => !mine.has(s.id)).map((s) => s.name);
  useReaction(loggedIn && !data && !error, have.length > 0 && miss.length <= have.length, onReact);
  const about: Subject | undefined = ask.at && { kind: "competition", slug: ask.at.slug, label: ask.at.title };
  return (
    <>
      <dl className="mt-2 space-y-1.5 text-[13px]">
        {data ? (
          <>
            <Fact name="Bạn đã có">{have.length ? have.join(", ") : "Chưa có kỹ năng nào của vai trò này trong hồ sơ"}</Fact>
            {miss.length > 0 && <Fact name="Còn thiếu">{miss.join(", ")}</Fact>}
          </>
        ) : (
          key.length > 0 && <Fact name="Kỹ năng chính">{key.map((s) => s.name).join(", ")}</Fact>
        )}
        {ask.gaps && ask.gaps.length > 0 && <Fact name="Đội còn thiếu">{ask.gaps.join(", ")}</Fact>}
      </dl>
      {!loggedIn && <p className="mt-2 text-[13px] text-ink-3">Đăng nhập để so với kỹ năng trong hồ sơ của bạn.</p>}
      <Questions><Question onClick={() => onQuestion(`Vai trò ${ask.title} làm những việc gì trong cuộc thi này?`, about)}>Vai trò này làm gì?</Question></Questions>
    </>
  );
}

function TeamHint({ ask, loggedIn, onReact, onQuestion }: Part<"team">) {
  const { data, error } = useSWR<TeamFits>(loggedIn && ask.at ? `/api/competitions/${ask.at.slug}/recommended-teams` : null, ONCE);
  const fit = data?.items.find((r) => r.team.id === ask.id);
  useReaction(Boolean(loggedIn && ask.at && !data && !error), Boolean(fit?.reasons.length), onReact);
  return (
    <>
      <Lines of={ask.lines} />
      {fit && (
        <div className="ask-more mt-3 rounded-lg bg-surface-2 p-3 text-[13px] leading-relaxed">
          <p className="font-medium text-ink">Vị trí hợp với bạn nhất: {fit.role}</p>
          {fit.reasons.map((r) => <p key={r} className="text-ink-2">{r}</p>)}
        </div>
      )}
      <Questions>
        {ask.at && <Question onClick={() => onQuestion("Đội nào đang tuyển hợp với mình?", { kind: "competition", slug: ask.at!.slug, label: ask.at!.title })}>So với các đội khác</Question>}
        <Link href={`/teams/${ask.id}`} className="inline-flex h-8 items-center gap-1 rounded-full px-2 text-[13px] font-medium text-brand-ink hover:underline underline-offset-4">
          Xem đội <ArrowUpRight className="size-3.5" aria-hidden />
        </Link>
      </Questions>
    </>
  );
}

const Lines = ({ of }: { of: string[] }) => of.map((l) => <p key={l} className="mt-1 text-[13.5px] leading-relaxed text-ink-2">{l}</p>);
const Questions = ({ children }: { children: ReactNode }) => <div className="mt-3 flex flex-wrap items-center gap-1.5">{children}</div>;
const Fact = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="flex gap-2"><dt className="w-[5.6rem] shrink-0 text-ink-3">{name}</dt><dd className="min-w-0 text-ink-2">{children}</dd></div>
);
/** Asks the assistant, in the conversation: the only thing here that may reach a language model. */
const Question = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => (
  <button type="button" onClick={onClick} className="min-h-8 rounded-2xl border border-line-strong px-3 py-1 text-left text-[13px] text-ink transition-colors hover:border-brand hover:text-brand-ink max-sm:min-h-10">{children}</button>
);

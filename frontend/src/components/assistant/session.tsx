"use client";

import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

import { ApiError, apiSend } from "@/lib/api";
import { useMe } from "@/lib/auth";
import type { Block } from "./blocks";

/**
 * One assistant conversation per browser tab, shared by the side panel and the full page, so opening, closing or
 * expanding never starts a second one. It lives in memory only: nothing is stored, a reload ends it, and it is
 * dropped (with any request in flight) when the signed-in person changes.
 *
 * Pages say what they are about with a typed subject (a competition slug, a team id, the person's own profile).
 * That is all the page sends: never page text, messages or profile content. The server checks the subject against
 * the session before using it (a team counts only for its active members).
 */

export type Subject =
  | { kind: "competition"; slug: string; label: string }
  | { kind: "team"; teamId: string; label: string }
  | { kind: "profile"; label: string };

export type ChatResult = {
  answer: string;
  blocks: Block[];
  tools: { name: string; ok: boolean }[];
  mode: "llm" | "direct";
  provider: string | null;
  fallback: { reason?: string; attempts: { provider: string; reason: string }[] } | null;
};
export type Turn =
  | { role: "user"; content: string; subject: Subject | null }
  | { role: "assistant"; content: string; result: ChatResult };

type Session = {
  turns: Turn[];
  pending: boolean;
  error: { message: string; retry: string } | null;
  /** What the current page is about (null on pages about nothing in particular). */
  subject: Subject | null;
  setSubject: (s: Subject | null) => void;
  open: boolean;
  setOpen: (open: boolean) => void;
  /** An answer arrived while the panel was closed. */
  unseen: boolean;
  /** `about` names another subject than the page's: the thing the question was asked from. */
  ask: (text: string, about?: Subject) => Promise<void>;
  /** Opens the panel and, if given, asks the question (once per press). */
  openWith: (question?: string, about?: Subject) => void;
  /** Set while the person is choosing a part of the page to ask about (assistant/launcher.tsx). */
  picking: boolean;
  setPicking: (on: boolean) => void;
  stop: () => void;
  reset: () => void;
  /** Ask a question handed over by a link (?q=) once per tab, even if the page mounts twice. */
  handoff: (key: string, question: string) => void;
};

const Ctx = createContext<Session | null>(null);

export function useAssistant(): Session {
  const s = useContext(Ctx);
  if (!s) throw new Error("useAssistant outside AssistantProvider");
  return s;
}

function wire(subject: Subject | null) {
  if (!subject) return null;
  if (subject.kind === "competition") return { kind: "competition", slug: subject.slug };
  if (subject.kind === "team") return { kind: "team", team_id: subject.teamId };
  return { kind: "profile" };
}

export function AssistantProvider({ children }: { children: ReactNode }) {
  const { me } = useMe();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<Session["error"]>(null);
  const [subject, setSubject] = useState<Subject | null>(null);
  const [open, setOpenState] = useState(false);
  const [unseen, setUnseen] = useState(false);
  const [picking, setPicking] = useState(false);
  const abort = useRef<AbortController | null>(null);
  // Bumped by reset: an answer to a question from before the reset is dropped when it arrives.
  const generation = useRef(0);
  const openRef = useRef(false);
  const handed = useRef(new Set<string>());
  const turnsRef = useRef<Turn[]>([]);
  useEffect(() => {
    turnsRef.current = turns;
  }, [turns]);
  const pendingRef = useRef(false);

  const setOpen = useCallback((o: boolean) => {
    openRef.current = o;
    setOpenState(o);
    if (o) setUnseen(false);
  }, []);

  const reset = useCallback(() => {
    generation.current += 1;
    abort.current?.abort();
    abort.current = null;
    pendingRef.current = false;
    setTurns([]);
    setPending(false);
    setError(null);
    setUnseen(false);
  }, []);

  // A different person (or none) now: the conversation was theirs, so it goes, with any answer still on its way.
  const identity = me === undefined ? undefined : (me?.id ?? null);
  const lastIdentity = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (identity === undefined) return;
    if (lastIdentity.current !== undefined && lastIdentity.current !== identity) {
      reset();
      handed.current.clear();
    }
    lastIdentity.current = identity;
  }, [identity, reset]);

  const subjectRef = useRef(subject);
  useEffect(() => {
    subjectRef.current = subject;
  }, [subject]);

  const ask = useCallback(async (text: string, from?: Subject) => {
    const q = text.trim();
    if (!q || pendingRef.current) return;
    const about = from ?? subjectRef.current;
    const prior = turnsRef.current.slice(-10).map((t) => ({ role: t.role, content: t.content.slice(0, 2000) || "…" }));
    const gen = generation.current;
    pendingRef.current = true;
    setTurns((ts) => [...ts, { role: "user", content: q, subject: about }]);
    setError(null);
    setPending(true);
    const ctrl = new AbortController();
    abort.current = ctrl;
    try {
      const res = await apiSend<ChatResult>(
        "POST",
        "/api/assistant/chat",
        { messages: [...prior, { role: "user", content: q.slice(0, 2000) }], context: wire(about) },
        { signal: ctrl.signal },
      );
      if (gen !== generation.current) return;
      setTurns((ts) => [...ts, { role: "assistant", content: res.answer, result: res }]);
      if (!openRef.current) setUnseen(true);
    } catch (e) {
      if (gen !== generation.current) return;
      // Drop the unanswered question so the history sent next time stays well-formed.
      setTurns((ts) => ts.slice(0, -1));
      if (!(e instanceof DOMException && e.name === "AbortError")) {
        setError({ message: e instanceof ApiError ? e.message : "Chưa nhận được trả lời.", retry: q });
      }
    } finally {
      if (gen === generation.current) {
        pendingRef.current = false;
        setPending(false);
        abort.current = null;
      }
    }
  }, []);

  const stop = useCallback(() => abort.current?.abort(), []);

  const openWith = useCallback(
    (question?: string, about?: Subject) => {
      setOpen(true);
      if (question) void ask(question, about);
    },
    [ask, setOpen],
  );

  const handoff = useCallback(
    (key: string, question: string) => {
      if (handed.current.has(key)) return;
      handed.current.add(key);
      void ask(question);
    },
    [ask],
  );

  const value = useMemo<Session>(
    () => ({ turns, pending, error, subject, setSubject, open, setOpen, unseen, ask, openWith, picking, setPicking, stop, reset, handoff }),
    [turns, pending, error, subject, open, setOpen, unseen, ask, openWith, picking, stop, reset, handoff],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Declares what the page is about while it is shown. */
export function useAssistantSubject(subject: Subject | null) {
  const { setSubject } = useAssistant();
  const key = subject ? JSON.stringify(subject) : "";
  useEffect(() => {
    if (!key) return;
    setSubject(JSON.parse(key) as Subject);
    return () => setSubject(null);
  }, [key, setSubject]);
}

/** The same, as an element for server-rendered pages. */
export function AssistantSubject(props: Subject) {
  useAssistantSubject(props);
  return null;
}

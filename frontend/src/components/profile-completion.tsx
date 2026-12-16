"use client";

import Link from "next/link";
import { useState } from "react";
import useSWR, { useSWRConfig } from "swr";

import { useAssistant } from "@/components/assistant/session";
import { useToast } from "@/components/toast";
import { Button, ButtonLink } from "@/components/ui";
import { apiSend } from "@/lib/api";
import { DISCIPLINE_LABEL } from "@/lib/format";

type Proposal = { field: "disciplines" | "desired_roles"; suggested: string[]; display?: string; kind: "fact" | "inferred"; evidence: string[] };
type Missing = { field: string; label: string; why: string; href: string };
type Data = { proposals: Proposal[]; pending_skill_suggestions: number; missing: Missing[] };

// Per account: on a shared browser one person's dismissals must not hide suggestions from the next person. The
// earlier key had no owner, so it cannot be attributed and is dropped.
const LEGACY_KEY = "conexus-profile-dismissed";
const dismissKey = (userId: string) => `conexus-profile-dismissed:${userId}`;

function readDismissed(userId: string): string[] {
  try {
    localStorage.removeItem(LEGACY_KEY);
    return JSON.parse(localStorage.getItem(dismissKey(userId)) ?? "[]");
  } catch {
    return [];
  }
}

function keyOf(p: Proposal) {
  return `${p.field}:${p.suggested.join(",")}`;
}

// Gaps whose place to act is the skills page itself: there the chip goes to that spot instead of reloading the page.
const ON_THIS_PAGE = "/me/skills";

/**
 * Profile values proposed from what the person already gave (entered fields, projects, GitHub and CV evidence),
 * each with its source. Applying is an ordinary profile update; dismissing is remembered in this browser, per account.
 * Closed at first: it is about the profile's other fields, and the skills page leads with the skills.
 * `onAddSkill` / `onAddProject`: where the "Kỹ năng" and "Bằng chứng kỹ năng" chips lead on the skills page.
 */
export function ProfileCompletion({ userId, publicHref, onAddSkill, onAddProject }: {
  userId: string;
  publicHref?: string;
  onAddSkill: () => void;
  onAddProject: () => void;
}) {
  const toast = useToast();
  const { mutate: mutateKey } = useSWRConfig();
  const { data, mutate } = useSWR<Data>("/api/me/profile/suggestions");
  const [dismissed, setDismissed] = useState<string[]>(() => readDismissed(userId));
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const assistant = useAssistant();
  const view = publicHref && <ButtonLink variant="secondary" size="sm" href={publicHref}>Xem hồ sơ</ButtonLink>;
  const proposals = data?.proposals.filter((p) => !dismissed.includes(keyOf(p))) ?? [];
  const missing = Boolean(data?.missing.length);
  const available = missing || proposals.length > 0;
  const here: Record<string, (() => void) | undefined> = { skills: onAddSkill, skill_evidence: onAddProject };

  async function apply(p: Proposal) {
    setBusy(keyOf(p));
    try {
      await apiSend("PATCH", "/api/me/profile", { [p.field]: p.suggested });
      toast("good", "Đã cập nhật hồ sơ.");
      await Promise.all([mutate(), mutateKey("/api/me/profile")]);
    } catch (e) {
      toast("bad", (e as Error).message);
    } finally {
      setBusy(null);
    }
  }
  function dismiss(p: Proposal) {
    const next = [...dismissed, keyOf(p)];
    setDismissed(next);
    try {
      localStorage.setItem(dismissKey(userId), JSON.stringify(next));
    } catch {
      /* storage unavailable: dismissal lasts for this page only */
    }
  }

  return (
    <>
      <div className="col-start-2 flex flex-wrap items-center gap-x-3 gap-y-1 sm:col-start-auto sm:flex-col sm:items-end">
        {!missing && view}
        {available && (
          <Button size="sm" variant={missing ? "primary" : "ghost"} aria-expanded={open} aria-controls="hoan-thien" onClick={() => setOpen(!open)}>
            {missing ? "Hoàn thiện hồ sơ" : `${proposals.length} đề xuất cho hồ sơ`}
          </Button>
        )}
      </div>
      {data && available && (
        <div id="hoan-thien" hidden={!open} className="col-span-full mt-2 border-t border-line pt-3 text-left">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium">{missing ? "Thông tin còn thiếu" : "Đề xuất từ hồ sơ"}</p>
            <button type="button" onClick={() => assistant.openWith("Hồ sơ của mình nên bổ sung gì?")} className="link text-[13px]">Hỏi trợ lý</button>
          </div>
          {data.missing.length > 0 && (
            <div className="mt-2">
              <ul className="mt-1.5 flex flex-wrap gap-1.5">
                {data.missing.map((m) => {
                  const go = m.href === ON_THIS_PAGE ? here[m.field] : undefined;
                  const chip = "inline-flex min-h-9 items-center rounded-full border border-line px-3 py-1 text-[13px] text-ink-2 hover:border-line-strong hover:text-ink";
                  return (
                    <li key={m.field}>
                      {go ? (
                        <button type="button" onClick={go} title={m.why} className={chip}>{m.label}</button>
                      ) : (
                        <Link href={m.href} title={m.why} className={chip}>{m.label}</Link>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          {proposals.length > 0 && (
            <ul className="mt-2 divide-y divide-line">
              {proposals.map((p) => (
                <li key={keyOf(p)} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start">
                  <div className="min-w-0 flex-1 text-sm">
                    <p>
                      <span className="text-ink-3">{p.field === "disciplines" ? "Lĩnh vực học" : "Vai trò mong muốn"}: </span>
                      <span className="font-medium text-ink">
                        {p.field === "disciplines" ? p.suggested.map((d) => DISCIPLINE_LABEL[d] ?? d).join(", ") : `thêm ${p.display}`}
                      </span>
                    </p>
                    <p className="text-[13px] text-ink-3">{p.kind === "fact" ? "Từ thông tin bạn đã nhập" : "Suy ra từ bằng chứng, cần bạn xác nhận"}: {p.evidence.join("; ")}</p>
                  </div>
                  <div className="flex shrink-0 gap-1.5">
                    <Button size="sm" variant="secondary" loading={busy === keyOf(p)} onClick={() => apply(p)}>Thêm vào hồ sơ</Button>
                    <Button size="sm" variant="ghost" onClick={() => dismiss(p)}>Bỏ qua</Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </>
  );
}

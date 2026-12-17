"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import useSWR, { useSWRConfig } from "swr";

import { useAssistant } from "@/components/assistant/session";
import { LoadFailed, useVisibleRead } from "@/components/load-failed";
import { Dialog } from "@/components/overlay";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui";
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
 * In a dialog: it is about the profile's other fields, and the skills page leads with the skills.
 * `onAddSkill` / `onAddProject`: where the "Kỹ năng" and "Bằng chứng kỹ năng" chips lead on the skills page.
 */
export function ProfileCompletion({ userId, onAddSkill, onAddProject }: {
  userId: string;
  onAddSkill: () => void;
  onAddProject: () => void;
}) {
  const toast = useToast();
  const { mutate: mutateKey } = useSWRConfig();
  const query = useSWR<Data>("/api/me/profile/suggestions");
  const { data, failed } = useVisibleRead(query);
  const { error, mutate } = query;
  const [dismissed, setDismissed] = useState<string[]>(() => readDismissed(userId));
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const assistant = useAssistant();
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

  if (failed) return <LoadFailed error={error} retry={() => mutate()} />;
  if (!data || !available) return null;
  return (
    <>
      <Button variant={missing ? "primary" : "secondary"} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {missing ? "Hoàn thiện hồ sơ" : `${proposals.length} đề xuất cho hồ sơ`}
      </Button>
      <Dialog open={open} onOpenChange={setOpen} title={missing ? "Hoàn thiện hồ sơ" : "Đề xuất cho hồ sơ"} scrollBody
        footer={<Button variant="ghost" onClick={() => { setOpen(false); assistant.openWith("Hồ sơ của mình nên bổ sung gì?"); }}>Hỏi trợ lý</Button>}>
        {data.missing.length > 0 && (
          <ul className="-mx-2 pb-3">
            {data.missing.map((m) => {
              const go = m.href === ON_THIS_PAGE ? here[m.field] : undefined;
              const row = "group flex w-full items-center gap-3 rounded-lg px-2 py-2.5 text-left hover:bg-surface-2";
              const body = (
                <>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-ink">{m.label}</span>
                    {m.why && <span className="block text-[13px] text-ink-3">{m.why}</span>}
                  </span>
                  <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-3 transition-transform group-hover:translate-x-0.5" />
                </>
              );
              return (
                <li key={m.field}>
                  {/* Closed first: while the dialog is open it keeps the focus the next step needs. */}
                  {go ? <button type="button" className={row} onClick={() => { setOpen(false); setTimeout(go, 160); }}>{body}</button> : <Link href={m.href} className={row}>{body}</Link>}
                </li>
              );
            })}
          </ul>
        )}
        {proposals.length > 0 && (
          <div className="pb-3">
            {missing && <p className="border-t border-line pt-4 text-sm font-medium">Đề xuất từ những gì bạn đã có</p>}
            <ul className="divide-y divide-line">
              {proposals.map((p) => (
                <li key={keyOf(p)} className="py-3 text-sm">
                  <p>
                    <span className="text-ink-3">{p.field === "disciplines" ? "Lĩnh vực học" : "Vai trò mong muốn"}: </span>
                    <span className="font-medium text-ink">{p.field === "disciplines" ? p.suggested.map((d) => DISCIPLINE_LABEL[d] ?? d).join(", ") : `thêm ${p.display}`}</span>
                  </p>
                  <p className="mt-0.5 text-[13px] text-ink-3">{p.kind === "fact" ? "Từ thông tin bạn đã nhập" : "Suy ra từ bằng chứng"}: {p.evidence.join("; ")}</p>
                  <div className="mt-2 flex gap-1.5">
                    <Button size="sm" variant="secondary" loading={busy === keyOf(p)} onClick={() => apply(p)}>Thêm vào hồ sơ</Button>
                    <Button size="sm" variant="ghost" onClick={() => dismiss(p)}>Bỏ qua</Button>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Dialog>
    </>
  );
}

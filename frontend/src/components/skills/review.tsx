"use client";

import { Check, EyeOff, X } from "lucide-react";
import { useMemo } from "react";

import { LoadFailed } from "@/components/load-failed";
import { Dialog, Tip } from "@/components/overlay";
import { Marked, namedIn, passage } from "@/components/skill-graph";
import { Button } from "@/components/ui";
import { SOURCE_LABEL } from "@/lib/format";
import type { Project } from "./projects";
import type { Evidence, SkillSummary } from "@/lib/types";

export type Suggestion = { s: SkillSummary; e: Evidence };

/**
 * Skills found in projects, a CV or GitHub, waiting for a decision. They are grouped by where they were found, so the
 * place is named once, and each skill stands with the one sentence that names it instead of the whole text.
 */
export function Review({ open, onOpenChange, items, projects, deciding, decide, error, retry }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: Suggestion[];
  projects: Project[];
  deciding: Set<string>;
  decide: (ids: string[], status: "confirmed" | "rejected" | "hidden") => void;
  error?: unknown;
  retry: () => unknown;
}) {
  const groups = useMemo(() => {
    const m = new Map<string, { title: string; source: string; list: Suggestion[] }>();
    for (const it of items) {
      const source = SOURCE_LABEL[it.e.source_type] ?? it.e.source_type;
      const title = projects.find((p) => p.id === it.e.project_id)?.title ?? source;
      const g = m.get(title) ?? { title, source, list: [] };
      g.list.push(it);
      m.set(title, g);
    }
    return [...m.values()];
  }, [items, projects]);
  const complete = items.length === 0 && !error;
  return (
    <Dialog
      open={open} onOpenChange={onOpenChange} wide scrollBody fallbackFocus="nang-luc" preferFallbackFocus={complete}
      title={error ? "Kỹ năng chờ bạn xác nhận" : complete ? "Đã xác nhận hết" : `${items.length} kỹ năng chờ bạn xác nhận`}
      description={items.length ? "Kỹ năng bạn bỏ qua sẽ không được dùng để gợi ý hay ghép đội." : undefined}
      footer={<Button variant={complete ? "primary" : "ghost"} onClick={() => onOpenChange(false)}>{complete ? "Xong" : "Để sau"}</Button>}
    >
      {error ? <LoadFailed error={error} retry={retry} /> : complete ? (
        <div className="flex flex-col items-center py-6 text-center">
          <span className="animate-pop grid size-14 place-items-center rounded-full bg-good-soft text-good"><Check aria-hidden className="size-7" /></span>
          <p className="mt-3 text-sm text-ink-2">Bản đồ kỹ năng đã được cập nhật.</p>
        </div>
      ) : (
        <div className="space-y-6 pb-3">
          {groups.map((g) => (
            <section key={g.title} aria-label={g.title}>
              <div className="flex items-center justify-between gap-3">
                <h3 className="min-w-0 text-[15px] font-semibold text-ink">{g.title}{g.title !== g.source && <span className="ml-2 text-[13px] font-normal text-ink-3">{g.source}</span>}</h3>
                {g.list.length > 1 && <Button size="sm" variant="ghost" optimistic aria-disabled={g.list.some(({ e }) => deciding.has(e.id)) || undefined}
                  onClick={() => { if (!g.list.some(({ e }) => deciding.has(e.id))) decide(g.list.map(({ e }) => e.id), "confirmed"); }}>Đúng cả {g.list.length}</Button>}
              </div>
              <ul className="mt-1 divide-y divide-line">
                {g.list.map(({ s, e }) => {
                  const names = [s.skill.name_vi, s.skill.name, e.matched];
                  const name = s.skill.name_vi ?? s.skill.name;
                  const project = projects.find((p) => p.id === e.project_id);
                  const line = e.excerpt && (passage(e.excerpt, names, [project?.title, project?.user_role]) ?? (project ? namedIn(names, project.title, project.user_role) : e.excerpt.slice(0, 200)));
                  const wait = deciding.has(e.id);
                  const icon = "grid size-9 place-items-center rounded-md text-ink-3 aria-disabled:opacity-50";
                  return (
                    <li key={e.id} aria-busy={wait || undefined} className="flex items-start gap-3 py-3">
                      <div className="min-w-0 flex-1 text-sm">
                        <p className="font-medium text-ink">{name}</p>
                        {line && <p className="mt-0.5 break-words leading-relaxed text-ink-3"><Marked text={line} names={names} /></p>}
                      </div>
                      <div className="flex shrink-0 items-center gap-0.5">
                        <Button size="sm" variant="secondary" optimistic aria-disabled={wait || undefined} onClick={() => decide([e.id], "confirmed")}><Check className="size-4 text-good" /> Đúng<span className="sr-only">, {name}</span></Button>
                        <Tip content="Giữ riêng, không hiện trên hồ sơ công khai"><button type="button" aria-disabled={wait || undefined} aria-label={`Ẩn ${name} khỏi hồ sơ công khai`} onClick={() => decide([e.id], "hidden")} className={`${icon} ml-1 hover:bg-surface-2 hover:text-ink`}><EyeOff className="size-4" /></button></Tip>
                        <Tip content="Không phải kỹ năng của mình"><button type="button" aria-disabled={wait || undefined} aria-label={`Bỏ qua ${name}`} onClick={() => decide([e.id], "rejected")} className={`${icon} hover:bg-bad-soft hover:text-bad`}><X className="size-4" /></button></Tip>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
    </Dialog>
  );
}

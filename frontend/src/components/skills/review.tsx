"use client";

import * as Popover from "@radix-ui/react-popover";
import { Check, X } from "lucide-react";
import type { ReactNode } from "react";

import { LoadFailed } from "@/components/load-failed";
import { Dialog, Tip } from "@/components/overlay";
import { Marked, namedIn, passage } from "@/components/skill-graph";
import { Button } from "@/components/ui";
import { SOURCE_LABEL } from "@/lib/format";
import type { Project } from "./projects";
import type { PendingSkillEvidence } from "@/lib/types";

function VisibilityChoice({ children, bulk, busy, choose }: {
  children: ReactNode;
  bulk?: boolean;
  busy: boolean;
  choose: (status: "confirmed" | "hidden") => void;
}) {
  return (
    <Popover.Root modal>
      <Popover.Trigger asChild>
        <Button size="sm" variant={bulk ? "ghost" : "secondary"} optimistic aria-disabled={busy || undefined}>
          {children}
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content aria-label="Quyền hiển thị bằng chứng" align="end" sideOffset={4} collisionPadding={12}
          className="z-[60] w-72 max-w-[calc(100vw-24px)] rounded-lg border border-line bg-surface p-2 text-sm text-ink shadow-pop">
          <div className="flex items-center justify-between gap-2 px-2">
            <p className="font-medium">Quyền hiển thị bằng chứng</p>
            <Popover.Close className="grid size-9 shrink-0 place-items-center rounded-md hover:bg-surface-2" aria-label="Đóng"><X className="size-4" /></Popover.Close>
          </div>
          <Popover.Close asChild>
            <Button size="sm" variant="ghost" className="w-full justify-start text-left" onClick={() => choose("confirmed")}>Hiển thị trên hồ sơ công khai</Button>
          </Popover.Close>
          <Popover.Close asChild>
            <Button size="sm" variant="ghost" className="w-full justify-start text-left" onClick={() => choose("hidden")}>Không hiển thị trên hồ sơ công khai</Button>
          </Popover.Close>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/**
 * Skills found in projects, a CV or GitHub, waiting for a decision. They are grouped by where they were found, so the
 * place is named once, and each skill stands with the one sentence that names it instead of the whole text.
 */
export function Review({ open, onOpenChange, items, projects, deciding, decide, error, retry }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: PendingSkillEvidence[];
  projects: Project[];
  deciding: Set<string>;
  decide: (ids: string[], status: "confirmed" | "rejected" | "hidden") => void;
  error?: unknown;
  retry: () => unknown;
}) {
  const groups = new Map<string, { title: string; source: string; list: PendingSkillEvidence[] }>();
  for (const item of items) {
    const { project_id, source_type } = item.evidence;
    const key = project_id ?? source_type;
    const source = SOURCE_LABEL[source_type] ?? source_type;
    const title = projects.find((p) => p.id === project_id)?.title ?? source;
    const group = groups.get(key) ?? { title, source, list: [] };
    group.list.push(item);
    groups.set(key, group);
  }
  const complete = items.length === 0 && !error;
  return (
    <Dialog
      open={open} onOpenChange={onOpenChange} wide scrollBody fallbackFocus="nang-luc" preferFallbackFocus={complete}
      title={error ? "Kỹ năng chờ bạn xác nhận" : complete ? "Đã xác nhận hết" : `${items.length} kỹ năng chờ bạn xác nhận`}
      description={items.length ? "Chọn bằng chứng đúng và quyết định có hiển thị trên hồ sơ công khai hay không." : undefined}
      footer={<Button variant={complete ? "primary" : "ghost"} onClick={() => onOpenChange(false)}>{complete ? "Xong" : "Để sau"}</Button>}
    >
      {error ? <LoadFailed error={error} retry={retry} /> : complete ? (
        <div className="flex flex-col items-center py-6 text-center">
          <span className="animate-pop grid size-14 place-items-center rounded-full bg-good-soft text-good"><Check aria-hidden className="size-7" /></span>
          <p className="mt-3 text-sm text-ink-2">Bản đồ kỹ năng đã được cập nhật.</p>
        </div>
      ) : (
        <div className="space-y-6 pb-3">
          {[...groups].map(([key, g]) => (
            <section key={key} aria-label={g.title}>
              <div className="flex items-center justify-between gap-3">
                <h3 className="min-w-0 text-[15px] font-semibold text-ink">{g.title}{g.title !== g.source && <span className="ml-2 text-[13px] font-normal text-ink-3">{g.source}</span>}</h3>
                {g.list.length > 1 && <VisibilityChoice bulk busy={g.list.some(({ evidence }) => deciding.has(evidence.id))}
                  choose={(status) => decide(g.list.map(({ evidence }) => evidence.id), status)}>Đúng cả {g.list.length}</VisibilityChoice>}
              </div>
              <ul className="mt-1 divide-y divide-line">
                {g.list.map(({ skill, evidence: e }) => {
                  const names = [skill.name_vi, skill.name, e.matched];
                  const name = skill.name_vi ?? skill.name;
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
                        <VisibilityChoice busy={wait} choose={(status) => decide([e.id], status)}>
                          <Check className="size-4 text-good" /> Đúng<span className="sr-only">, {name}</span>
                        </VisibilityChoice>
                        <Tip content="Từ chối bằng chứng"><button type="button" aria-disabled={wait || undefined} aria-label={`Từ chối ${name}`} onClick={() => decide([e.id], "rejected")} className={`${icon} hover:bg-bad-soft hover:text-bad`}><X className="size-4" /></button></Tip>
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

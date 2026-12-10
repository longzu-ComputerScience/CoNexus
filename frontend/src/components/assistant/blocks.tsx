"use client";

import { Check, Copy, Crown } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { CompetitionCard } from "@/components/competition-card";
import { type EligibilityData, EligibilityVerdict, VERDICT } from "@/components/eligibility-verdict";
import { useToast } from "@/components/toast";
import { Button, ButtonLink, KeyValue, Textarea } from "@/components/ui";
import { ApiError, apiSend } from "@/lib/api";
import { formatDate, MODE_LABEL, teamSize } from "@/lib/format";
import type { CompetitionCard as Card } from "@/lib/types";

type CompItem = Card & { eligibility?: string | null; eligibility_note?: string | null; reasons?: string[]; cautions?: string[] };
type TeamItem = { id: string; name: string; idea: string | null; members: number; max_members: number; role: string; reasons: string[] };
const LEADER = "Trưởng nhóm đảm nhận vai trò này";
type RoleCoverage = { key: string; role: string; coverage: number; gaps: string[] };

export type Block =
  | { type: "competitions"; items: CompItem[] }
  | ({ type: "eligibility"; slug: string; title: string } & EligibilityData)
  | { type: "profile_gaps"; items: { field: string; label: string; why: string; href: string }[] }
  | { type: "teams"; slug: string; items: TeamItem[] }
  | { type: "coverage"; team_id: string; team: string; members: number; max_members: number; overall_coverage: number; roles: RoleCoverage[]; topic?: { name: string } | null; owner_role?: string | null }
  | { type: "recruitment_draft"; team_id: string; team: string; open_slots: number; priorities: { role: string; skills: string[] }[]; template: string; base?: string | null }
  | { type: "competition_facts"; slug: string; title: string; organizer: string | null; deadline: string | null; mode: string; city: string | null; team_min: number | null; team_max: number | null; solo_allowed?: boolean; fee: string | null; prize: string | null; rounds: string[]; requirements: (string | null)[] };

export function Blocks({ blocks, answer }: { blocks: Block[]; answer: string | null }) {
  if (blocks.length === 0) return null;
  return (
    <div className="flex flex-col gap-4">
      {blocks.map((b, i) => (
        <BlockView key={`${b.type}-${i}`} b={b} answer={answer} />
      ))}
    </div>
  );
}

function BlockView({ b, answer }: { b: Block; answer: string | null }) {
  switch (b.type) {
    case "competitions":
      return (
        <ul className="grid gap-3 sm:grid-cols-2">
          {b.items.map((c) => (
            <li key={c.id}>
              <CompetitionCard c={c}>
                <MatchNotes c={c} />
              </CompetitionCard>
            </li>
          ))}
        </ul>
      );
    case "eligibility":
      return (
        <div className="rounded-lg border border-line p-4">
          <p className="mb-2 text-[13px] text-ink-3">
            Điều kiện tham gia ·{" "}
            <Link href={`/competitions/${b.slug}#eligibility`} className="link">{b.title}</Link>
          </p>
          <EligibilityVerdict e={b} sourcesHref={`/competitions/${b.slug}#sources`} />
        </div>
      );
    case "profile_gaps":
      return b.items.length === 0 ? null : (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {b.items.map((g) => (
            <li key={g.field} className="flex items-start justify-between gap-4 px-4 py-3 text-sm">
              <div>
                <p className="font-medium text-ink">{g.label}</p>
                <p className="mt-0.5 text-ink-3">{g.why}</p>
              </div>
              <ButtonLink href={g.href} variant="secondary" size="sm" className="shrink-0">Cập nhật</ButtonLink>
            </li>
          ))}
        </ul>
      );
    case "teams":
      return b.items.length === 0 ? null : (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {b.items.map((t) => (
            <li key={t.id} className="px-4 py-3 text-sm">
              <div className="flex items-baseline justify-between gap-3">
                <Link href={`/teams/${t.id}`} className="font-medium text-ink underline-offset-2 hover:underline">{t.name}</Link>
                <span className="tabular shrink-0 text-ink-3">{t.members}/{t.max_members} người</span>
              </div>
              <p className="mt-0.5 text-ink-2">Vai trò phù hợp: {t.role}</p>
              {t.reasons.length > 0 && <p className="mt-0.5 text-ink-3">{t.reasons.join(" · ")}</p>}
            </li>
          ))}
        </ul>
      );
    case "coverage":
      return <CoverageView b={b} />;
    case "competition_facts":
      return <FactsView b={b} />;
    case "recruitment_draft":
      return <RecruitmentDraft b={b} answer={answer} />;
    default:
      return null;
  }
}

function MatchNotes({ c }: { c: CompItem }) {
  const notes: { text: string; tone: string }[] = [];
  for (const r of c.reasons ?? []) notes.push({ text: r, tone: "text-ink-2" });
  if (c.eligibility === "eligible") notes.push({ text: VERDICT.eligible.short, tone: "text-good" });
  else if (c.eligibility === "unknown")
    notes.push({ text: c.eligibility_note ? `${VERDICT.unknown.short}: ${c.eligibility_note.charAt(0).toLowerCase()}${c.eligibility_note.slice(1)}` : VERDICT.unknown.short, tone: "text-accent" });
  for (const r of (c.cautions ?? []).filter((x) => x !== c.eligibility_note)) notes.push({ text: r, tone: "text-accent" });
  if (notes.length === 0) return null;
  return (
    <ul className="mt-3 space-y-0.5 text-[13px]">
      {notes.slice(0, 4).map((n) => (
        <li key={n.text} className={n.tone}>{n.text}</li>
      ))}
    </ul>
  );
}

function CoverageView({ b }: { b: Extract<Block, { type: "coverage" }> }) {
  return (
    <div className="rounded-lg border border-line p-4">
      <div className="flex items-baseline justify-between gap-3">
        <p className="font-medium text-ink">Độ phủ kỹ năng của {b.team}</p>
        <span className="tabular text-sm text-ink-3">{b.members}/{b.max_members} người</span>
      </div>
      {b.topic && <p className="mt-0.5 text-[13px] text-ink-3">Lĩnh vực: {b.topic.name}</p>}
      <ul className="mt-3 space-y-3">
        {b.roles.map((r) => (
          <li key={r.key} className="text-sm">
            <div className="flex items-baseline justify-between gap-3">
              <span className="flex min-w-0 items-center gap-1.5 text-ink">
                {r.key === b.owner_role && <Crown className="size-3.5 shrink-0 text-accent" aria-label={LEADER} role="img"><title>{LEADER}</title></Crown>}
                <span className="truncate">{r.role}</span>
              </span>
              <span className="tabular text-ink-3">{Math.round(r.coverage * 100)}%</span>
            </div>
            <div className="mt-1 h-1.5 rounded-full bg-surface-3" aria-hidden>
              <div className="h-full rounded-full bg-brand" style={{ width: `${Math.round(r.coverage * 100)}%` }} />
            </div>
            {r.gaps.length > 0 && <p className="mt-1 text-[13px] text-ink-3">Chưa đủ bằng chứng: {r.gaps.join(", ")}</p>}
          </li>
        ))}
      </ul>
      <p className="mt-3 text-[12.5px] text-ink-3">Tính từ mức bằng chứng kỹ năng của thành viên, không phải trình độ.</p>
      <ButtonLink href={`/teams/${b.team_id}`} variant="secondary" size="sm" className="mt-3">Mở công cụ ghép đội</ButtonLink>
    </div>
  );
}

function RecruitmentDraft({ b, answer }: { b: Extract<Block, { type: "recruitment_draft" }>; answer: string | null }) {
  const toast = useToast();
  const [text, setText] = useState((answer ?? b.template).slice(0, 1000));
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);

  async function save() {
    setSaving(true);
    try {
      await apiSend("PUT", `/api/teams/${b.team_id}/recruitment`, { text: text.trim(), base: b.base ?? null });
      toast("good", "Đã lưu mô tả tuyển thành viên.");
      setConfirming(false);
    } catch (e) {
      toast("bad", e instanceof ApiError ? e.message : "Chưa lưu được.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="rounded-lg border border-line p-4">
      <label htmlFor={`draft-${b.team_id}`} className="font-medium text-ink">Bản nháp tuyển thành viên cho {b.team}</label>
      <p className="mt-0.5 text-[13px] text-ink-3">Chỉ dựa trên vai trò và kỹ năng đội còn thiếu. Sửa trước khi lưu; nội dung chỉ hiển thị sau khi bạn lưu.</p>
      <Textarea id={`draft-${b.team_id}`} className="mt-3" rows={6} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {confirming ? (
          <>
            <Button size="sm" loading={saving} onClick={save}>Xác nhận lưu vào trang đội</Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>Huỷ</Button>
          </>
        ) : (
          <Button size="sm" onClick={() => setConfirming(true)} disabled={!text.trim()}>Lưu làm mô tả tuyển</Button>
        )}
        <Button
          size="sm"
          variant="secondary"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(text);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            } catch {
              toast("bad", "Không sao chép được.");
            }
          }}
        >
          {copied ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />} Sao chép
        </Button>
      </div>
    </div>
  );
}

function FactsView({ b }: { b: Extract<Block, { type: "competition_facts" }> }) {
  const unknown = "Chưa công bố";
  const rows: [string, string | null][] = [
    ["Hạn đăng ký", b.deadline ? formatDate(b.deadline) : null],
    ["Hình thức", [b.mode !== "unknown" && MODE_LABEL[b.mode], b.city].filter(Boolean).join(" · ") || null],
    ["Quy mô đội", teamSize(b.team_min, b.team_max, b.solo_allowed)],
    ["Lệ phí", b.fee],
    ["Giải thưởng", b.prize],
    ["Các vòng", b.rounds.length ? b.rounds.join(", ") : null],
    ["Đối tượng", b.requirements.filter(Boolean).join("; ") || null],
    ["Tổ chức", b.organizer],
  ];
  return (
    <div className="rounded-lg border border-line p-4">
      <Link href={`/competitions/${b.slug}`} className="link font-medium">{b.title}</Link>
      <dl className="mt-2 divide-y divide-line">
        {rows.map(([k, v]) => (
          <KeyValue key={k} label={k} muted={!v}>{v ?? unknown}</KeyValue>
        ))}
      </dl>
    </div>
  );
}

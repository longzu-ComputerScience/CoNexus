"use client";

import * as Slider from "@radix-ui/react-slider";
import clsx from "clsx";
import { Ban, Check, CircleHelp, Info, Plus, Sparkles, Undo2, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import useSWR from "swr";

import { failureShown, LoadFailed } from "@/components/load-failed";
import { Tip } from "@/components/overlay";
import { useToast } from "@/components/toast";
import { Button, EmptyState, Note, Panel, SectionTitle, Skeleton } from "@/components/ui";
import { apiSend } from "@/lib/api";
import { SUPPORT_LABEL } from "@/lib/format";
import type { TeamView } from "@/lib/types";
import { IMPORTANCE_LABEL } from "./roles-editor";

type Weights = { coverage: number; role_fit: number; reciprocity: number; availability: number };
type Person = { user_id: string; handle: string; display_name: string; major: string | null; eligibility: string; student_verified: boolean; weekly_hours: number | null; availability: string | null };
type Candidate = Person & { best_role: string; best_role_key: string; role_fit: number; preference: number; objective_gain: number; coverage_gain: number; skill_gains: { skill_id: number; name: string; gain: number }[] };
type State = {
  team: { id: string; name: string; max_members: number; open_slots: number; k: number; is_owner: boolean };
  roles: { key: string; title: string; slots: number; role_key: string | null; skills: { skill_id: number; name: string; weight: number }[] }[];
  requirements: { skill_id: number; name: string; weight: number }[];
  members: (Person & { role_key: string | null })[];
  member_credits: { user_id: string; credits: Record<string, number> }[];
  coverage: { overall: number; per_skill: Record<string, number> };
  candidates: Candidate[];
  candidate_credits: { user_id: string; credits: Record<string, number> }[];
  pool_excluded: Record<string, number>;
  weights: Weights & { unknown_penalty: number };
};
type Config = {
  status: string; method: string; runtime_ms: number; note: string | null;
  before: Record<string, number>; after: Record<string, number>;
  per_skill: { skill_id: number; name: string; weight: number; before: number; after: number }[];
  added: { user_id: string; name: string; role: string; role_key: string; role_fit: number; preference: number; availability: number | null; eligibility: string;
    skills_brought: { skill_id: number; name: string; credit: number; evidence: { strength: string | null; indirect?: boolean } }[]; skills_missing_for_role: string[] }[];
  remaining_gaps: { skill_id: number; name: string; coverage: number; weight: number }[];
  unknowns: string[];
  tradeoff?: { stronger: string[]; weaker: string[]; objective_delta: number };
};
type EvalResult = { configuration: Config; team_eligibility: { status: string; rules: { kind: string; status: string; message: string }[] }; over_capacity: string[] };

const WEIGHT_TO_IMP: Record<number, string> = { 3: "critical", 2: "important", 1: "nice" };
const IMP_TO_WEIGHT: Record<string, number> = { critical: 3, important: 2, nice: 1, ignore: 0 };
const BIN_LABEL = ["Chưa có", "Tự khai báo", "Được nhắc đến", "Có trong dự án", "Đã sử dụng", "Có minh chứng"];

function bin(v: number): number {
  if (v <= 0.01) return 0;
  if (v < 0.4) return 1;
  if (v < 0.5) return 2;
  if (v < 0.7) return 3;
  if (v < 0.9) return 4;
  return 5;
}
const pct = (v: number) => `${Math.round(v * 100)}%`;

export function Composer({ team, onInvited }: { team: TeamView; onInvited: () => void }) {
  const toast = useToast();
  const { data: state, error, mutate } = useSWR<State>(`/api/teams/${team.id}/composer`);
  const [scenario, setScenario] = useState<string[]>([]);
  const [assign, setAssign] = useState<Record<string, string>>({});
  const [excluded, setExcluded] = useState<string[]>([]);
  const [weightOverride, setWeights] = useState<Weights | null>(null);
  const defaults = state?.weights;
  const weights = useMemo<Weights | null>(
    () => weightOverride ?? (defaults ? { coverage: defaults.coverage, role_fit: defaults.role_fit, reciprocity: defaults.reciprocity, availability: defaults.availability } : null),
    [weightOverride, defaults],
  );
  const [importance, setImportance] = useState<Record<number, string>>({});
  const [result, setResult] = useState<EvalResult | null>(null);
  const [evaluating, setEvaluating] = useState(false);
  const [configs, setConfigs] = useState<Config[] | null>(null);
  // What the suggestions were computed for: once weights, role importance or exclusions change, they no longer
  // answer the current question and must not be presented as if they did.
  const [configsFor, setConfigsFor] = useState("");
  const optimizeRun = useRef(0);
  const [optimizing, setOptimizing] = useState(false);
  const [view, setView] = useState<"bars" | "matrix">("bars");
  const abort = useRef<AbortController | null>(null);


  // A changed importance applies to every role that already requires the skill.
  const roleWeights = useMemo(() => {
    const out: Record<string, Record<number, number>> = {};
    if (!state) return out;
    for (const [sid, imp] of Object.entries(importance)) {
      for (const r of state.roles) {
        if (r.skills.some((s) => s.skill_id === Number(sid))) {
          out[r.key] = { ...(out[r.key] ?? {}), [Number(sid)]: IMP_TO_WEIGHT[imp] };
        }
      }
    }
    return out;
  }, [importance, state]);

  const evaluate = useCallback(async () => {
    if (!state) return;
    abort.current?.abort();
    const ctl = new AbortController();
    abort.current = ctl;
    setEvaluating(true);
    try {
      const r = await apiSend<EvalResult>("POST", `/api/teams/${team.id}/composer/evaluate`, {
        candidate_ids: scenario, assignments: assign, weights, role_weights: roleWeights,
      }, { signal: ctl.signal });
      if (!ctl.signal.aborted) setResult(r);
    } catch (e) {
      if ((e as Error).name !== "AbortError") toast("bad", (e as Error).message);
    } finally {
      if (abort.current === ctl) setEvaluating(false);
    }
  }, [state, scenario, assign, weights, roleWeights, team.id, toast]);

  useEffect(() => {
    if (!state || !weights) return;
    const t = setTimeout(evaluate, 250);
    return () => clearTimeout(t);
  }, [evaluate, state, weights]);

  const optimizeKey = JSON.stringify([weights, roleWeights, [...excluded].sort()]);
  const configsStale = configs !== null && configsFor !== optimizeKey;

  async function optimize() {
    const run = ++optimizeRun.current;
    const key = optimizeKey;
    setOptimizing(true);
    try {
      const r = await apiSend<{ configurations: Config[]; status: string; message: string | null }>("POST", `/api/teams/${team.id}/composer/optimize`, {
        weights, role_weights: roleWeights, exclude: excluded, alternatives: 3,
      });
      if (run !== optimizeRun.current) return; // a newer run was started; its answer wins
      setConfigs(r.configurations);
      setConfigsFor(key);
      if (r.message) toast(r.configurations.length ? "good" : "bad", r.message);
    } catch (e) {
      toast("bad", (e as Error).message);
    } finally {
      if (run === optimizeRun.current) setOptimizing(false);
    }
  }

  async function invite() {
    if (!state) return;
    try {
      const isUuid = (k: string) => /^[0-9a-f-]{36}$/.test(k);
      const added = result?.configuration.added ?? [];
      const r = await apiSend<{ results: { user_id: string; ok: boolean; message?: string }[] }>("POST", `/api/teams/${team.id}/invitations`, {
        invites: scenario.map((uid) => {
          const roleTitle = added.find((a) => a.user_id === uid)?.role;
          const key = assign[uid] ?? state.roles.find((x) => x.title === roleTitle)?.key;
          return { user_id: uid, role_id: key && isUuid(key) ? key : null };
        }),
      });
      const ok = r.results.filter((x) => x.ok).length;
      const failed = r.results.filter((x) => !x.ok);
      toast(failed.length ? "bad" : "good", `Đã gửi ${ok} lời mời.${failed.length ? ` ${failed.length} không gửi được: ${failed[0].message}` : ""}`);
      setScenario([]);
      setAssign({});
      onInvited();
      mutate();
    } catch (e) {
      toast("bad", (e as Error).message);
    }
  }

  // A refresh that fails for a passing reason keeps the candidates on screen; with nothing loaded yet, or when the
  // server refuses (the person left the team, the session ended), say why instead.
  if (failureShown(error, Boolean(state))) return <LoadFailed error={error} retry={() => mutate()} />;
  if (!state || !weights) return <Skeleton className="h-[480px]" />;
  if (state.requirements.length === 0) {
    return <EmptyState title="Đội chưa có vai trò hoặc kỹ năng cần tuyển">Trưởng nhóm hãy thêm vai trò ở tab Tổng quan để Team Composer có thể so khớp ứng viên.</EmptyState>;
  }

  const cfg = result?.configuration;
  const byId = Object.fromEntries(state.candidates.map((c) => [c.user_id, c]));
  const credits = Object.fromEntries([...state.member_credits, ...state.candidate_credits].map((m) => [m.user_id, m.credits]));
  const capacityLeft = state.team.open_slots - scenario.length;
  const sortedSkills = [...(cfg?.per_skill ?? state.requirements.map((r) => ({ skill_id: r.skill_id, name: r.name, weight: r.weight, before: state.coverage.per_skill[r.skill_id] ?? 0, after: state.coverage.per_skill[r.skill_id] ?? 0 })))]
    .sort((a, b) => b.weight - a.weight || a.name.localeCompare(b.name, "vi"));

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
      <div className="min-w-0 space-y-6">
        <Panel className="p-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <Stat label="Độ bao phủ kỹ năng" before={cfg?.before.coverage ?? state.coverage.overall} after={cfg?.after.coverage ?? state.coverage.overall} />
            <div>
              <p className="text-[13px] text-ink-3">Phương án đang xét</p>
              <p className="mt-0.5 text-[22px] font-semibold tabular">{scenario.length} <span className="text-[15px] font-normal text-ink-3">/ {state.team.open_slots} chỗ trống</span></p>
            </div>
            <div>
              <p className="text-[13px] text-ink-3">Còn chưa rõ</p>
              <p className="mt-0.5 text-sm">{cfg?.unknowns.length ? cfg.unknowns.join(", ") : <span className="text-ink-3">Không</span>}</p>
            </div>
          </div>
          <details className="mt-3 text-[13px] text-ink-3">
            <summary className="cursor-pointer select-none text-ink-2"><Info className="mr-1 inline size-3.5" />Cách tính</summary>
            <p className="mt-1.5 leading-relaxed">
              Với mỗi kỹ năng cần có, CoNexus lấy bằng chứng mạnh nhất trong đội: tự khai báo ≈ 35%, được nhắc đến ≈ 45%, có trong dự án ≈ 55%,
              đã sử dụng ≈ 80%, có minh chứng ≈ 95%; kỹ năng gần (ví dụ PyTorch cho Học sâu) được tính một phần. Độ bao phủ là trung bình có
              trọng số theo mức Bắt buộc ×3, Quan trọng ×2, Nên có ×1. Đây là mức độ đội có bằng chứng cho các kỹ năng, không phải điểm năng lực hay khả năng đạt giải.
            </p>
          </details>
        </Panel>

        <section aria-labelledby="coverage">
          <SectionTitle id="coverage" action={
            <div className="flex shrink-0 whitespace-nowrap rounded-md border border-line p-0.5 text-[13px]" role="group" aria-label="Kiểu biểu đồ">
              <button aria-pressed={view === "bars"} onClick={() => setView("bars")} className={clsx("rounded px-2.5 py-1", view === "bars" ? "bg-surface-2 font-medium" : "text-ink-3")}>Theo kỹ năng</button>
              <button aria-pressed={view === "matrix"} onClick={() => setView("matrix")} className={clsx("rounded px-2.5 py-1", view === "matrix" ? "bg-surface-2 font-medium" : "text-ink-3")}>Ma trận thành viên</button>
            </div>
          }>
            Đội đang thiếu gì {evaluating && <span className="ml-2 text-[12px] font-normal text-ink-3">đang tính…</span>}
          </SectionTitle>
          {view === "bars" ? (
            <CoverageBars rows={sortedSkills} importance={importance} setImportance={setImportance} credits={credits} people={[...state.members, ...scenario.map((id) => byId[id]).filter(Boolean)]} />
          ) : (
            <Matrix rows={sortedSkills} members={state.members} scenario={scenario.map((id) => byId[id]).filter(Boolean)} credits={credits} />
          )}
        </section>

        {cfg && cfg.added.length > 0 && <Explanation cfg={cfg} eligibility={result!.team_eligibility} overCapacity={result!.over_capacity} />}

        {configs && (
          <section aria-labelledby="alts">
            <SectionTitle id="alts">Phương án gợi ý</SectionTitle>
            {configsStale && (
              <Note tone="warn" className="mb-3" action={<Button size="sm" variant="secondary" loading={optimizing} onClick={optimize}>Tính lại</Button>}>
                Trọng số hoặc danh sách loại trừ đã thay đổi sau lần gợi ý này. Các phương án bên dưới tính theo cấu hình cũ.
              </Note>
            )}
            {configs.length === 0 ? <p className="text-sm text-ink-3">Không tìm được phương án nào với các ràng buộc hiện tại.</p> : (
              <ul className={clsx("grid gap-3 lg:grid-cols-3", configsStale && "opacity-60")}>
                {configs.map((c, i) => (
                  <li key={i} className="flex flex-col rounded-lg border border-line bg-surface p-4">
                    <p className="text-[13px] text-ink-3">Phương án {i + 1}{i === 0 && c.status === "optimal" ? " · tối ưu theo mục tiêu" : ""}</p>
                    <p className="mt-1 text-sm font-medium">{c.added.map((a) => a.name).join(", ") || "Không thêm ai"}</p>
                    <p className="mt-1 text-[13px] tabular text-ink-2">Bao phủ {pct(c.before.coverage)} → <strong>{pct(c.after.coverage)}</strong></p>
                    {c.tradeoff && (
                      <p className="mt-1 text-[13px] text-ink-3">
                        {c.tradeoff.stronger.length > 0 && <>Mạnh hơn ở {c.tradeoff.stronger.join(", ")}. </>}
                        {c.tradeoff.weaker.length > 0 && <>Yếu hơn ở {c.tradeoff.weaker.join(", ")}.</>}
                      </p>
                    )}
                    <ul className="mt-2 space-y-0.5 text-[13px] text-ink-2">
                      {c.added.map((a) => <li key={a.user_id}>{a.name} → {a.role}</li>)}
                    </ul>
                    <div className="mt-auto pt-3">
                      <Button size="sm" variant="secondary" onClick={() => { setScenario(c.added.map((a) => a.user_id)); setAssign(Object.fromEntries(c.added.map((a) => [a.user_id, a.role_key]))); }}>Xem phương án này</Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>

      <aside className="space-y-4">
        <Panel className="p-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[15px] font-semibold">Phương án của bạn</h3>
            {scenario.length > 0 && <button className="text-[13px] text-ink-3 hover:text-ink" onClick={() => { setScenario([]); setAssign({}); }}><Undo2 className="mr-1 inline size-3.5" />Xóa</button>}
          </div>
          {scenario.length === 0 ? (
            <p className="mt-2 text-[13px] text-ink-3">Thêm ứng viên từ danh sách bên dưới, hoặc để CoNexus gợi ý. Ứng viên chỉ vào đội khi họ chấp nhận lời mời.</p>
          ) : (
            <ul className="mt-2 space-y-2">
              {scenario.map((id) => {
                const c = byId[id];
                if (!c) return null;
                return (
                  <li key={id} className="flex items-center gap-2 text-sm">
                    <span className="min-w-0 flex-1 truncate">{c.display_name}</span>
                    <select aria-label={`Vai trò cho ${c.display_name}`} className="h-8 max-w-36 rounded-md border border-line bg-surface px-1.5 text-[12px]" value={assign[id] ?? ""} onChange={(e) => setAssign({ ...assign, [id]: e.target.value })}>
                      <option value="">Tự chọn vai trò</option>
                      {state.roles.map((r) => <option key={r.key} value={r.key}>{r.title}</option>)}
                    </select>
                    <button aria-label={`Bỏ ${c.display_name}`} className="rounded p-1 text-ink-3 hover:text-ink" onClick={() => setScenario(scenario.filter((x) => x !== id))}><X className="size-4" /></button>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="mt-3 flex flex-col gap-2">
            <Button onClick={optimize} loading={optimizing} variant="secondary"><Sparkles className="size-4" /> Gợi ý phương án</Button>
            {state.team.is_owner && scenario.length > 0 && <Button onClick={invite}>Gửi lời mời ({scenario.length})</Button>}
            {!state.team.is_owner && scenario.length > 0 && <p className="text-[12px] text-ink-3">Chỉ trưởng nhóm gửi được lời mời.</p>}
          </div>
        </Panel>

        <WeightsPanel weights={weights} setWeights={setWeights} />

        <Panel className="p-4">
          <h3 className="text-[15px] font-semibold">Ứng viên phù hợp</h3>
          <p className="mt-0.5 text-[12px] text-ink-3">Xếp theo mức bổ sung cho đội hiện tại. Chỉ gồm người đã đồng ý hiển thị trong danh sách tìm đội.</p>
          {state.candidates.length === 0 ? (
            <p className="mt-3 text-[13px] text-ink-3">Chưa có ai trong danh sách tìm đội của cuộc thi. Chia sẻ trang tuyển thành viên để nhiều người biết hơn.</p>
          ) : (
            <ul className="mt-3 divide-y divide-line">
              {state.candidates.filter((c) => !excluded.includes(c.user_id)).map((c) => {
                const inScenario = scenario.includes(c.user_id);
                return (
                  <li key={c.user_id} className="py-2.5">
                    <div className="flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm">
                          <Link href={`/u/${c.handle}`} className="font-medium hover:underline" target="_blank">{c.display_name}</Link>
                          {c.eligibility === "unknown" && <Tip content="Chưa đủ thông tin để kết luận về điều kiện tham gia"><CircleHelp className="ml-1 inline size-3.5 text-accent" aria-label="Chưa đủ thông tin về điều kiện" /></Tip>}
                        </p>
                        <p className="text-[12px] text-ink-3">{c.major ?? "—"} · hợp vai trò {c.best_role}</p>
                        {c.skill_gains.length > 0 && (
                          <p className="mt-1 flex flex-wrap gap-1">
                            {c.skill_gains.sort((a, b) => b.gain - a.gain).slice(0, 4).map((g) => <span key={g.skill_id} className="rounded-sm bg-brand-soft px-1.5 py-0.5 text-[11px] text-brand-ink">+ {g.name}</span>)}
                          </p>
                        )}
                      </div>
                      <div className="flex shrink-0 gap-1">
                        <button
                          aria-label={inScenario ? `Bỏ ${c.display_name} khỏi phương án` : `Thêm ${c.display_name} vào phương án`}
                          disabled={!inScenario && capacityLeft <= 0}
                          onClick={() => setScenario(inScenario ? scenario.filter((x) => x !== c.user_id) : [...scenario, c.user_id])}
                          className={clsx("grid size-8 place-items-center rounded-md border transition-colors disabled:opacity-40", inScenario ? "border-brand bg-brand text-white" : "border-line-strong hover:bg-surface-2")}
                        >
                          {inScenario ? <Check className="size-4" /> : <Plus className="size-4" />}
                        </button>
                        <button aria-label={`Loại ${c.display_name} khỏi gợi ý tự động`} onClick={() => { setExcluded([...excluded, c.user_id]); setScenario(scenario.filter((x) => x !== c.user_id)); }} className="grid size-8 place-items-center rounded-md text-ink-3 hover:bg-surface-2 hover:text-ink">
                          <Ban className="size-3.5" />
                        </button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {excluded.length > 0 && <button className="mt-2 text-[12px] text-ink-3 underline" onClick={() => setExcluded([])}>Hiện lại {excluded.length} người đã loại</button>}
          <PoolNote excluded={state.pool_excluded} />
        </Panel>
      </aside>
    </div>
  );
}

function Stat({ label, before, after }: { label: string; before: number; after: number }) {
  const delta = after - before;
  return (
    <div>
      <p className="text-[13px] text-ink-3">{label}</p>
      <p className="mt-0.5 text-[22px] font-semibold tabular">
        {pct(after)}
        {Math.abs(delta) >= 0.005 && <span className="ml-2 text-[14px] font-medium text-brand-ink">{delta > 0 ? "+" : ""}{Math.round(delta * 100)} điểm</span>}
      </p>
      <p className="text-[12px] text-ink-3">Đội hiện tại: {pct(before)}</p>
    </div>
  );
}

function CoverageBars({ rows, importance, setImportance, credits, people }: {
  rows: { skill_id: number; name: string; weight: number; before: number; after: number }[];
  importance: Record<number, string>;
  setImportance: (v: Record<number, string>) => void;
  credits: Record<string, Record<string, number>>;
  people: { user_id: string; display_name: string }[];
}) {
  return (
    <Panel className="p-4">
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-ink-3" aria-hidden>
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-4 rounded-sm" style={{ background: "var(--ev-3)" }} />Sau khi thêm phương án</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-3 w-0.5" style={{ background: "var(--viz-reference)" }} />Đội hiện tại</span>
      </div>
      <table className="w-full border-separate border-spacing-y-1.5 text-sm">
        <caption className="sr-only">Độ bao phủ từng kỹ năng: đội hiện tại và sau khi thêm phương án</caption>
        <thead className="sr-only"><tr><th>Kỹ năng</th><th>Mức cần</th><th>Đội hiện tại</th><th>Sau phương án</th></tr></thead>
        <tbody>
          {rows.map((r) => {
            const imp = importance[r.skill_id] ?? WEIGHT_TO_IMP[r.weight] ?? "important";
            const providers = people.map((p) => ({ name: p.display_name, v: credits[p.user_id]?.[String(r.skill_id)] ?? 0 })).filter((p) => p.v > 0.01).sort((a, b) => b.v - a.v).slice(0, 3);
            return (
              <tr key={r.skill_id}>
                <th scope="row" className="w-[38%] pr-3 text-left align-middle font-normal">
                  <span className="block truncate text-[13px] text-ink">{r.name}</span>
                  <select aria-label={`Mức cần ${r.name}`} value={imp} onChange={(e) => setImportance({ ...importance, [r.skill_id]: e.target.value })} className="bg-transparent text-[11px] text-ink-3 hover:text-ink">
                    {Object.entries(IMPORTANCE_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    <option value="ignore">Bỏ qua</option>
                  </select>
                </th>
                <td className="sr-only">{pct(r.before)}</td>
                <td className="align-middle">
                  <Tip content={
                    <span>
                      <strong>{r.name}</strong>: {pct(r.before)} → {pct(r.after)}<br />
                      {providers.length ? providers.map((p) => `${p.name}: ${BIN_LABEL[bin(p.v)].toLowerCase()}`).join(" · ") : "Chưa ai trong đội có bằng chứng"}
                    </span>
                  }>
                    <div className="flex items-center gap-2" tabIndex={0} aria-label={`${r.name}: hiện tại ${pct(r.before)}, sau phương án ${pct(r.after)}`}>
                      <div className="relative h-[10px] flex-1 rounded-r-[4px] bg-surface-2">
                        <div className="absolute inset-y-0 left-0 rounded-r-[4px] transition-[width] duration-300 ease-out" style={{ width: `${r.after * 100}%`, background: "var(--ev-3)" }} />
                        <div className="absolute -inset-y-[3px] w-0.5" style={{ left: `calc(${r.before * 100}% - 1px)`, background: "var(--viz-reference)" }} />
                      </div>
                      <span className="w-[4.5rem] shrink-0 text-right text-[12px] tabular text-ink-2">
                        {pct(r.after)}{r.after - r.before >= 0.01 && <span className="text-brand-ink"> +{Math.round((r.after - r.before) * 100)}</span>}
                      </span>
                    </div>
                  </Tip>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Panel>
  );
}

function Matrix({ rows, members, scenario, credits }: {
  rows: { skill_id: number; name: string; weight: number }[];
  members: Person[];
  scenario: Person[];
  credits: Record<string, Record<string, number>>;
}) {
  const cols = [...members.map((m) => ({ p: m, sim: false })), ...scenario.map((m) => ({ p: m, sim: true }))];
  return (
    <Panel className="overflow-x-auto p-4">
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-ink-3">
        {BIN_LABEL.map((l, i) => (
          <span key={l} className="inline-flex items-center gap-1.5"><span className="size-3 rounded-sm border border-line" style={{ background: i ? `var(--ev-${i})` : "var(--ev-none)" }} />{l}</span>
        ))}
      </div>
      <table className="text-[12px]">
        <caption className="sr-only">Ma trận kỹ năng cần có theo từng thành viên và ứng viên trong phương án</caption>
        <thead>
          <tr>
            <th scope="col" className="sticky left-0 bg-surface pr-3 text-left font-medium text-ink-3">Kỹ năng</th>
            {cols.map(({ p, sim }) => (
              <th key={p.user_id} scope="col" className="max-w-24 px-1 pb-2 align-bottom font-medium">
                <span className={clsx("block truncate", sim ? "text-brand-ink" : "text-ink")} title={p.display_name}>{p.display_name.split(" ").slice(-1)[0]}</span>
                {sim && <span className="block text-[10px] font-normal text-ink-3">mô phỏng</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.skill_id}>
              <th scope="row" className="sticky left-0 max-w-48 truncate bg-surface py-0.5 pr-3 text-left font-normal text-ink">{r.name}</th>
              {cols.map(({ p }) => {
                const v = credits[p.user_id]?.[String(r.skill_id)] ?? 0;
                const b = bin(v);
                return (
                  <td key={p.user_id} className="p-[1px]">
                    <div className="h-7 w-12 rounded-sm" style={{ background: b ? `var(--ev-${b})` : "var(--ev-none)" }} title={`${p.display_name} · ${r.name}: ${BIN_LABEL[b]}`}>
                      <span className="sr-only">{BIN_LABEL[b]}</span>
                    </div>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  );
}

function Explanation({ cfg, eligibility, overCapacity }: { cfg: Config; eligibility: EvalResult["team_eligibility"]; overCapacity: string[] }) {
  return (
    <section aria-labelledby="why">
      <SectionTitle id="why">Vì sao phương án này</SectionTitle>
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel className="p-4">
          <ul className="space-y-3">
            {cfg.added.map((a) => (
              <li key={a.user_id} className="text-sm">
                <p><span className="font-medium">{a.name}</span> <span className="text-ink-3">→ {a.role}</span></p>
                {a.skills_brought.length > 0 && (
                  <p className="mt-0.5 text-[13px] text-ink-2">Bổ sung: {a.skills_brought.map((s) => `${s.name} (${s.evidence.strength ? SUPPORT_LABEL[s.evidence.strength]?.toLowerCase() : "liên quan"}${s.evidence.indirect ? ", gián tiếp" : ""})`).join(", ")}</p>
                )}
                {a.skills_missing_for_role.length > 0 && <p className="text-[13px] text-ink-3">Chưa có bằng chứng cho: {a.skills_missing_for_role.join(", ")}</p>}
                <p className="text-[12px] text-ink-3">
                  {a.availability === null ? "Chưa rõ lịch rảnh" : `Lịch rảnh trùng với đội: ${pct(a.availability)}`}
                  {a.preference >= 0.75 ? " · vai trò đúng mong muốn" : a.preference < 0.4 ? " · vai trò khác với mong muốn của họ" : ""}
                </p>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel className="p-4 text-sm">
          <p className="font-medium">Ràng buộc</p>
          <ul className="mt-2 space-y-1.5 text-[13px]">
            {eligibility.rules.map((r, i) => (
              <li key={i} className="flex gap-2">
                {r.status === "met" ? <Check className="mt-0.5 size-3.5 shrink-0 text-good" /> : r.status === "not_met" ? <X className="mt-0.5 size-3.5 shrink-0 text-bad" /> : <CircleHelp className="mt-0.5 size-3.5 shrink-0 text-accent" />}
                <span>{r.message}</span>
              </li>
            ))}
            {overCapacity.map((t) => <li key={t} className="flex gap-2 text-bad"><X className="mt-0.5 size-3.5" />Vai trò {t} vượt số người cần tuyển.</li>)}
          </ul>
          {cfg.remaining_gaps.length > 0 && (
            <>
              <p className="mt-4 font-medium">Vẫn còn thiếu</p>
              <p className="mt-1 text-[13px] text-ink-2">{cfg.remaining_gaps.map((g) => g.name).join(", ")}</p>
            </>
          )}
          <p className="mt-4 text-[12px] text-ink-3">Gợi ý dựa trên bằng chứng kỹ năng và lựa chọn của mỗi người, không dự đoán khả năng phối hợp hay đạt giải.</p>
        </Panel>
      </div>
    </section>
  );
}

const WEIGHT_LABEL: Record<keyof Weights, string> = {
  coverage: "Bao phủ kỹ năng của cả đội", role_fit: "Phù hợp vai trò", reciprocity: "Đúng mong muốn của ứng viên", availability: "Trùng lịch rảnh",
};

function WeightsPanel({ weights, setWeights }: { weights: Weights; setWeights: (w: Weights) => void }) {
  return (
    <Panel className="p-4">
      <details>
        <summary className="cursor-pointer select-none text-[15px] font-semibold">Ưu tiên khi gợi ý</summary>
        <div className="mt-3 space-y-4">
          {(Object.keys(WEIGHT_LABEL) as (keyof Weights)[]).map((k) => (
            <div key={k}>
              <div className="flex justify-between text-[13px]"><span id={`w-${k}`}>{WEIGHT_LABEL[k]}</span><span className="tabular text-ink-3">{Math.round(weights[k] * 100)}</span></div>
              <Slider.Root className="relative mt-2 flex h-5 touch-none select-none items-center" value={[weights[k]]} max={1} step={0.05} onValueChange={([v]) => setWeights({ ...weights, [k]: v })} aria-labelledby={`w-${k}`}>
                <Slider.Track className="relative h-1 grow rounded-full bg-surface-3"><Slider.Range className="absolute h-full rounded-full bg-brand" /></Slider.Track>
                <Slider.Thumb className="block size-4 rounded-full border-2 border-brand bg-surface focus-visible:outline-2" aria-label={WEIGHT_LABEL[k]} />
              </Slider.Root>
            </div>
          ))}
          <p className="text-[12px] text-ink-3">Các mức được chuẩn hóa về tổng 100.</p>
        </div>
      </details>
    </Panel>
  );
}

function PoolNote({ excluded }: { excluded: Record<string, number> }) {
  const parts = [
    excluded.in_team && `${excluded.in_team} người đã có đội`,
    excluded.ineligible && `${excluded.ineligible} người không đáp ứng điều kiện`,
    excluded.cross_university && `${excluded.cross_university} người khác trường (thể lệ yêu cầu cùng trường)`,
    excluded.blocked && `${excluded.blocked} người bị chặn`,
  ].filter(Boolean);
  if (!parts.length) return null;
  return <p className="mt-3 border-t border-line pt-2 text-[12px] text-ink-3">Không hiển thị: {parts.join(", ")}.</p>;
}


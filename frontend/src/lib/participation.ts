import type { CompetitionDetail } from "./types";

export function normalizeRequirement(value: string) {
  return value.normalize("NFC").trim().replace(/\s+/gu, " ").replace(/[.]$/u, "");
}

function describeRule(r: CompetitionDetail["eligibility_rules"][number]): string {
  const p = r.params as Record<string, unknown>;
  switch (r.kind) {
    case "student_status": {
      const levels = (p.levels as string[]) ?? [];
      return levels.includes("high_school") ? "Học sinh, sinh viên" : levels.includes("graduate") ? "Sinh viên đại học và sau đại học" : "Sinh viên đại học, cao đẳng";
    }
    case "study_year_range":
      return `Sinh viên năm ${p.min ?? "?"}–${p.max ?? "?"}`;
    case "city_in":
      return `Đang học tại ${((p.cities as string[]) ?? []).join(", ")}`;
    case "institution_in":
      return `Chỉ dành cho: ${((p.institutions as string[]) ?? []).join(", ")}`;
    case "age_range":
      return `Độ tuổi ${p.min ?? ""}–${p.max ?? ""}`;
    default:
      return r.raw_text ?? "Điều kiện khác trong thể lệ";
  }
}

export function participantStatements(participants: string | null, rules: CompetitionDetail["eligibility_rules"]) {
  const stated = new Set(participants ? [normalizeRequirement(participants)] : []);
  const conditions: string[] = [];
  for (const rule of rules) {
    const content = rule.raw_text?.trim() || describeRule(rule);
    const identity = normalizeRequirement(content);
    if (!stated.has(identity)) {
      stated.add(identity);
      conditions.push(content);
    }
  }
  return { conditions, stated: [...stated] };
}

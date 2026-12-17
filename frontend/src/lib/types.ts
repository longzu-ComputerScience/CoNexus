export type Me = {
  id: string;
  email: string;
  role: "student" | "organizer" | "moderator" | "admin";
  email_verified: boolean;
  /** Whether an unconfirmed e-mail blocks anything now (off while e-mail delivery is not live). */
  verification_required: boolean;
  /** False for accounts created with Google that have not set a password. */
  has_password: boolean;
  onboarded: boolean;
  handle: string | null;
  display_name: string | null;
};

export type CompetitionStatus =
  | "cancelled" | "postponed" | "upcoming" | "open" | "closing_soon" | "closed" | "ended" | "unknown";

export type Deadline = { date: string; time: string | null };

export type CompetitionCard = {
  id: string;
  slug: string;
  title: string;
  /** First public in the last 7 days and still open or opening. */
  is_new?: boolean;
  organizer: string | null;
  has_overview?: boolean;
  summary: string | null;
  categories: string[];
  category_labels: string[];
  participation_mode: "online" | "offline" | "hybrid" | "unknown";
  venue_city: string | null;
  deadline: Deadline | null;
  opens_on: string | null;
  event_ends_on: string | null;
  status: CompetitionStatus;
  team_min: number | null;
  team_max: number | null;
  /** One person may also enter alone although a team needs team_min (>= 3) people. */
  solo_allowed?: boolean;
  fee_vnd: number | null;
  prize_total_vnd: number | null;
  geographic_scope: string;
  verification: "unverified" | "source_verified" | "organizer_verified";
  publication_state: string;
  data_origin: string;
  last_checked_at: string | null;
  teams_recruiting: number | null;
  pool_size: number | null;
  /** Only present when there is a recorded right to show it (organizer-provided or permission granted). */
  image: {
    url: string;
    alt: string;
    origin: "organizer" | "moderator" | "source";
    rights?: "organizer_provided" | "permission_granted" | "source_preview";
    source_url?: string | null;
    thumb_url?: string | null;
    full_url?: string | null;
    /** The small copy's pixel size, so the page can give the poster its box before it loads. */
    thumb_size?: [number, number] | null;
  } | null;
  matched_by?: string[];
  unconfirmed?: string[];
  reasons?: string[];
  cautions?: string[];
  eligibility?: EligibilityStatus;
  best_role?: string | null;
};

export type EligibilityStatus = "eligible" | "ineligible" | "unknown";

export type RuleResult = {
  kind: string; status: "met" | "not_met" | "unknown"; message: string; basis: string | null; raw_text: string | null; requirement?: string | null;
  /** Why an unknown is unknown: profile (the person can add it), source (not stated), organizer (check the rules yourself), conflict (sources disagree). */
  gap?: "profile" | "source" | "organizer" | "conflict" | "team" | null;
  /** The rule excludes people; met means the person is not excluded. */
  exclusion?: boolean;
  /** Alternative ways in ("g1", "g2"...): one whole group must be met. Rules without a group apply to everyone. */
  group?: string | null; group_label?: string | null;
};

export type ProvenanceEntry = {
  id: string;
  value: unknown;
  state: "accepted" | "superseded" | "candidate" | "conflict" | "rejected";
  origin: "extracted" | "organizer" | "moderator" | "community";
  evidence: string | null;
  method: string;
  confidence: number | null;
  reliability: string | null;
  source: { url: string | null; title: string | null } | null;
  published_at: string | null;
  retrieved_at: string;
  version: number;
};

export type CompetitionDetail = CompetitionCard & {
  aliases: string[];
  overview: string | null;
  entry_forms: { label: string; url: string }[];
  target_participants: string | null;
  venue_detail: string | null;
  cross_university: "allowed" | "same_institution_only" | "unknown";
  fee_text: string | null;
  award_tiers: { name: string; count: number | null; benefit: string; text: string }[];
  /** Prize tiers read from the official text with each amount checked against its quote; null when not read. */
  prize_breakdown?: { total: string | null; tiers: { name: string; count: number | null; value: string | null; benefits: string | null; track: string | null }[] } | null;
  prize_text: string | null;
  deliverables: string | null;
  judging_criteria: string | null;
  official_url: string | null;
  registration_url: string | null;
  rules_url: string | null;
  event_starts_on: string | null;
  actual_final_source?: { url: string | null; title: string | null } | null;
  rounds: {
    name: string; kind: "round" | "submission" | "results" | "evaluation" | "event" | "training"; resource_url: string | null; instructions: string | null;
    starts_on: string | null; ends_on: string | null; mode: string; location: string | null; mandatory_attendance: boolean | null;
    deliverables?: string | null; resources?: { url: string; label: string }[]; schedule_status?: "planned" | "tentative" | "rescheduled" | "actual" | null; time?: string | null;
  }[];
  eligibility_rules: { kind: string; params: Record<string, unknown>; raw_text: string | null; origin: string }[];
  /** Topics the page lists (tracks, fields, categories), read with provenance; null when it lists none. */
  topics?: TopicList | null;
  /** Topics to offer for a team, the default first; see TopicOptions. */
  topic_options?: TopicOptions;
  /** Roles for a team of the rules' maximum size on the default topic (none when nothing is offered). */
  role_plan?: RolePlan;
  suggested_roles: { role_key: string; name: string; name_en: string; origin: string; rationale: string | null; skills: { slug: string; name: string; importance: string }[] }[];
  skill_requirements: { skill_id: number; name: string; importance: string; origin: string; evidence: string | null }[];
  sources: { url: string; title: string | null; reliability: string; source_name: string; published_at: string | null; fetched_at: string | null }[];
  changes: { kind: string; field: string; old: unknown; new: unknown; detected_at: string }[];
  provenance: Record<string, ProvenanceEntry[]>;
  conflicts: string[];
  unknown_fields: string[];
  edition_year: number | null;
  me?: {
    interest: { status: string; visible_in_pool: boolean; desired_roles: string[]; note: string | null } | null;
    watching: boolean;
    team: { id: string; name: string; slug: string } | null;
  };
};

export type TopicList = { kind: "tracks" | "suggested"; open: boolean; items: { key: string; name: string; detail: string | null }[] };
/**
 * A team's topic. "official": a listed track; "suggested": a direction the organizer only recommends; "conexus": a
 * direction CoNexus read from a competition that lists none; "custom": the team's own.
 */
export type Topic = { key: string; name: string; source: "official" | "suggested" | "conexus" | "custom" };
/**
 * Why the first option is the default. "profile": it fits the viewer's skills or major; "competition": the
 * competition's title or overview names it; "open": an open track; "order": nothing decided, the organizer's first.
 */
export type TopicOptions = { options: Topic[]; default: string | null; basis: "profile" | "competition" | "open" | "order" | null };
export type PlannedRole = {
  key: string; role_key: string | null; title: string; slots: number; from_topic: boolean; why: string[];
  skills: { skill_id: number; name: string | null; importance: string }[];
};
export type RolePlan = { topic: Topic | null; size: number | null; open_seats: number | null; domains: string[]; roles: PlannedRole[] };

export type SkillRef = { id: number; slug: string; name: string; name_vi: string | null; domain: string; kind: string };

export type PendingSkillEvidence = { skill: SkillRef; evidence: Evidence };

export type Evidence = {
  id: string;
  skill_id: number;
  project_id: string | null;
  source_type: string;
  strength: "claimed" | "mentioned" | "present_in_project" | "used_by_user" | "demonstrated";
  status: "suggested" | "confirmed" | "rejected" | "hidden";
  excerpt: string | null;
  /** The words in the passage that stood for the skill, unaccented. */
  matched?: string | null;
  detail: Record<string, unknown>;
  method: string;
  updated_at: string;
};

export type SkillSummary = {
  skill: SkillRef;
  self_level: string | null;
  support: "self_reported" | "mentioned" | "in_project" | "used" | "demonstrated";
  strongest: string;
  evidence_count: number;
  confirmed: boolean;
  hidden: boolean;
  sources: string[];
  project_count: number;
  evidence?: Evidence[];
};

export type GraphNode = {
  id: string;
  type: "student" | "project" | "skill" | "skill_group";
  label: string;
  label_vi?: string | null;
  description?: string | null;
  domain?: string;
  support?: string;
  evidence_count?: number;
  url?: string | null;
  source?: string;
  role?: string | null;
  self_level?: string | null;
};
export type GraphEdge = {
  id: string;
  source: string;
  target: string;
  type: "contributed" | "claims" | "uses" | "specializes";
  support?: string;
  evidence_count?: number;
  evidence_ids?: string[];
};
export type SkillGraph = { nodes: GraphNode[]; edges: GraphEdge[]; skills: SkillSummary[] };

export type Profile = {
  user_id: string;
  handle: string;
  display_name: string;
  institution: { id: string; name: string; short_name: string | null } | null;
  institution_other: string | null;
  major: string | null;
  disciplines: string[];
  study_year: number | null;
  city: string | null;
  bio: string | null;
  desired_roles: string[];
  goals: string[];
  work_mode: string;
  weekly_hours: number | null;
  availability: string | null;
  open_to_cross_university: boolean;
  seeking_status: "seeking" | "open" | "not_looking";
  student_verified: boolean;
  student_verification_method: string | null;
  visibility?: "public" | "members" | "hidden";
  personalization_enabled?: boolean;
  contact_info?: string | null;
  interest_categories?: string[];
};

export type Role = { key: string; name: string; name_en: string; skills: { skill_id: number; slug: string; name: string; importance: string }[] };
export type Institution = { id: string; name: string; short_name: string | null; city: string; supports_email_verification: boolean };

export type TeamMemberView = {
  user_id: string;
  handle: string;
  display_name: string;
  role_title: string | null;
  team_role_id: string | null;
  is_owner: boolean;
  joined_at: string;
  contact: string | null;
};

export type ApplicationView = {
  id: string;
  direction: "invite" | "request";
  status: string;
  message: string | null;
  role: string | null;
  created_at: string;
  expires_at: string | null;
  user: { user_id: string; handle: string; display_name: string };
  team: { id: string; name: string; slug: string; competition: CompetitionCard };
};

export type TeamView = {
  id: string;
  slug: string;
  name: string;
  idea: string | null;
  looking_for: string | null;
  max_members: number;
  recruitment_open: boolean;
  status: "forming" | "complete" | "disbanded";
  visibility: "public" | "members";
  preferred_work_mode: string | null;
  topic?: Topic | null;
  competition: CompetitionCard;
  members: TeamMemberView[];
  roles: { id: string; title: string; role_key: string | null; role_name: string | null; slots: number; notes: string | null; filled: number; skills: { skill_id: number; name: string | null; importance: string }[] }[];
  /** Fingerprint of the roles; sent back with an edit so a stale editor cannot overwrite newer roles. */
  roles_version?: string;
  viewer: { is_member: boolean; is_owner: boolean; logged_in?: boolean; chat_unread?: number };
  pending?: ApplicationView[];
  /** Members only. `you`: the viewer's own result, which the team verdict counts without naming anyone. */
  eligibility?: { status: EligibilityStatus; rules_stated?: boolean; rules: RuleResult[]; you?: { status: EligibilityStatus; profile_missing: string[] } };
};

export type Notification = { id: string; kind: string; title: string; body: string | null; link: string | null; read: boolean; created_at: string };

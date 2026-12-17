import { Boxes, Briefcase, ChartNoAxesCombined, Code, Cog, FlaskConical, Megaphone, MessagesSquare, Microscope, Palette, Route, Sparkles, type LucideIcon } from "lucide-react";

import { DOMAIN_LABEL } from "./format";

/**
 * How a field of skills looks wherever skills are drawn: one colour (tokens --dom-* in globals.css) and one icon.
 * Colour never stands alone: the icon or the field's name is always beside it.
 */
const ICON: Record<string, LucideIcon> = {
  software: Code, ai_data: Sparkles, engineering: Cog, design: Palette, business: Briefcase, finance: ChartNoAxesCombined,
  marketing: Megaphone, research: Microscope, communication: MessagesSquare, science: FlaskConical, management: Route,
};

export function domainLook(domain: string | undefined): { label: string; color: string; Icon: LucideIcon } {
  const key = domain && domain in ICON ? domain : "other";
  return { label: DOMAIN_LABEL[domain ?? "other"] ?? DOMAIN_LABEL.other, color: `var(--dom-${key.replace("_", "-")})`, Icon: ICON[key] ?? Boxes };
}

"use client";

import { useEffect } from "react";
import useSWR from "swr";

import { fetcher } from "@/lib/api";
import type { CompetitionDetail } from "@/lib/types";
import { AssistantView } from "./assistant";
import { useAssistant, useAssistantSubject } from "./session";

/** The full-page assistant: the same conversation as the panel, with room. A link may name a competition (?c=) and
 * hand over a question (?q=), which is asked once. */
export function AssistantFullPage({ focusSlug, question }: { focusSlug?: string; question?: string }) {
  const { handoff } = useAssistant();
  const { data: focus } = useSWR<CompetitionDetail>(focusSlug ? `/api/competitions/${focusSlug}` : null, fetcher);
  useAssistantSubject(focusSlug ? { kind: "competition", slug: focusSlug, label: focus?.title ?? "cuộc thi đang xem" } : null);
  useEffect(() => {
    // Wait for the subject to be known, so the question is asked about it.
    if (question && (!focusSlug || focus)) handoff(`${focusSlug ?? ""}|${question}`, question);
  }, [question, focusSlug, focus, handoff]);
  return <AssistantView variant="page" />;
}

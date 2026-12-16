"use client";

import { useState } from "react";

import { useToast } from "@/components/toast";
import { Button } from "@/components/ui";
import { apiSend } from "@/lib/api";
import type { ApplicationView } from "@/lib/types";

type Kind = "invite" | "review" | "request";

// On a phone the answers sit under the text at a comfortable thumb size; from `sm` up they keep the compact row size.
const TAP = "max-sm:h-10 max-sm:px-4";

/**
 * Answers to an invitation, a join request to review, or the person's own request. One answer at a time: while one is
 * on its way both buttons wait, so a double press cannot send two answers. Nothing changes on screen until the server
 * has accepted it (joining a team is not something to show optimistically).
 */
export function ApplicationActions({ app, kind, onDone }: { app: ApplicationView; kind: Kind; onDone: () => unknown }) {
  const toast = useToast();
  const [busy, setBusy] = useState<"accept" | "decline" | "withdraw" | null>(null);
  async function act(verb: "accept" | "decline" | "withdraw", ok: string) {
    if (busy) return;
    setBusy(verb);
    try {
      await apiSend("POST", `/api/applications/${app.id}/${verb}`);
      toast("good", ok);
      await onDone();
    } catch (e) {
      toast("bad", (e as Error).message);
    } finally {
      setBusy(null);
    }
  }
  if (app.status !== "pending") return null;
  if (kind === "request") {
    return (
      <Button size="sm" variant="secondary" className={TAP} loading={busy === "withdraw"} onClick={() => act("withdraw", `Đã rút yêu cầu vào đội ${app.team.name}.`)}>
        Rút yêu cầu
      </Button>
    );
  }
  const accepted = kind === "invite" ? `Bạn đã vào đội ${app.team.name}.` : `${app.user.display_name} đã vào đội.`;
  return (
    <div className="flex shrink-0 gap-2">
      <Button size="sm" className={TAP} loading={busy === "accept"} disabled={busy !== null} onClick={() => act("accept", accepted)}>
        {kind === "invite" ? "Vào đội" : "Nhận vào đội"}
      </Button>
      <Button size="sm" variant="ghost" className={TAP} loading={busy === "decline"} disabled={busy !== null} onClick={() => act("decline", kind === "invite" ? "Đã từ chối lời mời." : "Đã từ chối.")}>
        Từ chối
      </Button>
    </div>
  );
}

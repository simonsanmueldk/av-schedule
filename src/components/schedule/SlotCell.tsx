"use client";

import { AlertTriangle, Lock } from "lucide-react";
import type { Meeting, Role } from "@/lib/types";
import { cn } from "../ui";
import type { ViewIndex } from "./helpers";

export function SlotButton({ idx, meeting, role, slot, onOpen, compact }: { idx: ViewIndex; meeting: Meeting; role: Role; slot: number; onOpen: () => void; compact?: boolean }) {
  const a = idx.get(meeting.id, role.id, slot);
  const name = idx.name(a?.memberId);
  const conflicts = idx.slotConflicts(meeting.id, role.id, slot);
  const locked = !!a?.locked || meeting.locked;
  const planned = !!a;
  const label = name
    ? `${role.name}: ${name}${locked ? " (låst)" : ""}${conflicts.length ? ` – konflikt: ${conflicts.map((c) => c.message).join(" ")}` : ""}`
    : `${role.name}: ikke tildelt${a?.reason ? ` – ${a.reason}` : ""}`;
  return (
    <button
      type="button"
      onClick={onOpen}
      title={label}
      aria-label={label}
      className={cn(
        "group flex w-full min-w-0 items-center gap-1.5 rounded-lg border text-left transition-colors",
        compact ? "px-1.5 py-0.5 text-[11px]" : "px-2.5 py-1.5 text-[13px]",
        conflicts.length
          ? "border-danger/50 bg-danger-soft text-danger"
          : name
            ? "border-transparent bg-surface-2 text-ink hover:border-line-strong"
            : planned
              ? "border-dashed border-warning/60 bg-warning-soft/60 text-warning hover:border-warning"
              : "border-dashed border-line-strong text-muted hover:border-primary hover:text-primary-ink",
      )}
    >
      {conflicts.length > 0 && <AlertTriangle className="size-3.5 shrink-0" aria-hidden />}
      <span className={cn("min-w-0 flex-1 truncate", name && "font-medium")}>{name ?? (planned ? "Ikke tildelt" : "–")}</span>
      {locked && <Lock className="size-3 shrink-0 text-primary" aria-hidden />}
    </button>
  );
}

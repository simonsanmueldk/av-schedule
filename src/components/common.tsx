"use client";

import { WEEKDAYS_DA, WEEKDAYS_DA_SHORT, WEEKDAY_ORDER } from "@/lib/dates";
import { ChipToggle } from "./ui";

// Validated categorical order (CVD-safe on adjacent pairs). Roles get these in creation order.
export const ROLE_COLORS = ["#257DE0", "#F47230", "#00B894", "#F2A600", "#EE7FAC", "#008A17", "#6A4CE2", "#EC4647"];

export function WeekdayPicker({ value, onChange, highlight }: { value: number[]; onChange: (v: number[]) => void; highlight?: number[] }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {WEEKDAY_ORDER.map((wd) => (
        <ChipToggle
          key={wd}
          selected={value.includes(wd)}
          onClick={() => onChange(value.includes(wd) ? value.filter((v) => v !== wd) : [...value, wd].sort())}
        >
          <span title={WEEKDAYS_DA[wd]}>{WEEKDAYS_DA_SHORT[wd]}</span>
          {highlight?.includes(wd) && <span className="size-1.5 rounded-full bg-primary" aria-label="(mødedag)" />}
        </ChipToggle>
      ))}
    </div>
  );
}

export function toggle<T>(list: T[], v: T): T[] {
  return list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
}

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : "Der opstod en fejl.";
}

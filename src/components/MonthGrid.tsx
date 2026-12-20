"use client";

import type { ReactNode } from "react";
import { addDays, endOfMonth, startOfMonth, todayISO, weekdayOf, WEEKDAYS_DA_SHORT, WEEKDAY_ORDER } from "@/lib/dates";
import { cn } from "./ui";

/** Monday-first month calendar grid. */
export function MonthGrid({ month, renderDay, highlightWeekdays = [] }: { month: string; renderDay: (date: string) => ReactNode; highlightWeekdays?: number[] }) {
  const first = startOfMonth(month);
  const last = endOfMonth(month);
  const lead = (weekdayOf(first) + 6) % 7;
  const start = addDays(first, -lead);
  const days: string[] = [];
  for (let d = start; d <= last || days.length % 7 !== 0; d = addDays(d, 1)) days.push(d);
  const today = todayISO();
  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-surface">
      <div className="grid grid-cols-7 border-b border-line bg-surface-2">
        {WEEKDAY_ORDER.map((w) => (
          <div key={w} className={cn("px-2 py-2 text-center text-xs font-medium text-muted", highlightWeekdays.includes(w) && "text-primary-ink")}>
            {WEEKDAYS_DA_SHORT[w]}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {days.map((d) => {
          const inMonth = d >= first && d <= last;
          return (
            <div
              key={d}
              className={cn(
                "min-h-20 border-b border-r border-line p-1 sm:min-h-24 sm:p-1.5 [&:nth-child(7n)]:border-r-0",
                !inMonth && "bg-surface-2/60",
                highlightWeekdays.includes(weekdayOf(d)) && inMonth && "bg-primary-soft/35",
              )}
            >
              <div className={cn("mb-1 flex size-6 items-center justify-center rounded-full text-xs tabular", d === today ? "bg-primary font-semibold text-white" : inMonth ? "text-ink" : "text-muted/60")}>
                {Number(d.slice(8))}
              </div>
              {inMonth && renderDay(d)}
            </div>
          );
        })}
      </div>
    </div>
  );
}

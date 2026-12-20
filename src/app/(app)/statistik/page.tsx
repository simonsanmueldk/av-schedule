"use client";

import { useMemo, useState } from "react";
import { BarChart3 } from "lucide-react";
import { useApi } from "@/lib/client/api";
import type { Member, Role } from "@/lib/types";
import { addMonths, endOfMonth, formatDateDa, formatShortDa, startOfMonth, todayISO, WEEKDAYS_DA, WEEKDAY_ORDER } from "@/lib/dates";
import { Card, CardHeader, EmptyState, ErrorNote, Field, Input, PageHeader, RoleDot, Segmented, Select, Spinner, cn } from "@/components/ui";

interface Person {
  memberId: string;
  name: string;
  active: boolean;
  total: number;
  byRole: Record<string, number>;
  byWeekday: Record<string, number>;
  lastDate: string | null;
  nextDate: string | null;
  maxConsecutive: number;
  opportunities: number;
  load: number;
}
interface Stats {
  totals: { meetings: number; slots: number; assigned: number; unassigned: number };
  people: Person[];
  perRole: Array<{ roleId: string; name: string; color: string; total: number; unassigned: number }>;
  perWeekday: Array<{ weekday: number; total: number }>;
  unassigned: Array<{ date: string; roleId: string; reason: string | null }>;
  history: Array<{ date: string; memberId: string; roleId: string; name: string }>;
}

type Preset = "3m" | "6m" | "year" | "next" | "custom";

function presetRange(p: Preset, today: string) {
  if (p === "3m") return { start: startOfMonth(addMonths(today, -2)), end: endOfMonth(today) };
  if (p === "6m") return { start: startOfMonth(addMonths(today, -5)), end: endOfMonth(today) };
  if (p === "year") return { start: today.slice(0, 4) + "-01-01", end: today.slice(0, 4) + "-12-31" };
  return { start: today, end: endOfMonth(addMonths(today, 2)) };
}

/** Horizontal bar row; value label in text ink, color only on the mark. */
function Bar({ label, value, max, segments, sub }: { label: React.ReactNode; value: number; max: number; segments?: Array<{ value: number; color: string; title: string }>; sub?: string }) {
  const pct = max ? (value / max) * 100 : 0;
  return (
    <div className="grid grid-cols-[minmax(90px,160px)_1fr_auto] items-center gap-3 py-1.5" title={segments?.map((s) => `${s.title}: ${s.value}`).join(" · ")}>
      <span className="truncate text-[13px]">{label}</span>
      <div className="h-3.5 rounded-sm bg-surface-2" aria-hidden>
        <div className="flex h-full gap-[2px]" style={{ width: `${pct}%` }}>
          {(segments ?? [{ value, color: "var(--primary)", title: "" }])
            .filter((s) => s.value > 0)
            .map((s, i, arr) => (
              <div
                key={i}
                title={s.title ? `${s.title}: ${s.value}` : undefined}
                className={cn("h-full", i === arr.length - 1 && "rounded-r-[4px]")}
                style={{ flexGrow: s.value, background: s.color }}
              />
            ))}
        </div>
      </div>
      <span className="w-16 text-right text-[13px] tabular">
        <span className="font-medium">{value}</span>
        {sub && <span className="ml-1 text-xs text-muted">{sub}</span>}
      </span>
    </div>
  );
}

export default function StatsPage() {
  const today = todayISO();
  const [preset, setPreset] = useState<Preset>("3m");
  const [range, setRange] = useState(presetRange("3m", today));
  const [memberId, setMemberId] = useState("");
  const [roleId, setRoleId] = useState("");
  const [weekday, setWeekday] = useState("");
  const { data: members } = useApi<Member[]>("/api/members");
  const { data: roles } = useApi<Role[]>("/api/roles");
  const url = `/api/stats?start=${range.start}&end=${range.end}&memberId=${memberId}&roleId=${roleId}&weekday=${weekday}`;
  const { data, error, loading, reload } = useApi<Stats>(url);
  const [tab, setTab] = useState<"table" | "history" | "unassigned">("table");

  const roleById = useMemo(() => new Map((data?.perRole ?? []).map((r) => [r.roleId, r])), [data]);
  const roleCols = data?.perRole.filter((r) => r.total > 0) ?? [];
  const maxPerson = Math.max(1, ...(data?.people.map((p) => p.total) ?? [1]));
  const maxRole = Math.max(1, ...(data?.perRole.map((r) => r.total) ?? [1]));
  const maxDay = Math.max(1, ...(data?.perWeekday.map((r) => r.total) ?? [1]));
  const weekdaysShown = WEEKDAY_ORDER.filter((w) => data?.perWeekday.some((d) => d.weekday === w));

  return (
    <>
      <PageHeader title="Statistik" description="Fordeling af opgaver baseret på registrerede tildelinger." />

      <Card className="mb-6 p-4">
        <div className="flex flex-col gap-4 xl:flex-row xl:items-end">
          <Field label="Periode">
            <Segmented
              label="Periode"
              value={preset}
              onChange={(p) => {
                setPreset(p);
                if (p !== "custom") setRange(presetRange(p, today));
              }}
              options={[
                { value: "3m", label: "3 mdr." },
                { value: "6m", label: "6 mdr." },
                { value: "year", label: "I år" },
                { value: "next", label: "Kommende" },
                { value: "custom", label: "Tilpasset" },
              ]}
            />
          </Field>
          {preset === "custom" && (
            <div className="flex gap-2">
              <Field label="Fra" htmlFor="s-from"><Input id="s-from" type="date" value={range.start} onChange={(e) => e.target.value && setRange({ ...range, start: e.target.value })} /></Field>
              <Field label="Til" htmlFor="s-to"><Input id="s-to" type="date" min={range.start} value={range.end} onChange={(e) => e.target.value && setRange({ ...range, end: e.target.value })} /></Field>
            </div>
          )}
          <div className="grid flex-1 grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label="Person" htmlFor="s-member">
              <Select id="s-member" value={memberId} onChange={(e) => setMemberId(e.target.value)}>
                <option value="">Alle personer</option>
                {members?.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </Select>
            </Field>
            <Field label="Rolle" htmlFor="s-role">
              <Select id="s-role" value={roleId} onChange={(e) => setRoleId(e.target.value)}>
                <option value="">Alle roller</option>
                {roles?.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </Select>
            </Field>
            <Field label="Mødedag" htmlFor="s-day">
              <Select id="s-day" value={weekday} onChange={(e) => setWeekday(e.target.value)}>
                <option value="">Alle dage</option>
                {WEEKDAY_ORDER.map((w) => <option key={w} value={w}>{WEEKDAYS_DA[w]}</option>)}
              </Select>
            </Field>
          </div>
        </div>
        <p className="mt-3 text-xs text-muted">{formatDateDa(range.start)} – {formatDateDa(range.end)}</p>
      </Card>

      {error && <ErrorNote message={error} onRetry={reload} />}
      {loading && !data ? (
        <Spinner />
      ) : data && data.totals.slots === 0 ? (
        <Card><EmptyState icon={<BarChart3 className="size-6" />} title="Ingen data i perioden" description="Statistikken bygger på planlagte tildelinger. Generér et skema eller vælg en anden periode." /></Card>
      ) : data ? (
        <div className={cn("flex flex-col gap-6 transition-opacity", loading && "opacity-60")}>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              { label: "Møder", value: data.totals.meetings },
              { label: "Tildelinger", value: data.totals.assigned },
              { label: "Ikke tildelt", value: data.totals.unassigned },
              { label: "Dækning", value: `${data.totals.slots ? Math.round((data.totals.assigned / data.totals.slots) * 100) : 0} %` },
            ].map((s) => (
              <Card key={s.label} className="p-4 sm:p-5">
                <p className="text-[13px] text-muted">{s.label}</p>
                <p className="mt-1 text-2xl font-semibold tracking-tight tabular">{s.value}</p>
              </Card>
            ))}
          </div>

          <div className="grid gap-6 xl:grid-cols-[1.5fr_1fr]">
            <Card>
              <CardHeader title="Arbejdsbyrde pr. person" description="Opdelt efter rolle. Tallet til højre er opgaver i alt og andel af de møder, personen kunne tages til." />
              <div className="px-5 pb-3">
                <div className="mb-2 flex flex-wrap gap-3">
                  {roleCols.map((r) => (
                    <span key={r.roleId} className="flex items-center gap-1.5 text-xs text-muted"><RoleDot color={r.color} />{r.name}</span>
                  ))}
                </div>
                {data.people.map((p) => (
                  <Bar
                    key={p.memberId}
                    label={<span className={cn(!p.active && "text-muted")}>{p.name}</span>}
                    value={p.total}
                    max={maxPerson}
                    sub={p.opportunities ? `${Math.round(p.load * 100)}%` : undefined}
                    segments={roleCols.map((r) => ({ value: p.byRole[r.roleId] ?? 0, color: r.color, title: r.name }))}
                  />
                ))}
              </div>
            </Card>
            <div className="flex flex-col gap-6">
              <Card>
                <CardHeader title="Pr. rolle" />
                <div className="px-5 pb-4">
                  {data.perRole.map((r) => (
                    <Bar key={r.roleId} label={<span className="flex items-center gap-2"><RoleDot color={r.color} />{r.name}</span>} value={r.total} max={maxRole} sub={r.unassigned ? `${r.unassigned} ledige` : undefined} segments={[{ value: r.total, color: r.color, title: r.name }]} />
                  ))}
                </div>
              </Card>
              <Card>
                <CardHeader title="Pr. mødedag" />
                <div className="px-5 pb-4">
                  {data.perWeekday.length === 0 ? <p className="pb-2 text-sm text-muted">Ingen tildelinger.</p> : data.perWeekday.map((d) => (
                    <Bar key={d.weekday} label={WEEKDAYS_DA[d.weekday]} value={d.total} max={maxDay} />
                  ))}
                </div>
              </Card>
            </div>
          </div>

          <Card>
            <div className="flex flex-col gap-3 px-5 pt-5 pb-3 sm:flex-row sm:items-center sm:justify-between">
              <h2 className="text-[15px] font-semibold">Detaljer</h2>
              <Segmented label="Detaljer" value={tab} onChange={setTab} options={[{ value: "table", label: "Pr. person" }, { value: "history", label: "Historik" }, { value: "unassigned", label: `Ikke tildelt (${data.totals.unassigned})` }]} />
            </div>
            <div className="overflow-x-auto">
              {tab === "table" && (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-y border-line bg-surface-2 text-left text-xs font-medium text-muted">
                      <th className="px-5 py-2.5">Person</th>
                      <th className="px-3 py-2.5 text-right">I alt</th>
                      {roleCols.map((r) => <th key={r.roleId} className="px-3 py-2.5 text-right whitespace-nowrap">{r.name}</th>)}
                      {weekdaysShown.map((w) => <th key={w} className="px-3 py-2.5 text-right">{WEEKDAYS_DA[w].slice(0, 3)}</th>)}
                      <th className="px-3 py-2.5 text-right whitespace-nowrap">Andel</th>
                      <th className="px-3 py-2.5 whitespace-nowrap">Seneste</th>
                      <th className="px-3 py-2.5 whitespace-nowrap">Næste</th>
                      <th className="px-5 py-2.5 text-right whitespace-nowrap" title="Flest møder i træk">I træk</th>
                    </tr>
                  </thead>
                  <tbody className="tabular">
                    {data.people.map((p) => (
                      <tr key={p.memberId} className="border-b border-line last:border-0">
                        <td className={cn("px-5 py-2.5 font-medium whitespace-nowrap", !p.active && "text-muted")}>{p.name}</td>
                        <td className="px-3 py-2.5 text-right font-semibold">{p.total}</td>
                        {roleCols.map((r) => <td key={r.roleId} className="px-3 py-2.5 text-right">{p.byRole[r.roleId] ?? 0}</td>)}
                        {weekdaysShown.map((w) => <td key={w} className="px-3 py-2.5 text-right">{p.byWeekday[w] ?? 0}</td>)}
                        <td className="px-3 py-2.5 text-right text-muted">{p.opportunities ? `${Math.round(p.load * 100)} %` : "–"}</td>
                        <td className="px-3 py-2.5 whitespace-nowrap">{p.lastDate ? formatShortDa(p.lastDate) : "–"}</td>
                        <td className="px-3 py-2.5 whitespace-nowrap">{p.nextDate ? formatShortDa(p.nextDate) : "–"}</td>
                        <td className={cn("px-5 py-2.5 text-right", p.maxConsecutive > 2 && "font-medium text-warning")}>{p.maxConsecutive}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {tab === "history" && (
                <ul className="max-h-[480px] divide-y divide-line overflow-y-auto border-t border-line">
                  {data.history.map((h, i) => (
                    <li key={i} className="flex items-center justify-between gap-3 px-5 py-2.5 text-sm">
                      <span className="flex items-center gap-3"><span className="w-24 tabular text-muted">{formatShortDa(h.date)}</span><span className="font-medium">{h.name}</span></span>
                      <span className="flex items-center gap-2 text-[13px] text-muted"><RoleDot color={roleById.get(h.roleId)?.color ?? "#999"} />{roleById.get(h.roleId)?.name}</span>
                    </li>
                  ))}
                </ul>
              )}
              {tab === "unassigned" && (
                data.unassigned.length === 0 ? <p className="border-t border-line px-5 py-6 text-sm text-muted">Alle roller er dækket i perioden.</p> : (
                  <ul className="max-h-[480px] divide-y divide-line overflow-y-auto border-t border-line">
                    {data.unassigned.map((u, i) => (
                      <li key={i} className="flex flex-col gap-0.5 px-5 py-2.5 text-sm sm:flex-row sm:items-center sm:justify-between">
                        <span className="flex items-center gap-3"><span className="w-24 tabular text-muted">{formatShortDa(u.date)}</span><span className="flex items-center gap-2 font-medium"><RoleDot color={roleById.get(u.roleId)?.color ?? "#999"} />{roleById.get(u.roleId)?.name}</span></span>
                        <span className="text-[13px] text-muted">{u.reason ?? "Ikke planlagt"}</span>
                      </li>
                    ))}
                  </ul>
                )
              )}
            </div>
          </Card>
        </div>
      ) : null}
    </>
  );
}

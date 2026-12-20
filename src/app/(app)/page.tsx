"use client";

import Link from "next/link";
import { AlertTriangle, CalendarClock, CalendarOff, CheckCircle2, ChevronRight, Circle, ListChecks, UserPlus, Users, Wand2, CircleDashed } from "lucide-react";
import { useApi } from "@/lib/client/api";
import type { Absence, ConflictDTO, Schedule } from "@/lib/types";
import { formatDateDa, WEEKDAYS_DA, weekdayOf } from "@/lib/dates";
import { Badge, Card, CardHeader, ErrorNote, PageHeader, RoleDot, Spinner, cn } from "@/components/ui";

interface DashboardData {
  today: string;
  setup: { roles: boolean; members: boolean; qualifications: boolean; meetingDays: boolean; schedule: boolean };
  roles: Array<{ id: string; name: string; color: string }>;
  activeMembers: number;
  inactiveMembers: number;
  upcomingMeetings: Array<{ id: string; date: string; startTime: string; kind: string; title: string | null; total: number; filled: number; planned: boolean; roles: Array<{ roleId: string; names: Array<string | null> }> }>;
  upcomingAssignments: Array<{ date: string; meetingId: string; roleId: string; memberId: string; name: string }>;
  upcomingAbsences: Absence[];
  unassigned: number;
  unplannedMeetings: number;
  conflicts: ConflictDTO[];
  conflictCount: number;
  schedules: Schedule[];
  lastPlanned: string | null;
}

const STEPS = [
  { key: "roles", label: "Opret roller", href: "/roller", hint: "Fx Mixer, PC, Mikrofon og Scene." },
  { key: "members", label: "Tilføj personer", href: "/lydhold?ny=1", hint: "Hele lydholdet med navn og køn." },
  { key: "qualifications", label: "Angiv kvalifikationer", href: "/lydhold", hint: "Hvilke roller kan hver person varetage?" },
  { key: "meetingDays", label: "Konfigurér mødedage", href: "/indstillinger", hint: "Mødedage og hvilke roller de kræver." },
  { key: "schedule", label: "Generér første skema", href: "/skema?generer=1", hint: "Lad planlægningen fordele opgaverne." },
] as const;

export default function DashboardPage() {
  const { data, error, loading, reload } = useApi<DashboardData>("/api/dashboard");
  const roleById = new Map((data?.roles ?? []).map((r) => [r.id, r]));
  const next = data?.upcomingMeetings[0];
  const setupDone = data ? STEPS.filter((s) => data.setup[s.key]).length : 0;
  const published = data?.schedules.some((s) => s.status === "published");

  return (
    <>
      <PageHeader title="Oversigt" description={data ? formatDateDa(data.today, { weekday: true }) : undefined} />
      {error && <ErrorNote message={error} onRetry={reload} />}
      {loading && !data ? (
        <Spinner />
      ) : data ? (
        <div className="flex flex-col gap-6">
          {setupDone < STEPS.length && (
            <Card className="p-5 sm:p-6">
              <div className="mb-4 flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold">Kom godt i gang</h2>
                  <p className="text-sm text-muted">{setupDone} af {STEPS.length} trin gennemført</p>
                </div>
                <div className="h-2 w-32 overflow-hidden rounded-full bg-primary-soft" aria-hidden>
                  <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${(setupDone / STEPS.length) * 100}%` }} />
                </div>
              </div>
              <ol className="grid gap-2 md:grid-cols-5">
                {STEPS.map((s, i) => {
                  const done = data.setup[s.key];
                  const current = !done && STEPS.slice(0, i).every((p) => data.setup[p.key]);
                  return (
                    <li key={s.key}>
                      <Link
                        href={s.href}
                        className={cn(
                          "flex h-full flex-col gap-1 rounded-xl border p-3.5 transition-colors",
                          done ? "border-transparent bg-success-soft" : current ? "border-primary bg-primary-soft" : "border-line hover:border-line-strong",
                        )}
                      >
                        <span className="flex items-center gap-2 text-sm font-medium">
                          {done ? <CheckCircle2 className="size-4 text-success" /> : <Circle className={cn("size-4", current ? "text-primary" : "text-muted")} />}
                          {i + 1}. {s.label}
                        </span>
                        <span className="text-xs text-muted">{s.hint}</span>
                      </Link>
                    </li>
                  );
                })}
              </ol>
            </Card>
          )}

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              { href: "/skema?generer=1", label: "Generér skema", icon: Wand2, primary: true },
              { href: "/lydhold?ny=1", label: "Tilføj person", icon: UserPlus },
              { href: "/fravaer?ny=1", label: "Registrér fravær", icon: CalendarOff },
              { href: next ? `/skema?dato=${next.date}` : "/skema", label: "Se næste møde", icon: CalendarClock },
            ].map(({ href, label, icon: Icon, primary }) => (
              <Link
                key={label}
                href={href}
                className={cn(
                  "flex items-center gap-3 rounded-2xl border px-4 py-3.5 text-sm font-medium shadow-card transition-colors",
                  primary ? "border-primary bg-primary text-white hover:bg-primary-strong" : "border-line bg-surface hover:border-line-strong",
                )}
              >
                <Icon className={cn("size-5", !primary && "text-primary")} aria-hidden />
                {label}
              </Link>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Aktive personer" value={data.activeMembers} sub={data.inactiveMembers ? `${data.inactiveMembers} inaktive` : "på holdet"} icon={<Users className="size-4" />} />
            <Stat label="Ikke tildelte roller" value={data.unassigned} sub="næste 60 dage" tone={data.unassigned ? "warning" : "success"} icon={<CircleDashed className="size-4" />} />
            <Stat label="Konflikter" value={data.conflictCount} sub="næste 60 dage" tone={data.conflictCount ? "danger" : "success"} icon={<AlertTriangle className="size-4" />} />
            <Stat
              label="Skemastatus"
              value={data.lastPlanned ? formatDateDa(data.lastPlanned, { year: false }) : "Ikke planlagt"}
              sub={data.lastPlanned ? `planlagt til og med${data.unplannedMeetings ? ` · ${data.unplannedMeetings} møder mangler` : ""}` : `${data.unplannedMeetings} kommende møder`}
              tone={data.lastPlanned ? (published ? "success" : "warning") : "warning"}
              badge={data.schedules.length ? (published ? "Offentliggjort" : "Kladde") : undefined}
              icon={<ListChecks className="size-4" />}
            />
          </div>

          <div className="grid gap-6 xl:grid-cols-[1.4fr_1fr]">
            <Card>
              <CardHeader title="Kommende møder" action={<Link href="/skema" className="text-[13px] font-medium text-primary hover:underline">Åbn skema</Link>} />
              {data.upcomingMeetings.length === 0 ? (
                <p className="px-5 pb-5 text-sm text-muted">Ingen møder de næste 60 dage. Kontrollér mødedagene under Indstillinger.</p>
              ) : (
                <ul className="divide-y divide-line">
                  {data.upcomingMeetings.map((m) => (
                    <li key={m.id}>
                      <Link href={`/skema?dato=${m.date}`} className="flex flex-col gap-2 px-5 py-3.5 hover:bg-surface-2/60 sm:flex-row sm:items-center">
                        <div className="w-40 shrink-0">
                          <p className="text-sm font-medium">{WEEKDAYS_DA[weekdayOf(m.date)]} {formatDateDa(m.date, { year: false })}</p>
                          <p className="text-xs text-muted">kl. {m.startTime}{m.title ? ` · ${m.title}` : ""}</p>
                        </div>
                        <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
                          {!m.planned ? (
                            <Badge tone="warning">Ikke planlagt</Badge>
                          ) : (
                            m.roles.flatMap((r) =>
                              r.names.map((n, i) => (
                                <span key={r.roleId + i} className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs", n ? "bg-surface-2" : "border border-dashed border-warning/60 text-warning")}>
                                  <RoleDot color={roleById.get(r.roleId)?.color ?? "#999"} className="size-2" />
                                  <span className="text-muted">{roleById.get(r.roleId)?.name}:</span>
                                  <span className={cn(n && "font-medium text-ink")}>{n ?? "–"}</span>
                                </span>
                              )),
                            )
                          )}
                        </div>
                        <span className="hidden text-xs text-muted tabular sm:block">{m.filled}/{m.total}</span>
                        <ChevronRight className="hidden size-4 text-muted sm:block" aria-hidden />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <div className="flex flex-col gap-6">
              {data.conflictCount > 0 && (
                <Card>
                  <CardHeader title="Konflikter" icon={<AlertTriangle className="size-4 text-danger" />} description={`${data.conflictCount} i alt`} />
                  <ul className="flex flex-col gap-1 px-5 pb-5 text-[13px]">
                    {data.conflicts.map((c, i) => <li key={i} className="text-danger">{c.message}</li>)}
                  </ul>
                </Card>
              )}
              <Card>
                <CardHeader title="Kommende opgaver" description="De næste 14 dage" />
                {data.upcomingAssignments.length === 0 ? (
                  <p className="px-5 pb-5 text-sm text-muted">Ingen planlagte opgaver.</p>
                ) : (
                  <ul className="max-h-80 divide-y divide-line overflow-y-auto">
                    {data.upcomingAssignments.map((a) => (
                      <li key={a.meetingId + a.roleId + a.memberId} className="flex items-center justify-between gap-3 px-5 py-2.5 text-sm">
                        <span className="font-medium">{a.name}</span>
                        <span className="flex items-center gap-2 text-[13px] text-muted">
                          <RoleDot color={roleById.get(a.roleId)?.color ?? "#999"} />
                          {roleById.get(a.roleId)?.name ?? "Rolle"} · {formatDateDa(a.date, { year: false })}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
              <Card>
                <CardHeader title="Kommende fravær" description="De næste 30 dage" action={<Link href="/fravaer" className="text-[13px] font-medium text-primary hover:underline">Alle</Link>} />
                {data.upcomingAbsences.length === 0 ? (
                  <p className="px-5 pb-5 text-sm text-muted">Intet registreret fravær.</p>
                ) : (
                  <ul className="divide-y divide-line">
                    {data.upcomingAbsences.map((a) => (
                      <li key={a.id} className="flex items-center justify-between gap-3 px-5 py-2.5 text-sm">
                        <span className="font-medium">{a.memberName}</span>
                        <span className="text-[13px] text-muted">
                          {a.kind === "recurring" ? `Hver ${WEEKDAYS_DA[a.weekday!].toLowerCase()}` : a.kind === "range" ? `${formatDateDa(a.startDate, { year: false })} – ${formatDateDa(a.endDate!, { year: false })}` : formatDateDa(a.startDate, { year: false })}
                          {a.reason ? ` · ${a.reason}` : ""}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

function Stat({ label, value, sub, tone, icon, badge }: { label: string; value: string | number; sub?: string; tone?: "success" | "warning" | "danger"; icon: React.ReactNode; badge?: string }) {
  return (
    <Card className="p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2 text-[13px] text-muted">
        <span className="flex items-center gap-2">{icon}{label}</span>
        {badge && <Badge tone={tone === "success" ? "success" : "warning"}>{badge}</Badge>}
      </div>
      <p className={cn("mt-2 text-2xl font-semibold tracking-tight tabular", tone === "danger" && Number(value) > 0 && "text-danger", tone === "warning" && typeof value === "number" && value > 0 && "text-warning")}>{value}</p>
      {sub && <p className="mt-0.5 text-xs text-muted">{sub}</p>}
    </Card>
  );
}

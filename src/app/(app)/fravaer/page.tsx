"use client";

import { useEffect, useMemo, useState } from "react";
import { CalendarOff, ChevronLeft, ChevronRight, Pencil, Plus, Repeat, Trash2 } from "lucide-react";
import { apiFetch, useApi } from "@/lib/client/api";
import type { Absence, AbsenceKind, MeetingDay, Member } from "@/lib/types";
import { addMonths, formatDateDa, monthLabelDa, startOfMonth, todayISO, WEEKDAYS_DA, WEEKDAY_ORDER } from "@/lib/dates";
import { isAbsenceOn } from "@/lib/scheduler/context";
import { Badge, Button, Card, CardHeader, EmptyState, ErrorNote, Field, Input, Modal, PageHeader, Segmented, Select, Spinner, useFeedback } from "@/components/ui";
import { MonthGrid } from "@/components/MonthGrid";
import { errorMessage } from "@/components/common";

interface Draft {
  id?: string;
  memberId: string;
  kind: AbsenceKind;
  startDate: string;
  endDate: string;
  weekday: number;
  intervalWeeks: number;
  reason: string;
}

const KIND_LABEL: Record<AbsenceKind, string> = { single: "Enkelt dag", range: "Periode", recurring: "Gentagende" };

function describe(a: Absence) {
  if (a.kind === "single") return formatDateDa(a.startDate, { weekday: true });
  if (a.kind === "range") return `${formatDateDa(a.startDate)} – ${formatDateDa(a.endDate!)}`;
  const every = a.intervalWeeks && a.intervalWeeks > 1 ? `Hver ${a.intervalWeeks}. ${WEEKDAYS_DA[a.weekday!].toLowerCase()}` : `Hver ${WEEKDAYS_DA[a.weekday!].toLowerCase()}`;
  return `${every} fra ${formatDateDa(a.startDate)}${a.endDate ? ` til ${formatDateDa(a.endDate)}` : ""}`;
}

export default function AbsencePage() {
  const today = todayISO();
  const [month, setMonth] = useState(startOfMonth(today));
  const { data: absences, error, loading, reload } = useApi<Absence[]>("/api/absences");
  const { data: members } = useApi<Member[]>("/api/members");
  const { data: days } = useApi<MeetingDay[]>("/api/meeting-days");
  const { toast, confirm } = useFeedback();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [showPast, setShowPast] = useState(false);

  const newDraft = (date = today): Draft => ({ memberId: "", kind: "single", startDate: date, endDate: date, weekday: 4, intervalWeeks: 1, reason: "" });

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("ny") === "1") {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setDraft(newDraft());
      window.history.replaceState(null, "", "/fravaer");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const meetingWeekdays = (days ?? []).filter((d) => d.active).map((d) => d.weekday);
  const activeMembers = (members ?? []).filter((m) => m.active);

  const list = useMemo(() => {
    const all = absences ?? [];
    const isPast = (a: Absence) => (a.kind === "single" ? a.startDate : a.endDate ?? "9999-12-31") < today;
    return showPast ? all : all.filter((a) => !isPast(a));
  }, [absences, showPast, today]);

  const save = async () => {
    if (!draft) return;
    if (!draft.memberId) return setFormError("Vælg en person.");
    if (draft.kind === "range" && draft.endDate < draft.startDate) return setFormError("Slutdatoen skal være efter startdatoen.");
    setSaving(true);
    setFormError(null);
    const body = {
      memberId: draft.memberId,
      kind: draft.kind,
      startDate: draft.startDate,
      endDate: draft.kind === "single" ? null : draft.endDate || null,
      weekday: draft.kind === "recurring" ? draft.weekday : null,
      intervalWeeks: draft.kind === "recurring" ? draft.intervalWeeks : null,
      reason: draft.reason || null,
    };
    try {
      if (draft.id) await apiFetch(`/api/absences/${draft.id}`, { method: "PATCH", body });
      else await apiFetch("/api/absences", { method: "POST", body });
      toast(draft.id ? "Fraværet er opdateret." : "Fraværet er registreret.");
      setDraft(null);
      reload();
    } catch (e) {
      setFormError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (a: Absence) => {
    if (!(await confirm({ title: "Slet fravær?", message: `${a.memberName}: ${describe(a)}`, confirmLabel: "Slet", danger: true }))) return;
    try {
      await apiFetch(`/api/absences/${a.id}`, { method: "DELETE" });
      toast("Fraværet er slettet.");
      reload();
    } catch (e) {
      toast(errorMessage(e), "error");
    }
  };

  const edit = (a: Absence) => {
    setFormError(null);
    setDraft({
      id: a.id,
      memberId: a.memberId,
      kind: a.kind,
      startDate: a.startDate,
      endDate: a.endDate ?? (a.kind === "recurring" ? "" : a.startDate),
      weekday: a.weekday ?? 4,
      intervalWeeks: a.intervalWeeks ?? 1,
      reason: a.reason ?? "",
    });
  };

  const onDay = (date: string) => (absences ?? []).filter((a) => isAbsenceOn(a, date));

  return (
    <>
      <PageHeader
        title="Fravær"
        description="Registrér dage, hvor personer ikke kan tage opgaver."
        actions={<Button variant="primary" icon={<Plus className="size-4" />} onClick={() => { setFormError(null); setDraft(newDraft()); }}>Registrér fravær</Button>}
      />
      {error && <ErrorNote message={error} onRetry={reload} />}
      {loading && !absences ? (
        <Spinner />
      ) : (
        <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
          <div>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-base font-semibold">{monthLabelDa(month)}</h2>
              <div className="flex gap-1">
                <Button variant="ghost" size="icon" onClick={() => setMonth(addMonths(month, -1))} aria-label="Forrige måned"><ChevronLeft className="size-4" /></Button>
                <Button size="sm" onClick={() => setMonth(startOfMonth(today))}>I dag</Button>
                <Button variant="ghost" size="icon" onClick={() => setMonth(addMonths(month, 1))} aria-label="Næste måned"><ChevronRight className="size-4" /></Button>
              </div>
            </div>
            <MonthGrid
              month={month}
              highlightWeekdays={meetingWeekdays}
              renderDay={(d) => {
                const hits = onDay(d);
                return (
                  <div className="flex flex-col gap-0.5">
                    {hits.slice(0, 3).map((a) => (
                      <button key={a.id} onClick={() => edit(a)} title={`${a.memberName}${a.reason ? ` – ${a.reason}` : ""}`} className="truncate rounded-md bg-danger-soft px-1.5 py-0.5 text-left text-[11px] font-medium text-danger hover:brightness-95">
                        {a.memberName.split(" ")[0]}
                      </button>
                    ))}
                    {hits.length > 3 && <span className="px-1 text-[11px] text-muted">+{hits.length - 3} mere</span>}
                  </div>
                );
              }}
            />
            <p className="mt-2 text-xs text-muted">Faste mødedage er markeret med lilla baggrund. Klik på et navn for at redigere.</p>
          </div>

          <Card className="self-start">
            <CardHeader
              title="Registreret fravær"
              description={`${list.length} ${list.length === 1 ? "post" : "poster"}`}
              action={<Button size="sm" variant="ghost" onClick={() => setShowPast(!showPast)}>{showPast ? "Skjul tidligere" : "Vis tidligere"}</Button>}
            />
            {list.length === 0 ? (
              <EmptyState icon={<CalendarOff className="size-6" />} title="Intet fravær" description="Når du registrerer fravær, planlægges personen ikke på de dage." />
            ) : (
              <ul className="divide-y divide-line">
                {list.map((a) => (
                  <li key={a.id} className="flex items-start justify-between gap-3 px-5 py-3">
                    <div className="min-w-0">
                      <p className="flex items-center gap-2 text-sm font-medium">
                        {a.memberName}
                        {a.kind === "recurring" && <Repeat className="size-3.5 text-primary" aria-label="Gentagende" />}
                      </p>
                      <p className="text-[13px] text-muted">{describe(a)}</p>
                      {a.reason && <Badge className="mt-1">{a.reason}</Badge>}
                    </div>
                    <div className="flex shrink-0">
                      <Button variant="ghost" size="icon" onClick={() => edit(a)} aria-label="Redigér fravær"><Pencil className="size-4" /></Button>
                      <Button variant="ghost" size="icon" onClick={() => remove(a)} aria-label="Slet fravær"><Trash2 className="size-4" /></Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}

      <Modal
        open={!!draft}
        onClose={() => setDraft(null)}
        title={draft?.id ? "Redigér fravær" : "Registrér fravær"}
        footer={<><Button onClick={() => setDraft(null)}>Annullér</Button><Button variant="primary" onClick={save} loading={saving}>Gem</Button></>}
      >
        {draft && (
          <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); save(); }}>
            <Field label="Person" htmlFor="a-member">
              <Select id="a-member" value={draft.memberId} onChange={(e) => setDraft({ ...draft, memberId: e.target.value })} autoFocus>
                <option value="">Vælg person …</option>
                {(draft.id ? members ?? [] : activeMembers).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </Select>
            </Field>
            <Field label="Type">
              <Segmented label="Type" value={draft.kind} onChange={(k) => setDraft({ ...draft, kind: k })} options={(Object.keys(KIND_LABEL) as AbsenceKind[]).map((k) => ({ value: k, label: KIND_LABEL[k] }))} />
            </Field>
            {draft.kind === "single" && (
              <Field label="Dato" htmlFor="a-date">
                <Input id="a-date" type="date" value={draft.startDate} onChange={(e) => setDraft({ ...draft, startDate: e.target.value })} />
              </Field>
            )}
            {draft.kind === "range" && (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Fra" htmlFor="a-from"><Input id="a-from" type="date" value={draft.startDate} onChange={(e) => setDraft({ ...draft, startDate: e.target.value, endDate: draft.endDate < e.target.value ? e.target.value : draft.endDate })} /></Field>
                <Field label="Til og med" htmlFor="a-to"><Input id="a-to" type="date" min={draft.startDate} value={draft.endDate} onChange={(e) => setDraft({ ...draft, endDate: e.target.value })} /></Field>
              </div>
            )}
            {draft.kind === "recurring" && (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Ugedag" htmlFor="a-wd">
                    <Select id="a-wd" value={draft.weekday} onChange={(e) => setDraft({ ...draft, weekday: Number(e.target.value) })}>
                      {WEEKDAY_ORDER.map((w) => <option key={w} value={w}>{WEEKDAYS_DA[w]}</option>)}
                    </Select>
                  </Field>
                  <Field label="Gentag" htmlFor="a-int">
                    <Select id="a-int" value={draft.intervalWeeks} onChange={(e) => setDraft({ ...draft, intervalWeeks: Number(e.target.value) })}>
                      <option value={1}>Hver uge</option>
                      {[2, 3, 4].map((n) => <option key={n} value={n}>Hver {n}. uge</option>)}
                    </Select>
                  </Field>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Fra" htmlFor="a-rfrom"><Input id="a-rfrom" type="date" value={draft.startDate} onChange={(e) => setDraft({ ...draft, startDate: e.target.value })} /></Field>
                  <Field label="Til (valgfri)" htmlFor="a-rto" hint="Tom = indtil videre"><Input id="a-rto" type="date" min={draft.startDate} value={draft.endDate} onChange={(e) => setDraft({ ...draft, endDate: e.target.value })} /></Field>
                </div>
              </>
            )}
            <Field label="Årsag (valgfri)" htmlFor="a-reason">
              <Input id="a-reason" maxLength={300} value={draft.reason} placeholder="fx Ferie" onChange={(e) => setDraft({ ...draft, reason: e.target.value })} />
            </Field>
            {formError && <ErrorNote message={formError} />}
            <button type="submit" className="hidden" />
          </form>
        )}
      </Modal>
    </>
  );
}


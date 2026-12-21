"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle, CalendarDays, CalendarPlus, ChevronLeft, ChevronRight, Copy, Download, FileSpreadsheet, FileText, Lock, MoreHorizontal,
  RefreshCw, Settings2, Sheet, Sparkles, Table2, Unlock, Wand2,
} from "lucide-react";
import { ApiError, apiFetch, useApi } from "@/lib/client/api";
import type { Meeting, Role, Schedule, ScheduleView } from "@/lib/types";
import {
  addMonths, endOfMonth, formatDateDa, formatShortDa, monthLabelDa, startOfMonth, todayISO, weekdayOf, WEEKDAYS_DA,
} from "@/lib/dates";
import {
  Badge, Button, Card, EmptyState, ErrorNote, Field, Input, Modal, PageHeader, RoleDot, Segmented, Spinner, cn, useFeedback,
} from "@/components/ui";
import { MonthGrid } from "@/components/MonthGrid";
import { errorMessage } from "@/components/common";
import { ViewIndex, type SlotRef } from "@/components/schedule/helpers";
import { SlotButton } from "@/components/schedule/SlotCell";
import { SlotDialog } from "@/components/schedule/SlotDialog";
import { MeetingDialog, NewMeetingDialog } from "@/components/schedule/MeetingDialog";

type ViewMode = "table" | "calendar";

export default function SchedulePage() {
  const today = todayISO();
  const [range, setRange] = useState({ start: startOfMonth(today), end: endOfMonth(today) });
  const [custom, setCustom] = useState(false);
  const [mode, setMode] = useState<ViewMode>("table");
  const { data: view, error, loading, reload } = useApi<ScheduleView>(`/api/schedule?start=${range.start}&end=${range.end}`);
  const { toast, confirm } = useFeedback();
  const [slot, setSlot] = useState<SlotRef | null>(null);
  const [meetingEdit, setMeetingEdit] = useState<Meeting | null>(null);
  const [newMeeting, setNewMeeting] = useState(false);
  const [generateOpen, setGenerateOpen] = useState(false);
  const [duplicateOpen, setDuplicateOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (p.get("generer") === "1") setGenerateOpen(true);
    const d = p.get("dato");
    if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) setRange({ start: startOfMonth(d), end: endOfMonth(d) });
    if (p.size) window.history.replaceState(null, "", "/skema");
  }, []);

  const idx = useMemo(() => (view ? new ViewIndex(view) : null), [view]);
  const scheduled = view?.meetings.filter((m) => m.status === "scheduled") ?? [];
  const planned = scheduled.filter((m) => view?.assignments.some((a) => a.meetingId === m.id));

  const shiftMonth = (dir: number) => {
    const s = startOfMonth(addMonths(range.start, dir));
    setRange({ start: s, end: endOfMonth(s) });
    setSelected(new Set());
  };

  /** Run an action that may require confirmation because a published schedule is affected. */
  const withPublishedConfirm = async <T,>(run: (confirmPublished: boolean) => Promise<T>): Promise<T | null> => {
    try {
      return await run(false);
    } catch (e) {
      if (e instanceof ApiError && e.code === "PUBLISHED_CONFIRM_REQUIRED") {
        const ok = await confirm({
          title: "Overskriv offentliggjort skema?",
          message: "Perioden indeholder et offentliggjort skema, som holdet måske allerede har set. Låste tildelinger bevares.",
          confirmLabel: "Overskriv",
          danger: true,
        });
        if (ok) return run(true);
        return null;
      }
      throw e;
    }
  };

  const regenerate = async (meetingIds?: string[]) => {
    setBusy(meetingIds ? "regen-selected" : "regen");
    try {
      const r = await withPublishedConfirm((confirmPublished) =>
        apiFetch<{ meetings: number; unassigned: number; conflicts: number; elapsedMs: number }>("/api/schedule/generate", {
          method: "POST",
          body: { start: range.start, end: range.end, meetingIds, confirmPublished },
        }),
      );
      if (r) {
        toast(
          `${r.meetings} ${r.meetings === 1 ? "møde" : "møder"} planlagt${r.unassigned ? ` · ${r.unassigned} ikke tildelt` : " · alle roller dækket"}.`,
          r.unassigned ? "warning" : "success",
        );
        setSelected(new Set());
        reload();
      }
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      setBusy(null);
    }
  };

  const toggleMeetingLock = async (m: Meeting) => {
    try {
      await apiFetch(`/api/meetings/${m.id}`, { method: "PATCH", body: { locked: !m.locked } });
      toast(m.locked ? "Mødet er låst op." : "Mødet er låst.");
      reload();
    } catch (e) {
      toast(errorMessage(e), "error");
    }
  };

  const setScheduleStatus = async (s: Schedule, status: Schedule["status"]) => {
    if (status === "published") {
      const conflicts = view?.conflicts.length ?? 0;
      const ok = await confirm({
        title: `Offentliggør ${s.name}?`,
        message: conflicts ? `Der er ${conflicts} konflikter i perioden. Vil du offentliggøre alligevel?` : "Skemaet markeres som offentliggjort og beskyttes mod utilsigtet regenerering.",
        confirmLabel: "Offentliggør",
      });
      if (!ok) return;
    }
    try {
      await apiFetch(`/api/schedules/${s.id}`, { method: "PATCH", body: { status } });
      toast(status === "published" ? "Skemaet er offentliggjort." : "Skemaet er gjort til kladde.");
      reload();
    } catch (e) {
      toast(errorMessage(e), "error");
    }
  };

  const deleteSchedule = async (s: Schedule) => {
    const ok = await confirm({ title: `Slet ${s.name}?`, message: `${s.status === "published" ? "Skemaet er offentliggjort. " : ""}Hele skemaet fra ${s.startDate} til ${s.endDate} slettes. Møder, låste tildelinger og alle opgaver på låste møder bevares. Handlingen kan ikke fortrydes.`, confirmLabel: "Slet skema", danger: true });
    if (!ok) return;
    try {
      await apiFetch(`/api/schedules/${s.id}?status=${s.status}`, { method: "DELETE" });
      toast("Skemaet er slettet.");
      reload();
    } catch (e) {
      toast(errorMessage(e), "error");
    }
  };

  const exportFile = (format: "pdf" | "xlsx" | "csv") => {
    const a = document.createElement("a");
    a.href = `/api/export?format=${format}&start=${range.start}&end=${range.end}`;
    a.download = "";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setExportOpen(false);
  };

  const syncSheets = async () => {
    setExportOpen(false);
    setBusy("sheets");
    const run = (force: boolean) => apiFetch<{ rows: number }>("/api/sheets", { method: "POST", body: { start: range.start, end: range.end, force } });
    try {
      let r: { rows: number } | null = null;
      try {
        r = await run(false);
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) {
          const ok = await confirm({ title: "Arket er ændret", message: e.message, confirmLabel: "Overskriv arket", danger: true });
          if (ok) r = await run(true);
        } else throw e;
      }
      if (r) toast(`${r.rows} møder er synkroniseret til Google Sheets.`);
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      setBusy(null);
    }
  };

  const toggleSelect = (id: string) => setSelected((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  });

  const noRoles = view && view.roles.filter((r) => r.active).length === 0;

  return (
    <>
      <PageHeader
        title="Skema"
        description="Generér, redigér og offentliggør AV-skemaet."
        actions={
          <>
            <div className="relative">
              <Button icon={<Download className="size-4" />} onClick={() => setExportOpen(!exportOpen)} aria-expanded={exportOpen} aria-haspopup="menu" loading={busy === "sheets"}>
                Eksportér
              </Button>
              {exportOpen && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setExportOpen(false)} />
                  <div role="menu" className="absolute right-0 z-20 mt-2 w-60 rounded-xl border border-line bg-surface p-1.5 shadow-lg">
                    {[
                      { f: "pdf" as const, label: "PDF", icon: FileText },
                      { f: "xlsx" as const, label: "Excel", icon: FileSpreadsheet },
                      { f: "csv" as const, label: "CSV", icon: Table2 },
                    ].map(({ f, label, icon: Icon }) => (
                      <button key={f} role="menuitem" onClick={() => exportFile(f)} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm hover:bg-surface-2">
                        <Icon className="size-4 text-muted" /> {label}
                      </button>
                    ))}
                    <div className="my-1 border-t border-line" />
                    <button role="menuitem" onClick={syncSheets} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm hover:bg-surface-2">
                      <Sheet className="size-4 text-muted" /> Synkronisér til Google Sheets
                    </button>
                  </div>
                </>
              )}
            </div>
            <Button icon={<Copy className="size-4" />} onClick={() => setDuplicateOpen(true)}>Duplikér</Button>
            <Button variant="primary" icon={<Wand2 className="size-4" />} onClick={() => setGenerateOpen(true)} disabled={!!noRoles}>
              Generér skema
            </Button>
          </>
        }
      />

      {/* Range & view controls */}
      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          {!custom ? (
            <>
              <Button variant="ghost" size="icon" onClick={() => shiftMonth(-1)} aria-label="Forrige måned"><ChevronLeft className="size-4" /></Button>
              <h2 className="min-w-36 text-center text-base font-semibold">{monthLabelDa(range.start)}</h2>
              <Button variant="ghost" size="icon" onClick={() => shiftMonth(1)} aria-label="Næste måned"><ChevronRight className="size-4" /></Button>
              <Button size="sm" variant="ghost" onClick={() => { setRange({ start: startOfMonth(today), end: endOfMonth(today) }); }}>I dag</Button>
            </>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Input type="date" aria-label="Fra" className="h-9 w-auto" value={range.start} onChange={(e) => e.target.value && setRange({ start: e.target.value, end: range.end < e.target.value ? e.target.value : range.end })} />
              <span className="text-muted">–</span>
              <Input type="date" aria-label="Til" className="h-9 w-auto" min={range.start} value={range.end} onChange={(e) => e.target.value && setRange({ ...range, end: e.target.value })} />
            </div>
          )}
          <Button size="sm" variant="ghost" onClick={() => {
            if (custom) setRange({ start: startOfMonth(range.start), end: endOfMonth(range.start) });
            setCustom(!custom);
          }}>
            {custom ? "Månedsvisning" : "Tilpasset periode"}
          </Button>
        </div>
        <Segmented label="Visning" value={mode} onChange={setMode} options={[{ value: "table", label: "Tabel", icon: <Table2 className="size-3.5" /> }, { value: "calendar", label: "Kalender", icon: <CalendarDays className="size-3.5" /> }]} />
      </div>

      {error && <ErrorNote message={error} onRetry={reload} />}
      {loading && !view ? (
        <Spinner />
      ) : view && idx ? (
        <>
          {/* Status row */}
          <div className="mb-4 flex flex-col gap-3 xl:flex-row">
            <Card className="flex flex-1 flex-wrap items-center gap-x-6 gap-y-3 px-5 py-3.5">
              {view.schedules.length === 0 ? (
                <span className="text-sm text-muted">{planned.length ? "Ingen skemaperiode" : "Perioden er ikke planlagt endnu."}</span>
              ) : (
                view.schedules.map((s) => (
                  <div key={s.id} className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium">{s.name}</span>
                    {s.status === "published" ? <Badge tone="success">Offentliggjort</Badge> : <Badge tone="warning">Kladde</Badge>}
                    {s.status === "draft" ? (
                      <>
                        <Button size="sm" variant="soft" onClick={() => setScheduleStatus(s, "published")}>Offentliggør</Button>

                      </>
                    ) : (
                      <Button size="sm" variant="ghost" onClick={() => setScheduleStatus(s, "draft")}>Gør til kladde</Button>
                    )}
                    <Button size="sm" variant="ghost" onClick={() => deleteSchedule(s)}>Slet skema</Button>
                  </div>
                ))
              )}
              <div className="ml-auto flex flex-wrap items-center gap-4 text-[13px] text-muted">
                <span>{scheduled.length} møder</span>
                <span>{view.assignments.filter((a) => !a.memberId && scheduled.some((m) => m.id === a.meetingId)).length} ikke tildelt</span>
                <span className={cn(view.conflicts.length > 0 && "font-medium text-danger")}>{view.conflicts.length} konflikter</span>
              </div>
            </Card>
            {selected.size > 0 && (
              <Card className="flex items-center gap-3 px-5 py-3">
                <span className="text-sm">{selected.size} valgt</span>
                <Button size="sm" variant="primary" icon={<RefreshCw className="size-3.5" />} loading={busy === "regen-selected"} onClick={() => regenerate([...selected])}>Regenerér valgte</Button>
                <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Ryd</Button>
              </Card>
            )}
          </div>

          {view.conflicts.length > 0 && (
            <details className="mb-4 rounded-2xl border border-danger/30 bg-danger-soft px-5 py-3 text-sm text-danger">
              <summary className="flex cursor-pointer items-center gap-2 font-medium"><AlertTriangle className="size-4" /> {view.conflicts.length} konflikter i perioden</summary>
              <ul className="mt-2 flex flex-col gap-1 pl-6">
                {view.conflicts.map((c, i) => {
                  const m = view.meetings.find((x) => x.id === c.meetingId);
                  return <li key={i}><span className="tabular">{m ? formatShortDa(m.date) : ""}</span> · {c.message}</li>;
                })}
              </ul>
            </details>
          )}

          {noRoles ? (
            <Card>
              <EmptyState icon={<Sparkles className="size-6" />} title="Opret roller først" description="Skemaets kolonner bygges ud fra de roller, du opretter." action={<Link href="/roller" className="inline-flex h-10 items-center rounded-xl bg-primary px-4 text-sm font-medium text-white hover:bg-primary-strong">Gå til Roller</Link>} />
            </Card>
          ) : view.meetings.length === 0 ? (
            <Card>
              <EmptyState icon={<CalendarDays className="size-6" />} title="Ingen møder i perioden" description="Kontrollér mødedagene under Indstillinger, eller opret et ekstraordinært møde." action={<Button icon={<CalendarPlus className="size-4" />} onClick={() => setNewMeeting(true)}>Ekstraordinært møde</Button>} />
            </Card>
          ) : mode === "table" ? (
            <ScheduleTable idx={idx} selected={selected} onToggle={toggleSelect} onSlot={setSlot} onMeeting={setMeetingEdit} onLock={toggleMeetingLock} onRegenerate={(id) => regenerate([id])} />
          ) : (
            <ScheduleCalendar idx={idx} range={range} onSlot={setSlot} onMeeting={setMeetingEdit} />
          )}

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <Legend />
            <div className="flex gap-2">
              <Button size="sm" icon={<CalendarPlus className="size-4" />} onClick={() => setNewMeeting(true)}>Ekstraordinært møde</Button>
              {planned.length > 0 && <Button size="sm" icon={<RefreshCw className="size-4" />} loading={busy === "regen"} onClick={() => regenerate()}>Regenerér hele perioden</Button>}
            </div>
          </div>
        </>
      ) : null}

      {slot && idx && <SlotDialog idx={idx} target={slot} onClose={() => setSlot(null)} onChanged={reload} />}
      {meetingEdit && view && <MeetingDialog meeting={meetingEdit} roles={view.roles.filter((r) => r.sortOrder !== 999)} onClose={() => setMeetingEdit(null)} onChanged={reload} />}
      {newMeeting && <NewMeetingDialog defaultDate={range.start > today ? range.start : today} onClose={() => setNewMeeting(false)} onChanged={reload} />}
      {generateOpen && (
        <GenerateDialog
          initial={range}
          onClose={() => setGenerateOpen(false)}
          run={async (start, end) => {
            const r = await withPublishedConfirm((confirmPublished) =>
              apiFetch<{ meetings: number; unassigned: number }>("/api/schedule/generate", { method: "POST", body: { start, end, confirmPublished } }),
            );
            if (r) {
              toast(`Skema genereret: ${r.meetings} møder${r.unassigned ? `, ${r.unassigned} roller ikke tildelt` : ", alle roller dækket"}.`, r.unassigned ? "warning" : "success");
              setCustom(!(start === startOfMonth(start) && end === endOfMonth(start)));
              setRange({ start, end });
              reload();
            }
            return !!r;
          }}
        />
      )}
      {duplicateOpen && (
        <DuplicateDialog
          target={range}
          onClose={() => setDuplicateOpen(false)}
          run={async (source) => {
            const r = await withPublishedConfirm((confirmPublished) =>
              apiFetch<{ copied: number; skipped: number }>("/api/schedule/duplicate", {
                method: "POST",
                body: { sourceStart: source.start, sourceEnd: source.end, targetStart: range.start, targetEnd: range.end, confirmPublished },
              }),
            );
            if (r) {
              toast(`${r.copied} tildelinger kopieret${r.skipped ? `, ${r.skipped} kunne ikke kopieres` : ""}.`, r.skipped ? "warning" : "success");
              reload();
            }
            return !!r;
          }}
        />
      )}
    </>
  );
}

function Legend() {
  return (
    <div className="flex flex-wrap items-center gap-4 text-xs text-muted">
      <span className="flex items-center gap-1.5"><span className="h-3 w-5 rounded bg-surface-2 ring-1 ring-line" /> Tildelt</span>
      <span className="flex items-center gap-1.5"><span className="h-3 w-5 rounded border border-dashed border-warning bg-warning-soft" /> Ikke tildelt</span>
      <span className="flex items-center gap-1.5"><Lock className="size-3 text-primary" /> Låst</span>
      <span className="flex items-center gap-1.5"><span className="h-3 w-5 rounded border border-danger/50 bg-danger-soft" /> Konflikt</span>
    </div>
  );
}

function MeetingMenu({ m, onMeeting, onLock, onRegenerate }: { m: Meeting; onMeeting: () => void; onLock: () => void; onRegenerate: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <Button variant="ghost" size="icon" onClick={() => setOpen(!open)} aria-label={`Handlinger for ${formatDateDa(m.date)}`} aria-haspopup="menu" aria-expanded={open}>
        <MoreHorizontal className="size-4" />
      </Button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div role="menu" className="absolute right-0 z-20 mt-1 w-52 rounded-xl border border-line bg-surface p-1.5 text-sm shadow-lg">
            {m.status === "scheduled" && (
              <>
                <button role="menuitem" disabled={m.locked} onClick={() => { setOpen(false); onRegenerate(); }} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left hover:bg-surface-2 disabled:opacity-50">
                  <RefreshCw className="size-4 text-muted" /> Regenerér møde
                </button>
                <button role="menuitem" onClick={() => { setOpen(false); onLock(); }} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left hover:bg-surface-2">
                  {m.locked ? <Unlock className="size-4 text-muted" /> : <Lock className="size-4 text-muted" />} {m.locked ? "Lås mødet op" : "Lås mødet"}
                </button>
              </>
            )}
            <button role="menuitem" onClick={() => { setOpen(false); onMeeting(); }} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left hover:bg-surface-2">
              <Settings2 className="size-4 text-muted" /> Mødeindstillinger
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function ScheduleTable({
  idx, selected, onToggle, onSlot, onMeeting, onLock, onRegenerate,
}: {
  idx: ViewIndex;
  selected: Set<string>;
  onToggle: (id: string) => void;
  onSlot: (s: SlotRef) => void;
  onMeeting: (m: Meeting) => void;
  onLock: (m: Meeting) => void;
  onRegenerate: (id: string) => void;
}) {
  const today = todayISO();
  const cols = idx.columns;
  const cell = (m: Meeting, r: Role, compact = false) => {
    if (m.status === "cancelled") return null;
    const slots = idx.slotsFor(m, r.id);
    if (!slots.length) return <span className="px-2 text-[13px] text-muted/60">–</span>;
    return (
      <div className="flex flex-col gap-1">
        {slots.map((s) => <SlotButton key={s} idx={idx} meeting={m} role={r} slot={s} compact={compact} onOpen={() => onSlot({ meeting: m, role: r, slot: s })} />)}
      </div>
    );
  };
  return (
    <>
      {/* Desktop/tablet table */}
      <Card className="hidden overflow-x-auto md:block">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-line bg-surface-2 text-left text-xs font-medium text-muted">
              <th className="w-10 px-3 py-3"><span className="sr-only">Vælg</span></th>
              <th className="sticky left-0 bg-surface-2 px-3 py-3">Dato</th>
              <th className="px-3 py-3">Ugedag</th>
              {cols.map((r) => (
                <th key={r.id} className="min-w-36 px-3 py-3">
                  <span className="flex items-center gap-1.5"><RoleDot color={r.color} />{r.name}</span>
                </th>
              ))}
              <th className="w-12 px-3 py-3"><span className="sr-only">Handlinger</span></th>
            </tr>
          </thead>
          <tbody>
            {idx.view.meetings.map((m) => {
              const cancelled = m.status === "cancelled";
              return (
                <tr key={m.id} className={cn("border-b border-line last:border-0 align-top", m.date < today && "opacity-70", cancelled && "bg-surface-2/60")}>
                  <td className="px-3 py-3">
                    {!cancelled && (
                      <input type="checkbox" aria-label={`Vælg møde ${formatDateDa(m.date)}`} checked={selected.has(m.id)} onChange={() => onToggle(m.id)} className="size-4 accent-[var(--primary)]" />
                    )}
                  </td>
                  <td className="sticky left-0 bg-surface px-3 py-3">
                    <div className="tabular font-medium">{formatShortDa(m.date)}</div>
                    <div className="text-xs text-muted">{m.startTime}</div>
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex flex-col gap-1">
                      <span>{WEEKDAYS_DA[weekdayOf(m.date)]}</span>
                      <span className="flex flex-wrap gap-1">
                        {m.kind === "extra" && <Badge tone="primary">Ekstra</Badge>}
                        {cancelled && <Badge tone="danger">Aflyst</Badge>}
                        {m.locked && <Badge tone="primary"><Lock className="size-3" /> Låst</Badge>}
                        {m.title && <span className="text-xs text-muted">{m.title}</span>}
                      </span>
                    </div>
                  </td>
                  {cols.map((r) => <td key={r.id} className="px-3 py-2.5">{cell(m, r)}</td>)}
                  <td className="px-2 py-2.5">
                    <MeetingMenu m={m} onMeeting={() => onMeeting(m)} onLock={() => onLock(m)} onRegenerate={() => onRegenerate(m.id)} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>

      {/* Mobile cards */}
      <div className="flex flex-col gap-3 md:hidden">
        {idx.view.meetings.map((m) => (
          <Card key={m.id} className={cn("p-4", m.status === "cancelled" && "opacity-70")}>
            <div className="mb-3 flex items-start justify-between gap-2">
              <div className="flex items-start gap-3">
                {m.status === "scheduled" && (
                  <input type="checkbox" aria-label={`Vælg møde ${formatDateDa(m.date)}`} checked={selected.has(m.id)} onChange={() => onToggle(m.id)} className="mt-1 size-4 accent-[var(--primary)]" />
                )}
                <div>
                  <p className="font-semibold">{WEEKDAYS_DA[weekdayOf(m.date)]} {formatDateDa(m.date, { year: false })}</p>
                  <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
                    {m.startTime}
                    {m.kind === "extra" && <Badge tone="primary">Ekstra</Badge>}
                    {m.status === "cancelled" && <Badge tone="danger">Aflyst</Badge>}
                    {m.locked && <Badge tone="primary"><Lock className="size-3" /> Låst</Badge>}
                    {m.title}
                  </p>
                </div>
              </div>
              <MeetingMenu m={m} onMeeting={() => onMeeting(m)} onLock={() => onLock(m)} onRegenerate={() => onRegenerate(m.id)} />
            </div>
            {m.status === "scheduled" && (
              <dl className="flex flex-col gap-2">
                {cols.filter((r) => idx.slotsFor(m, r.id).length).map((r) => (
                  <div key={r.id} className="grid grid-cols-[96px_1fr] items-start gap-2">
                    <dt className="flex items-center gap-1.5 pt-1.5 text-[13px] text-muted"><RoleDot color={r.color} />{r.name}</dt>
                    <dd>{cell(m, r)}</dd>
                  </div>
                ))}
              </dl>
            )}
          </Card>
        ))}
      </div>
    </>
  );
}

function ScheduleCalendar({ idx, range, onSlot, onMeeting }: { idx: ViewIndex; range: { start: string; end: string }; onSlot: (s: SlotRef) => void; onMeeting: (m: Meeting) => void }) {
  const months: string[] = [];
  for (let m = startOfMonth(range.start); m <= range.end; m = addMonths(m, 1)) months.push(m);
  const byDate = new Map<string, Meeting[]>();
  for (const m of idx.view.meetings) byDate.set(m.date, [...(byDate.get(m.date) ?? []), m]);
  return (
    <div className="flex flex-col gap-6">
      {months.map((month) => (
        <div key={month}>
          {months.length > 1 && <h3 className="mb-2 text-sm font-semibold">{monthLabelDa(month)}</h3>}
          <MonthGrid
            month={month}
            renderDay={(d) => {
              if (d < range.start || d > range.end) return null;
              return (byDate.get(d) ?? []).map((m) => (
                <div key={m.id} className={cn("mb-1 rounded-lg border border-line bg-surface p-1", m.status === "cancelled" && "opacity-60")}>
                  <button type="button" onClick={() => onMeeting(m)} className="mb-0.5 flex w-full items-center justify-between gap-1 px-0.5 text-[11px] font-medium text-muted hover:text-ink">
                    <span>{m.startTime}{m.kind === "extra" ? " · Ekstra" : ""}</span>
                    {m.locked && <Lock className="size-3 text-primary" aria-label="Låst" />}
                  </button>
                  {m.status === "cancelled" ? (
                    <span className="px-0.5 text-[11px] text-danger">Aflyst</span>
                  ) : (
                    <div className="flex flex-col gap-0.5">
                      {idx.columns.flatMap((r) =>
                        idx.slotsFor(m, r.id).map((s) => (
                          <div key={r.id + s} className="flex items-center gap-1">
                            <RoleDot color={r.color} className="size-1.5" />
                            <SlotButton idx={idx} meeting={m} role={r} slot={s} compact onOpen={() => onSlot({ meeting: m, role: r, slot: s })} />
                          </div>
                        )),
                      )}
                    </div>
                  )}
                </div>
              ));
            }}
          />
        </div>
      ))}
    </div>
  );
}

function GenerateDialog({ initial, onClose, run }: { initial: { start: string; end: string }; onClose: () => void; run: (start: string, end: string) => Promise<boolean> }) {
  const [start, setStart] = useState(initial.start);
  const [end, setEnd] = useState(initial.end);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const presets = [0, 1, 2].map((n) => {
    const s = startOfMonth(addMonths(todayISO(), n));
    return { label: monthLabelDa(s), start: s, end: endOfMonth(s) };
  });
  const submit = async () => {
    if (end < start) return setError("Slutdatoen skal være efter startdatoen.");
    setBusy(true);
    setError(null);
    try {
      if (await run(start, end)) onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title="Generér skema"
      description="Planlægningen overholder kvalifikationer, fravær, kombinationsregler og ægtefællebegrænsninger og fordeler opgaverne retfærdigt. Låste tildelinger bevares."
      footer={<><Button onClick={onClose}>Annullér</Button><Button variant="primary" icon={<Wand2 className="size-4" />} loading={busy} onClick={submit}>Generér</Button></>}
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap gap-2">
          {presets.map((p) => (
            <Button key={p.start} size="sm" variant={start === p.start && end === p.end ? "soft" : "secondary"} onClick={() => { setStart(p.start); setEnd(p.end); }}>
              {p.label}
            </Button>
          ))}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Startdato" htmlFor="g-start"><Input id="g-start" type="date" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
          <Field label="Slutdato" htmlFor="g-end"><Input id="g-end" type="date" min={start} value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
        </div>
        <p className="text-xs text-muted">Eksisterende ulåste tildelinger i perioden erstattes. Periode: {formatDateDa(start)} – {formatDateDa(end)}.</p>
        {error && <ErrorNote message={error} />}
      </div>
    </Modal>
  );
}

function DuplicateDialog({ target, onClose, run }: { target: { start: string; end: string }; onClose: () => void; run: (source: { start: string; end: string }) => Promise<boolean> }) {
  const prev = startOfMonth(addMonths(target.start, -1));
  const [start, setStart] = useState(prev);
  const [end, setEnd] = useState(endOfMonth(prev));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      if (await run({ start, end })) onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title="Duplikér tidligere skema"
      description={`Kopierer tildelinger til ${formatDateDa(target.start)} – ${formatDateDa(target.end)}. Møder matches efter ugedag og rækkefølge. Personer, der ikke længere kan tage opgaven, springes over.`}
      footer={<><Button onClick={onClose}>Annullér</Button><Button variant="primary" icon={<Copy className="size-4" />} loading={busy} onClick={submit}>Duplikér</Button></>}
    >
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Kilde fra" htmlFor="d-start"><Input id="d-start" type="date" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
          <Field label="Kilde til" htmlFor="d-end"><Input id="d-end" type="date" min={start} value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
        </div>
        {error && <ErrorNote message={error} />}
      </div>
    </Modal>
  );
}

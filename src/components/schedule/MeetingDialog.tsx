"use client";

import { useState } from "react";
import { Ban, RotateCcw, Trash2 } from "lucide-react";
import { apiFetch } from "@/lib/client/api";
import type { Meeting, Role } from "@/lib/types";
import { formatDateDa, weekdayOf } from "@/lib/dates";
import { Button, ErrorNote, Field, Input, Modal, RoleDot, Switch, useFeedback } from "../ui";
import { errorMessage } from "../common";

/** Edit a single meeting: date, time, title, role overrides, cancel, lock, delete. */
export function MeetingDialog({ meeting, roles, onClose, onChanged }: { meeting: Meeting; roles: Role[]; onClose: () => void; onChanged: () => void }) {
  const { toast, confirm } = useFeedback();
  const [date, setDate] = useState(meeting.date);
  const [time, setTime] = useState(meeting.startTime);
  const [title, setTitle] = useState(meeting.title ?? "");
  const [note, setNote] = useState(meeting.note ?? "");
  const [locked, setLocked] = useState(meeting.locked);
  const [overrides, setOverrides] = useState<Record<string, number | "">>(() => Object.fromEntries(meeting.overrides.map((o) => [o.roleId, o.count])));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const defaultFor = (r: Role) => (!r.active ? 0 : meeting.kind === "extra" || r.weekdays.includes(weekdayOf(date)) ? r.requiredCount : 0);
  const activeRoles = roles.filter((r) => r.active || overrides[r.id] !== undefined);

  const patch = async (body: Record<string, unknown>, message: string) => {
    setSaving(true);
    setError(null);
    try {
      await apiFetch(`/api/meetings/${meeting.id}`, { method: "PATCH", body });
      toast(message);
      onChanged();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const save = () =>
    patch(
      {
        date,
        startTime: time,
        title: title.trim() || null,
        note: note.trim() || null,
        locked,
        overrides: Object.entries(overrides)
          .filter(([, v]) => v !== "")
          .map(([roleId, count]) => ({ roleId, count: Number(count) })),
      },
      "Mødet er gemt.",
    );

  const cancel = async () => {
    const ok = await confirm({
      title: "Aflys mødet?",
      message: "Ulåste tildelinger fjernes. Mødet kan gendannes senere.",
      confirmLabel: "Aflys møde",
      danger: true,
    });
    if (ok) patch({ status: "cancelled" }, "Mødet er aflyst.");
  };

  const remove = async () => {
    if (!(await confirm({ title: "Slet ekstraordinært møde?", message: "Mødet og dets tildelinger slettes permanent.", confirmLabel: "Slet", danger: true }))) return;
    try {
      await apiFetch(`/api/meetings/${meeting.id}`, { method: "DELETE" });
      toast("Mødet er slettet.");
      onChanged();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={`Møde ${formatDateDa(meeting.date, { weekday: true })}`}
      description={meeting.kind === "extra" ? "Ekstraordinært møde" : meeting.originDate && meeting.originDate !== meeting.date ? `Flyttet fra ${formatDateDa(meeting.originDate)}` : "Fast møde"}
      footer={
        <>
          {meeting.kind === "extra" ? (
            <Button variant="ghost" icon={<Trash2 className="size-4" />} onClick={remove} className="mr-auto">Slet</Button>
          ) : meeting.status === "scheduled" ? (
            <Button variant="ghost" icon={<Ban className="size-4" />} onClick={cancel} className="mr-auto">Aflys</Button>
          ) : (
            <Button variant="soft" icon={<RotateCcw className="size-4" />} onClick={() => patch({ status: "scheduled" }, "Mødet er gendannet.")} className="mr-auto">Gendan</Button>
          )}
          <Button onClick={onClose}>Annullér</Button>
          <Button variant="primary" onClick={save} loading={saving}>Gem</Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Dato" htmlFor="mt-date"><Input id="mt-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Tidspunkt" htmlFor="mt-time"><Input id="mt-time" type="time" value={time} onChange={(e) => setTime(e.target.value)} /></Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Titel (valgfri)" htmlFor="mt-title"><Input id="mt-title" value={title} maxLength={120} placeholder="fx Kredsstævne" onChange={(e) => setTitle(e.target.value)} /></Field>
          <Field label="Note (valgfri)" htmlFor="mt-note"><Input id="mt-note" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></Field>
        </div>
        <Field label="Roller på dette møde" hint="Tom = standard for ugedagen. Angiv 0 for at fjerne rollen fra mødet.">
          <div className="flex flex-col divide-y divide-line rounded-xl border border-line">
            {activeRoles.map((r) => (
              <div key={r.id} className="flex items-center justify-between gap-3 px-3 py-2">
                <span className="flex items-center gap-2 text-sm"><RoleDot color={r.color} />{r.name}</span>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-muted">Standard {defaultFor(r)}</span>
                  <Input
                    type="number"
                    min={0}
                    max={20}
                    aria-label={`Antal ${r.name}`}
                    className="h-8 w-20"
                    value={overrides[r.id] ?? ""}
                    placeholder={String(defaultFor(r))}
                    onChange={(e) => setOverrides({ ...overrides, [r.id]: e.target.value === "" ? "" : Math.max(0, Math.min(20, Number(e.target.value))) })}
                  />
                </div>
              </div>
            ))}
          </div>
        </Field>
        <Switch checked={locked} onChange={setLocked} label="Lås hele mødet" description="Låste møder ændres ikke ved generering." />
        {error && <ErrorNote message={error} />}
      </div>
    </Modal>
  );
}

export function NewMeetingDialog({ defaultDate, onClose, onChanged }: { defaultDate: string; onClose: () => void; onChanged: () => void }) {
  const { toast } = useFeedback();
  const [date, setDate] = useState(defaultDate);
  const [time, setTime] = useState("19:00");
  const [title, setTitle] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await apiFetch("/api/meetings", { method: "POST", body: { date, startTime: time, title: title.trim() || null } });
      toast("Det ekstraordinære møde er oprettet.");
      onChanged();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title="Ekstraordinært møde"
      description="Kræver som standard alle aktive roller. Tilpas rollerne bagefter under mødets indstillinger."
      size="sm"
      footer={<><Button onClick={onClose}>Annullér</Button><Button variant="primary" onClick={save} loading={saving}>Opret</Button></>}
    >
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-4">
          <Field label="Dato" htmlFor="nm-date"><Input id="nm-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Tidspunkt" htmlFor="nm-time"><Input id="nm-time" type="time" value={time} onChange={(e) => setTime(e.target.value)} /></Field>
        </div>
        <Field label="Titel (valgfri)" htmlFor="nm-title"><Input id="nm-title" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} /></Field>
        {error && <ErrorNote message={error} />}
      </div>
    </Modal>
  );
}

"use client";

import { useState } from "react";
import { AlertTriangle, ArrowLeftRight, Check, Lock, Unlock, UserMinus } from "lucide-react";
import { ApiError, apiFetch, useApi } from "@/lib/client/api";
import type { CandidateInfo } from "@/lib/scheduler/types";
import type { ConflictDTO } from "@/lib/types";
import { formatDateDa } from "@/lib/dates";
import { Badge, Button, ErrorNote, Field, Modal, Select, Spinner, cn, useFeedback } from "../ui";
import { errorMessage } from "../common";
import { slotKey, type SlotRef, type ViewIndex } from "./helpers";

export function SlotDialog({ idx, target, onClose, onChanged }: { idx: ViewIndex; target: SlotRef; onClose: () => void; onChanged: () => void }) {
  const { meeting, role, slot } = target;
  const { toast, confirm } = useFeedback();
  const url = `/api/assignments/candidates?meetingId=${meeting.id}&roleId=${role.id}&slot=${slot}`;
  const { data: candidates, error, loading } = useApi<CandidateInfo[]>(url);
  const [busy, setBusy] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [swapWith, setSwapWith] = useState("");
  const a = idx.get(meeting.id, role.id, slot);
  const current = idx.name(a?.memberId);
  const locked = !!a?.locked;
  const conflicts = idx.slotConflicts(meeting.id, role.id, slot);

  const withForce = async (label: string, run: (force: boolean) => Promise<unknown>) => {
    setBusy(label);
    try {
      await run(false);
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.status === 422) {
        const list = ((e.details as { conflicts?: ConflictDTO[] })?.conflicts ?? []).map((c) => c.message);
        const ok = await confirm({
          title: "Ændringen bryder reglerne",
          message: (
            <div className="flex flex-col gap-2">
              <ul className="list-disc pl-5 text-danger">{list.map((m) => <li key={m}>{m}</li>)}</ul>
              <p>Vil du gennemføre ændringen alligevel? Den vises som en konflikt i skemaet.</p>
            </div>
          ),
          confirmLabel: "Gennemfør alligevel",
          danger: true,
        });
        if (ok) {
          try {
            await run(true);
            return true;
          } catch (e2) {
            toast(errorMessage(e2), "error");
          }
        }
      } else toast(errorMessage(e), "error");
      return false;
    } finally {
      setBusy(null);
    }
  };

  const assign = async (memberId: string | null) => {
    const ok = await withForce(memberId ?? "remove", (force) =>
      apiFetch("/api/assignments", { method: "PUT", body: { meetingId: meeting.id, roleId: role.id, slot, memberId, force } }),
    );
    if (ok) {
      toast(memberId ? `${idx.name(memberId)} er sat på ${role.name}.` : "Tildelingen er fjernet.");
      onChanged();
      onClose();
    }
  };

  const toggleLock = async () => {
    setBusy("lock");
    try {
      await apiFetch("/api/assignments/lock", { method: "PATCH", body: { meetingId: meeting.id, roleId: role.id, slot, locked: !locked } });
      toast(locked ? "Tildelingen er låst op." : "Tildelingen er låst og bevares ved ny generering.");
      onChanged();
      onClose();
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      setBusy(null);
    }
  };

  const swap = async () => {
    const [mId, rId, s] = swapWith.split("|");
    const ok = await withForce("swap", (force) =>
      apiFetch("/api/assignments/swap", { method: "POST", body: { a: { meetingId: meeting.id, roleId: role.id, slot }, b: { meetingId: mId, roleId: rId, slot: Number(s) }, force } }),
    );
    if (ok) {
      toast("Personerne er byttet.");
      onChanged();
      onClose();
    }
  };

  // Swap options: other filled slots in the visible range (same meeting first)
  const swapOptions = idx.view.meetings
    .filter((m) => m.status === "scheduled" && !m.locked)
    .flatMap((m) =>
      idx.columns.flatMap((r) =>
        idx.slotsFor(m, r.id).map((s) => ({ m, r, s, a: idx.get(m.id, r.id, s) })),
      ),
    )
    .filter((o) => o.a?.memberId && !o.a.locked && slotKey(o.m.id, o.r.id, o.s) !== slotKey(meeting.id, role.id, slot))
    .sort((x, y) => (x.m.id === meeting.id ? -1 : 0) - (y.m.id === meeting.id ? -1 : 0) || (x.m.date < y.m.date ? -1 : 1));

  const eligible = (candidates ?? []).filter((c) => c.eligible);
  const blocked = (candidates ?? []).filter((c) => !c.eligible);
  const disabled = locked || meeting.locked;

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={`${role.name} · ${formatDateDa(meeting.date, { weekday: true })}`}
      description={
        <span className="flex flex-wrap items-center gap-2">
          {current ? <>Tildelt: <strong className="text-ink">{current}</strong></> : <>Ikke tildelt{a?.reason ? ` – ${a.reason}` : ""}</>}
          {locked && <Badge tone="primary"><Lock className="size-3" /> Låst</Badge>}
          {meeting.locked && <Badge tone="primary"><Lock className="size-3" /> Mødet er låst</Badge>}
        </span>
      }
      footer={
        <>
          {current && !disabled && (
            <Button variant="ghost" icon={<UserMinus className="size-4" />} loading={busy === "remove"} onClick={() => assign(null)}>
              Fjern
            </Button>
          )}
          {!meeting.locked && (
            <Button icon={locked ? <Unlock className="size-4" /> : <Lock className="size-4" />} loading={busy === "lock"} onClick={toggleLock}>
              {locked ? "Lås op" : "Lås"}
            </Button>
          )}
          <Button variant="primary" onClick={onClose}>Luk</Button>
        </>
      }
    >
      {conflicts.length > 0 && (
        <div className="mb-4 rounded-xl border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-danger">
          <p className="mb-1 flex items-center gap-2 font-medium"><AlertTriangle className="size-4" /> Konflikter</p>
          <ul className="list-disc pl-5">{conflicts.map((c) => <li key={c.message}>{c.message}</li>)}</ul>
        </div>
      )}
      {disabled && <p className="mb-4 rounded-xl bg-primary-soft px-4 py-3 text-sm text-primary-ink">Lås {meeting.locked ? "mødet" : "tildelingen"} op for at ændre den.</p>}
      {error && <ErrorNote message={error} />}
      {loading && !candidates ? (
        <Spinner label="Finder egnede personer…" />
      ) : (
        <div className="flex flex-col gap-5">
          <section>
            <h3 className="mb-2 text-sm font-semibold">Egnede personer <span className="font-normal text-muted">({eligible.length})</span></h3>
            {eligible.length === 0 ? (
              <p className="rounded-xl bg-surface-2 px-4 py-3 text-sm text-muted">Ingen kvalificerede og tilgængelige personer for denne plads.</p>
            ) : (
              <ul className="flex flex-col gap-1.5">
                {eligible.map((c, i) => (
                  <li key={c.memberId}>
                    <button
                      type="button"
                      disabled={disabled || !!busy || c.memberId === a?.memberId}
                      onClick={() => assign(c.memberId)}
                      className={cn(
                        "flex w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-colors disabled:cursor-default",
                        c.memberId === a?.memberId ? "border-primary bg-primary-soft" : "border-line hover:border-primary hover:bg-primary-soft/40",
                      )}
                    >
                      <span className="min-w-0">
                        <span className="flex items-center gap-2 text-sm font-medium">
                          {c.name}
                          {i === 0 && c.memberId !== a?.memberId && <Badge tone="success">Bedste valg</Badge>}
                          {c.memberId === a?.memberId && <Badge tone="primary"><Check className="size-3" /> Nuværende</Badge>}
                        </span>
                        {c.warnings.length > 0 && <span className="block text-xs text-warning">{c.warnings.join(" ")}</span>}
                      </span>
                      {busy === c.memberId && <span className="text-xs text-muted">Gemmer…</span>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {blocked.length > 0 && (
            <section>
              <button type="button" className="mb-2 text-sm font-semibold text-ink hover:text-primary" onClick={() => setShowAll(!showAll)} aria-expanded={showAll}>
                Kan ikke tildeles <span className="font-normal text-muted">({blocked.length}) · {showAll ? "skjul" : "vis hvorfor"}</span>
              </button>
              {showAll && (
                <ul className="flex flex-col gap-1.5">
                  {blocked.map((c) => (
                    <li key={c.memberId} className="flex items-start justify-between gap-3 rounded-xl border border-line px-3.5 py-2.5">
                      <span className="min-w-0">
                        <span className="text-sm font-medium text-muted">{c.name}</span>
                        <span className="block text-xs text-muted">{c.reasons.join(" ")}</span>
                      </span>
                      {!disabled && (
                        <Button size="sm" variant="ghost" onClick={() => assign(c.memberId)} loading={busy === c.memberId}>
                          Tildel alligevel
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {!disabled && swapOptions.length > 0 && (
            <section className="rounded-2xl border border-line p-4">
              <Field label="Byt med en anden tildeling" htmlFor="swap" hint="Personerne bytter plads. Ændringen valideres mod reglerne.">
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Select id="swap" value={swapWith} onChange={(e) => setSwapWith(e.target.value)}>
                    <option value="">Vælg tildeling …</option>
                    {swapOptions.map((o) => (
                      <option key={slotKey(o.m.id, o.r.id, o.s)} value={slotKey(o.m.id, o.r.id, o.s)}>
                        {o.m.id === meeting.id ? "Samme møde" : formatDateDa(o.m.date, { year: false })} · {o.r.name}: {idx.name(o.a!.memberId)}
                      </option>
                    ))}
                  </Select>
                  <Button icon={<ArrowLeftRight className="size-4" />} disabled={!swapWith} loading={busy === "swap"} onClick={swap}>
                    Byt
                  </Button>
                </div>
              </Field>
            </section>
          )}
        </div>
      )}
    </Modal>
  );
}

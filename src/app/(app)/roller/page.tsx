"use client";

import { useState } from "react";
import { ArrowDown, ArrowUp, Link2, Pencil, Plus, Tags, Trash2, Users2, Shuffle } from "lucide-react";
import { apiFetch, useApi } from "@/lib/client/api";
import type { MeetingDay, Role } from "@/lib/types";
import { WEEKDAYS_DA_SHORT, WEEKDAY_ORDER } from "@/lib/dates";
import { Badge, Button, Card, ChipToggle, EmptyState, ErrorNote, Field, Input, Modal, PageHeader, RoleDot, Spinner, Switch, Textarea, cn, useFeedback } from "@/components/ui";
import { errorMessage, ROLE_COLORS, toggle, WeekdayPicker } from "@/components/common";

type Draft = Omit<Role, "id" | "sortOrder" | "qualifiedCount"> & { id?: string };

const emptyDraft = (days: MeetingDay[]): Draft => ({
  name: "",
  description: "",
  color: ROLE_COLORS[0],
  requiredCount: 1,
  active: true,
  weekdays: days.filter((d) => d.active).map((d) => d.weekday),
  compatibleWith: [],
  partners: [],
});

export default function RolesPage() {
  const { data: roles, error, loading, reload, setData } = useApi<Role[]>("/api/roles");
  const { data: days } = useApi<MeetingDay[]>("/api/meeting-days");
  const { toast, confirm } = useFeedback();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const meetingDays = (days ?? []).filter((d) => d.active).map((d) => d.weekday);

  const open = (role?: Role) => {
    setFormError(null);
    setDraft(role ? { ...role, description: role.description ?? "" } : { ...emptyDraft(days ?? []), color: ROLE_COLORS[(roles?.length ?? 0) % ROLE_COLORS.length] });
  };

  const save = async () => {
    if (!draft) return;
    if (!draft.name.trim()) {
      setFormError("Rollen skal have et navn.");
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const payload = {
        name: draft.name,
        description: draft.description || null,
        color: draft.color,
        rotation: draft.rotation ?? "weekly",
        requiredCount: draft.requiredCount,
        active: draft.active,
        weekdays: draft.weekdays,
        compatibleWith: draft.compatibleWith,
        partners: draft.partners,
      };
      if (draft.id) await apiFetch(`/api/roles/${draft.id}`, { method: "PATCH", body: payload });
      else await apiFetch("/api/roles", { method: "POST", body: payload });
      toast(draft.id ? "Rollen er opdateret." : "Rollen er oprettet.");
      setDraft(null);
      reload();
    } catch (e) {
      setFormError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (role: Role) => {
    const ok = await confirm({
      title: `Slet ${role.name}?`,
      message: "Rollen fjernes fra fremtidige skemaer. Tidligere tildelinger bevares i historikken.",
      confirmLabel: "Slet rolle",
      danger: true,
    });
    if (!ok) return;
    try {
      const r = await apiFetch<{ result: string }>(`/api/roles/${role.id}`, { method: "DELETE" });
      toast(r.result === "archived" ? "Rollen er arkiveret. Historikken er bevaret." : "Rollen er slettet.");
      reload();
    } catch (e) {
      toast(errorMessage(e), "error");
    }
  };

  const move = async (index: number, dir: -1 | 1) => {
    if (!roles) return;
    const next = [...roles];
    const [r] = next.splice(index, 1);
    next.splice(index + dir, 0, r);
    setData(next);
    try {
      await apiFetch("/api/roles/reorder", { method: "POST", body: { ids: next.map((x) => x.id) } });
    } catch (e) {
      toast(errorMessage(e), "error");
      reload();
    }
  };

  const others = (roles ?? []).filter((r) => r.id !== draft?.id);
  const nameOf = (id: string) => roles?.find((r) => r.id === id)?.name ?? "";

  return (
    <>
      <PageHeader
        title="Roller"
        description="Definér de opgaver, der skal bemandes til møderne."
        actions={
          <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => open()} disabled={!days}>
            Ny rolle
          </Button>
        }
      />
      {error && <ErrorNote message={error} onRetry={reload} />}
      {loading && !roles ? (
        <Spinner />
      ) : roles && roles.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Tags className="size-6" />}
            title="Ingen roller endnu"
            description="Opret de roller, holdet dækker – fx Mixer, PC, Mikrofon eller Scene. Rollerne styrer skemaets kolonner."
            action={
              <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => open()} disabled={!days}>
                Opret første rolle
              </Button>
            }
          />
        </Card>
      ) : (
        <div className="grid gap-3">
          {roles?.map((role, i) => (
            <Card key={role.id} className={cn("p-4 sm:p-5", !role.active && "opacity-70")}>
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <div className="flex flex-col">
                    <Button variant="ghost" size="icon" className="h-6 w-7" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Flyt ${role.name} op`}>
                      <ArrowUp className="size-3.5" />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-6 w-7" onClick={() => move(i, 1)} disabled={i === roles.length - 1} aria-label={`Flyt ${role.name} ned`}>
                      <ArrowDown className="size-3.5" />
                    </Button>
                  </div>
                  <div className="mt-1 flex size-9 shrink-0 items-center justify-center rounded-xl" style={{ background: role.color + "1f" }}>
                    <RoleDot color={role.color} className="size-3" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-semibold">{role.name}</h2>
                      {!role.active && <Badge>Inaktiv</Badge>}
                      <Badge tone="primary">
                        {role.requiredCount} {role.requiredCount === 1 ? "person" : "personer"}
                      </Badge>
                    </div>
                    {role.description && <p className="mt-0.5 text-sm text-muted">{role.description}</p>}
                    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[13px] text-muted">
                      <span className="flex items-center gap-1">
                        {WEEKDAY_ORDER.filter((w) => role.weekdays.includes(w)).map((w) => (
                          <span key={w} className="rounded-md bg-surface-2 px-1.5 py-0.5 text-xs font-medium text-ink">
                            {WEEKDAYS_DA_SHORT[w]}
                          </span>
                        ))}
                        {role.weekdays.length === 0 && <span className="text-warning">Ingen mødedage</span>}
                      </span>
                      <span className={cn("flex items-center gap-1", role.qualifiedCount === 0 && "text-warning")}>
                        <Users2 className="size-3.5" aria-hidden />
                        {role.qualifiedCount} kvalificerede
                      </span>
                      {role.compatibleWith.length > 0 && (
                        <span className="flex items-center gap-1" title="Kan kombineres med">
                          <Shuffle className="size-3.5" aria-hidden />
                          {role.compatibleWith.map(nameOf).join(", ")}
                        </span>
                      )}
                      {role.partners.length > 0 && (
                        <span className="flex items-center gap-1" title="Partnerroller">
                          <Link2 className="size-3.5" aria-hidden />
                          {role.partners.map(nameOf).join(", ")}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                <div className="flex gap-2 self-end sm:self-center">
                  <Button size="sm" icon={<Pencil className="size-3.5" />} onClick={() => open(role)}>
                    Redigér
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => remove(role)} aria-label={`Slet ${role.name}`}>
                    <Trash2 className="size-4" />
                  </Button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Modal
        open={!!draft}
        onClose={() => setDraft(null)}
        title={draft?.id ? "Redigér rolle" : "Ny rolle"}
        footer={
          <>
            <Button onClick={() => setDraft(null)}>Annullér</Button>
            <Button variant="primary" onClick={save} loading={saving}>
              Gem
            </Button>
          </>
        }
      >
        {draft && (
          <form
            className="flex flex-col gap-5"
            onSubmit={(e) => {
              e.preventDefault();
              save();
            }}
          >
            <div className="grid gap-4 sm:grid-cols-[1fr_140px]">
              <Field label="Navn" htmlFor="role-name">
                <Input id="role-name" value={draft.name} maxLength={80} autoFocus onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="fx Mixer" />
              </Field>
              <Field label="Antal personer" htmlFor="role-count">
                <Input id="role-count" type="number" min={1} max={20} value={draft.requiredCount} onChange={(e) => setDraft({ ...draft, requiredCount: Math.max(1, Math.min(20, Number(e.target.value) || 1)) })} />
              </Field>
            </div>
            <Field label="Rotation" htmlFor="rotation">
              <select id="rotation" className="w-full rounded-xl border p-2 bg-transparent" value={draft.rotation ?? "weekly"}
                onChange={(e) => setDraft({ ...draft, rotation: e.target.value === "meeting" ? "meeting" : "weekly" })}>
                <option value="weekly">Samme person torsdag og søndag, hvis muligt</option>
                <option value="meeting">Skift person ved hvert møde</option>
              </select>
            </Field>
            <Field label="Beskrivelse (valgfri)" htmlFor="role-desc">
              <Textarea id="role-desc" rows={2} value={draft.description ?? ""} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
            </Field>
            <Field label="Farve">
              <div className="flex flex-wrap items-center gap-2">
                {ROLE_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setDraft({ ...draft, color: c })}
                    aria-label={`Farve ${c}`}
                    aria-pressed={draft.color.toLowerCase() === c.toLowerCase()}
                    className={cn("size-8 rounded-full border-2 transition", draft.color.toLowerCase() === c.toLowerCase() ? "border-ink scale-110" : "border-transparent")}
                    style={{ background: c }}
                  />
                ))}
                <input type="color" aria-label="Vælg egen farve" value={draft.color} onChange={(e) => setDraft({ ...draft, color: e.target.value.toUpperCase() })} className="h-8 w-10 cursor-pointer rounded-lg border border-line bg-surface" />
              </div>
            </Field>
            <Field label="Mødedage, der kræver rollen" hint="Prikken markerer de faste mødedage. Kan overstyres for enkelte møder i skemaet.">
              <WeekdayPicker value={draft.weekdays} onChange={(w) => setDraft({ ...draft, weekdays: w })} highlight={meetingDays} />
            </Field>
            {others.length > 0 && (
              <>
                <Field label="Kan kombineres med" hint="Samme person må have disse roller på samme møde. Som standard må en person kun have én rolle pr. møde.">
                  <div className="flex flex-wrap gap-1.5">
                    {others.map((r) => (
                      <ChipToggle key={r.id} color={r.color} selected={draft.compatibleWith.includes(r.id)} onClick={() => setDraft({ ...draft, compatibleWith: toggle(draft.compatibleWith, r.id) })}>
                        {r.name}
                      </ChipToggle>
                    ))}
                  </div>
                </Field>
                <Field label="Partnerroller" hint="Roller, der naturligt arbejder sammen. Bruges som forslag ved ægtefællebegrænsninger.">
                  <div className="flex flex-wrap gap-1.5">
                    {others.map((r) => (
                      <ChipToggle key={r.id} color={r.color} selected={draft.partners.includes(r.id)} onClick={() => setDraft({ ...draft, partners: toggle(draft.partners, r.id) })}>
                        {r.name}
                      </ChipToggle>
                    ))}
                  </div>
                </Field>
              </>
            )}
            <Switch checked={draft.active} onChange={(v) => setDraft({ ...draft, active: v })} label="Aktiv" description="Inaktive roller indgår ikke i nye skemaer." />
            {formError && <ErrorNote message={formError} />}
            <button type="submit" className="hidden" />
          </form>
        )}
      </Modal>
    </>
  );
}

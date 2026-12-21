"use client";

import { useEffect, useMemo, useState } from "react";
import { HeartHandshake, Pencil, Plus, Search, Trash2, UserPlus, Users } from "lucide-react";
import { apiFetch, useApi } from "@/lib/client/api";
import type { Member, MemberWithActivity, Role } from "@/lib/types";
import { formatDateDa, WEEKDAYS_DA_SHORT } from "@/lib/dates";
import {
  Badge, Button, Card, ChipToggle, EmptyState, ErrorNote, Field, Input, Modal, PageHeader, RoleDot, Segmented, Select, Spinner, Switch, Textarea, cn, useFeedback,
} from "@/components/ui";
import { errorMessage, toggle, WeekdayPicker } from "@/components/common";

type Draft = Omit<Member, "id"> & { id?: string };

const empty: Draft = { name: "", gender: "bror", active: true, notes: "", maxPerMonth: null, allowedWeekdays: null, qualifications: [], spouseRule: null };

export default function TeamPage() {
  const { data: members, error, loading, reload } = useApi<MemberWithActivity[]>("/api/members");
  const { data: roles } = useApi<Role[]>("/api/roles");
  const { toast, confirm } = useFeedback();
  const [filter, setFilter] = useState<"active" | "inactive" | "all">("active");
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("ny") === "1") {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setDraft({ ...empty });
      window.history.replaceState(null, "", "/lydhold");
    }
  }, []);

  const roleById = useMemo(() => new Map((roles ?? []).map((r) => [r.id, r])), [roles]);
  const visible = (members ?? []).filter(
    (m) => (filter === "all" || (filter === "active" ? m.active : !m.active)) && m.name.toLowerCase().includes(search.trim().toLowerCase()),
  );

  const payload = (d: Draft) => ({
    name: d.name,
    gender: d.gender,
    active: d.active,
    notes: d.notes || null,
    maxPerMonth: d.maxPerMonth || null,
    allowedWeekdays: d.allowedWeekdays && d.allowedWeekdays.length ? d.allowedWeekdays : null,
    qualifications: d.qualifications,
    priority: d.priority ?? "normal",
    spouseRule: d.spouseRule,
  });

  const save = async () => {
    if (!draft) return;
    if (!draft.name.trim()) return setFormError("Personen skal have et navn.");
    if (draft.spouseRule && !draft.spouseRule.spouseId) return setFormError("Vælg ægtefællen.");
    setSaving(true);
    setFormError(null);
    try {
      if (draft.id) await apiFetch(`/api/members/${draft.id}`, { method: "PATCH", body: payload(draft) });
      else await apiFetch("/api/members", { method: "POST", body: payload(draft) });
      toast(draft.id ? "Personen er opdateret." : `${draft.name.trim()} er tilføjet holdet.`);
      setDraft(null);
      reload();
    } catch (e) {
      setFormError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const setActive = async (m: MemberWithActivity, active: boolean) => {
    if (!active) {
      const ok = await confirm({
        title: `Deaktivér ${m.name}?`,
        message: "Personen planlægges ikke længere automatisk. Eksisterende tildelinger og historik bevares og vises som konflikter, hvis de ligger i fremtiden.",
        confirmLabel: "Deaktivér",
      });
      if (!ok) return;
    }
    try {
      await apiFetch(`/api/members/${m.id}`, { method: "PATCH", body: payload({ ...m, active }) });
      toast(active ? `${m.name} er aktiv igen.` : `${m.name} er deaktiveret.`);
      reload();
    } catch (e) {
      toast(errorMessage(e), "error");
    }
  };

  const remove = async (m: MemberWithActivity) => {
    const ok = await confirm({
      title: `Fjern ${m.name} fra holdet?`,
      message: "Tidligere tildelinger bevares i historikken. Fremtidige tildelinger frigives, så de kan planlægges igen. Handlingen kan ikke fortrydes.",
      confirmLabel: "Fjern person",
      danger: true,
    });
    if (!ok) return;
    try {
      await apiFetch(`/api/members/${m.id}`, { method: "DELETE" });
      toast(`${m.name} er fjernet fra holdet.`);
      reload();
    } catch (e) {
      toast(errorMessage(e), "error");
    }
  };

  const rule = draft?.spouseRule;
  const setRule = (patch: Partial<NonNullable<Draft["spouseRule"]>>) =>
    draft && setDraft({ ...draft, spouseRule: { spouseId: "", enabled: true, roleIds: [], partnerRoleIds: [], ...draft.spouseRule, ...patch } });

  return (
    <>
      <PageHeader
        title="Lydhold"
        description="Personer, kvalifikationer og individuelle begrænsninger."
        actions={
          <Button variant="primary" icon={<UserPlus className="size-4" />} onClick={() => { setFormError(null); setDraft({ ...empty }); }}>
            Tilføj person
          </Button>
        }
      />
      {error && <ErrorNote message={error} onRetry={reload} />}
      {roles && roles.length === 0 && (
        <div className="mb-4 rounded-xl border border-warning/30 bg-warning-soft px-4 py-3 text-sm text-warning">
          Der er ingen roller endnu. Opret roller under <a className="font-medium underline" href="/roller">Roller</a> for at kunne angive kvalifikationer.
        </div>
      )}
      {members && members.length > 0 && (
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:max-w-xs">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden />
            <Input placeholder="Søg efter navn" aria-label="Søg efter navn" value={search} onChange={(e) => setSearch(e.target.value)} className="pl-9" />
          </div>
          <Segmented
            label="Filtrér efter status"
            value={filter}
            onChange={setFilter}
            options={[
              { value: "active", label: `Aktive (${members.filter((m) => m.active).length})` },
              { value: "inactive", label: `Inaktive (${members.filter((m) => !m.active).length})` },
              { value: "all", label: "Alle" },
            ]}
          />
        </div>
      )}

      {loading && !members ? (
        <Spinner />
      ) : members && members.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Users className="size-6" />}
            title="Holdet er tomt"
            description="Tilføj de personer, der kan tage AV-opgaver, og angiv hvilke roller de er kvalificerede til."
            action={<Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setDraft({ ...empty })}>Tilføj første person</Button>}
          />
        </Card>
      ) : visible.length === 0 ? (
        <Card><p className="px-5 py-10 text-center text-sm text-muted">Ingen personer matcher filteret.</p></Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
          {visible.map((m) => {
            const spouse = m.spouseRule ? members?.find((x) => x.id === m.spouseRule!.spouseId) : null;
            return (
              <Card key={m.id} className={cn("flex flex-col p-5", !m.active && "opacity-75")}>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary-soft text-sm font-semibold text-primary-ink">
                      {m.name.split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <h2 className="truncate font-semibold">{m.name}</h2>
                      <div className="mt-0.5 flex flex-wrap gap-1.5">
                        <Badge>{m.gender === "bror" ? "Bror" : "Søster"}</Badge>
                        {m.active ? <Badge tone="success">Aktiv</Badge> : <Badge>Inaktiv</Badge>}
                      </div>
                    </div>
                  </div>
                  <div className="flex shrink-0">
                    <Button variant="ghost" size="icon" onClick={() => { setFormError(null); setDraft({ ...m, notes: m.notes ?? "" }); }} aria-label={`Redigér ${m.name}`}>
                      <Pencil className="size-4" />
                    </Button>
                    <Button variant="ghost" size="icon" onClick={() => remove(m)} aria-label={`Fjern ${m.name}`}>
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap gap-1.5">
                  {m.qualifications.length === 0 ? (
                    <span className="text-[13px] text-warning">Ingen kvalifikationer</span>
                  ) : (
                    m.qualifications
                      .map((id) => roleById.get(id))
                      .filter(Boolean)
                      .sort((a, b) => a!.sortOrder - b!.sortOrder)
                      .map((r) => (
                        <span key={r!.id} className="inline-flex items-center gap-1.5 rounded-full bg-surface-2 px-2.5 py-1 text-xs font-medium">
                          <RoleDot color={r!.color} className="size-2" />
                          {r!.name}
                        </span>
                      ))
                  )}
                </div>

                {(m.spouseRule || m.maxPerMonth || m.allowedWeekdays) && (
                  <div className="mt-3 flex flex-col gap-1 text-[13px] text-muted">
                    {m.spouseRule && spouse && (
                      <span className="flex items-center gap-1.5">
                        <HeartHandshake className="size-3.5 text-primary" aria-hidden />
                        {m.spouseRule.enabled ? "" : "(slået fra) "}
                        {m.spouseRule.roleIds.map((r) => roleById.get(r)?.name).join("/")} kun sammen med {spouse.name}
                      </span>
                    )}
                    {m.allowedWeekdays && <span>Kun {m.allowedWeekdays.map((w) => WEEKDAYS_DA_SHORT[w]).join(", ")}</span>}
                    {m.maxPerMonth && <span>Højst {m.maxPerMonth} opgaver pr. måned</span>}
                  </div>
                )}

                <div className="mt-4 grid grid-cols-2 gap-3 border-t border-line pt-4 text-[13px]">
                  <div>
                    <p className="mb-1 font-medium text-ink">Kommende</p>
                    {m.upcoming.length === 0 ? <p className="text-muted">Ingen</p> : m.upcoming.slice(0, 3).map((u) => (
                      <p key={u.meetingId + u.roleId} className="truncate text-muted">
                        <span className="tabular text-ink">{formatDateDa(u.date, { year: false })}</span> · {u.roleName}
                      </p>
                    ))}
                  </div>
                  <div>
                    <p className="mb-1 font-medium text-ink">Seneste <span className="font-normal text-muted">({m.total} i alt)</span></p>
                    {m.recent.length === 0 ? <p className="text-muted">Ingen</p> : m.recent.slice(0, 3).map((u) => (
                      <p key={u.meetingId + u.roleId} className="truncate text-muted">
                        <span className="tabular text-ink">{formatDateDa(u.date, { year: false })}</span> · {u.roleName}
                      </p>
                    ))}
                  </div>
                </div>
                {m.notes && <p className="mt-3 line-clamp-2 text-[13px] text-muted">{m.notes}</p>}
                <div className="mt-auto pt-4">
                  <Button size="sm" variant={m.active ? "ghost" : "soft"} onClick={() => setActive(m, !m.active)} className="-ml-2">
                    {m.active ? "Deaktivér" : "Aktivér"}
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Modal
        open={!!draft}
        onClose={() => setDraft(null)}
        title={draft?.id ? `Redigér ${draft.name}` : "Tilføj person"}
        size="lg"
        footer={
          <>
            <Button onClick={() => setDraft(null)}>Annullér</Button>
            <Button variant="primary" onClick={save} loading={saving}>Gem</Button>
          </>
        }
      >
        {draft && (
          <form className="flex flex-col gap-6" onSubmit={(e) => { e.preventDefault(); save(); }}>
            <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
              <Field label="Navn" htmlFor="m-name">
                <Input id="m-name" value={draft.name} autoFocus maxLength={120} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
              </Field>
              <Field label="Køn">
                <Segmented label="Køn" value={draft.gender} onChange={(g) => setDraft({ ...draft, gender: g })} options={[{ value: "bror", label: "Bror" }, { value: "soster", label: "Søster" }]} />
              </Field>
            </div>
            <Field label="Kvalificeret til" hint={roles?.length ? "Vælg alle roller, personen kan varetage." : "Opret roller først."}>
              <div className="flex flex-wrap gap-1.5">
                {roles?.map((r) => (
                  <ChipToggle key={r.id} color={r.color} selected={draft.qualifications.includes(r.id)} onClick={() => setDraft({ ...draft, qualifications: toggle(draft.qualifications, r.id) })}>
                    {r.name}
                  </ChipToggle>
                ))}
              </div>
            </Field>
            <Field label="Tildelingsprioritet" hint="Gælder personen på tværs af alle kvalificerede roller.">
              <Select value={draft.priority ?? "normal"} onChange={e => setDraft({ ...draft, priority: e.target.value as "low" | "normal" | "high" })}>
                <option value="low">Lav</option><option value="normal">Normal</option><option value="high">Høj</option>
              </Select>
            </Field>
            <Switch checked={draft.active} onChange={(v) => setDraft({ ...draft, active: v })} label="Aktiv" description="Kun aktive personer planlægges automatisk." />

            <section className="rounded-2xl border border-line p-4">
              <h3 className="text-sm font-semibold">Individuelle begrænsninger</h3>
              <p className="mb-4 text-xs text-muted">Hårde regler, som planlægningen altid overholder.</p>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Kun disse ugedage" hint="Ingen valgt = alle mødedage.">
                  <WeekdayPicker value={draft.allowedWeekdays ?? []} onChange={(w) => setDraft({ ...draft, allowedWeekdays: w.length ? w : null })} />
                </Field>
                <Field label="Højst opgaver pr. måned" htmlFor="m-max" hint="Tom = ingen grænse.">
                  <Input id="m-max" type="number" min={1} max={31} value={draft.maxPerMonth ?? ""} onChange={(e) => setDraft({ ...draft, maxPerMonth: e.target.value ? Math.max(1, Math.min(31, Number(e.target.value))) : null })} />
                </Field>
              </div>
            </section>

            <section className="rounded-2xl border border-line p-4">
              <Switch
                checked={!!rule}
                onChange={(on) => setDraft({ ...draft, spouseRule: on ? { spouseId: "", enabled: true, roleIds: [], partnerRoleIds: [] } : null })}
                label="Ægtefællebegrænsning"
                description="Personen må kun have de valgte roller, når ægtefællen samtidig har en af partnerrollerne. Gælder kun i én retning."
              />
              {rule && (
                <div className="mt-4 flex flex-col gap-4">
                  <Field label="Ægtefælle" htmlFor="m-spouse">
                    <Select id="m-spouse" value={rule.spouseId} onChange={(e) => setRule({ spouseId: e.target.value })}>
                      <option value="">Vælg person …</option>
                      {members?.filter((x) => x.id !== draft.id).map((x) => (
                        <option key={x.id} value={x.id}>{x.name}{x.active ? "" : " (inaktiv)"}</option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Gælder når personen har rollen">
                    <div className="flex flex-wrap gap-1.5">
                      {roles?.map((r) => (
                        <ChipToggle
                          key={r.id}
                          color={r.color}
                          selected={rule.roleIds.includes(r.id)}
                          onClick={() => {
                            const roleIds = toggle(rule.roleIds, r.id);
                            const suggested = rule.partnerRoleIds.length ? rule.partnerRoleIds : [...new Set(roleIds.flatMap((id) => roleById.get(id)?.partners ?? []))];
                            setRule({ roleIds, partnerRoleIds: suggested });
                          }}
                        >
                          {r.name}
                        </ChipToggle>
                      ))}
                    </div>
                  </Field>
                  <Field label="Ægtefællen skal samtidig have" hint="Partnerroller foreslås automatisk ud fra rollernes opsætning.">
                    <div className="flex flex-wrap gap-1.5">
                      {roles?.map((r) => (
                        <ChipToggle key={r.id} color={r.color} selected={rule.partnerRoleIds.includes(r.id)} onClick={() => setRule({ partnerRoleIds: toggle(rule.partnerRoleIds, r.id) })}>
                          {r.name}
                        </ChipToggle>
                      ))}
                    </div>
                  </Field>
                  <Switch checked={rule.enabled} onChange={(v) => setRule({ enabled: v })} label="Begrænsning aktiv" />
                </div>
              )}
            </section>

            <Field label="Noter (valgfri)" htmlFor="m-notes">
              <Textarea id="m-notes" rows={2} value={draft.notes ?? ""} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} />
            </Field>
            {formError && <ErrorNote message={formError} />}
            <button type="submit" className="hidden" />
          </form>
        )}
      </Modal>
    </>
  );
}

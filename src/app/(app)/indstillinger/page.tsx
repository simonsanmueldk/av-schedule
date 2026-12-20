"use client";

import { useEffect, useState } from "react";
import { CalendarDays, ChevronDown, Download, Palette, Sheet, SlidersHorizontal } from "lucide-react";
import { apiFetch, useApi } from "@/lib/client/api";
import type { MeetingDay, Role, Settings } from "@/lib/types";
import { formatDateDa, WEEKDAYS_DA, WEEKDAY_ORDER } from "@/lib/dates";
import { DEFAULT_SETTINGS } from "@/lib/settings-defaults";
import { Badge, Button, Card, CardHeader, ErrorNote, Field, Input, PageHeader, RoleDot, Segmented, Select, Spinner, Switch, cn, useFeedback } from "@/components/ui";
import { applyTheme } from "@/components/shell/theme";
import { errorMessage } from "@/components/common";

interface SheetsStatus {
  ok: boolean;
  email: string | null;
  last: { syncedAt: string; rows: number; spreadsheetId: string; sheetName: string } | null;
}

const WEIGHTS: Array<{ key: keyof Settings["scheduling"]["weights"]; label: string; hint: string }> = [
  { key: "fairness", label: "Retfærdig fordeling", hint: "Fordel opgaver efter hvor ofte hver person kan bruges." },
  { key: "consecutive", label: "Undgå møder i træk", hint: "Straf for at stå på to møder efter hinanden." },
  { key: "roleRotation", label: "Rotér roller", hint: "Skift mellem roller for personer med flere kvalifikationer." },
  { key: "weekdayBalance", label: "Balancér ugedage", hint: "Fordel torsdage og søndage ligeligt." },
  { key: "multiRole", label: "Undgå flere roller pr. møde", hint: "Gælder kun roller, der må kombineres." },
];

export default function SettingsPage() {
  const { data: settings, error, loading, reload } = useApi<Settings>("/api/settings");
  const { data: days, reload: reloadDays } = useApi<MeetingDay[]>("/api/meeting-days");
  const { data: roles } = useApi<Role[]>("/api/roles");
  const { data: sheets } = useApi<SheetsStatus>("/api/sheets");
  const { toast } = useFeedback();
  const [s, setS] = useState<Settings | null>(null);
  const [d, setD] = useState<MeetingDay[] | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [advanced, setAdvanced] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (settings) setS(settings);
  }, [settings]);
  useEffect(() => {
    if (days) {
      const map = new Map(days.map((x) => [x.weekday, x]));
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setD(WEEKDAY_ORDER.map((w) => map.get(w) ?? { weekday: w, active: false, startTime: "19:00" }));
    }
  }, [days]);

  const save = async (section: keyof Settings, label: string) => {
    if (!s) return;
    setSaving(section);
    try {
      const next = await apiFetch<Settings>("/api/settings", { method: "PUT", body: { [section]: s[section] } });
      setS(next);
      toast(`${label} er gemt.`);
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      setSaving(null);
    }
  };

  const saveDays = async () => {
    if (!d) return;
    setSaving("days");
    try {
      await apiFetch("/api/meeting-days", { method: "PUT", body: { days: d } });
      toast("Mødedagene er gemt. Nye møder oprettes automatisk ud fra dem.");
      reloadDays();
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      setSaving(null);
    }
  };

  if (error) return <ErrorNote message={error} onRetry={reload} />;
  if (loading || !s || !d) return <Spinner />;

  const rolesFor = (wd: number) => (roles ?? []).filter((r) => r.active && r.weekdays.includes(wd));

  return (
    <>
      <PageHeader title="Indstillinger" description="Mødedage, udseende, eksport og planlægning." />
      <div className="flex max-w-4xl flex-col gap-6">
        <Card>
          <CardHeader icon={<CalendarDays className="size-4" />} title="Mødedage" description="Faste ugentlige møder. Hvilke roller hver dag kræver, vælges under Roller." />
          <div className="divide-y divide-line border-t border-line">
            {d.map((day, i) => (
              <div key={day.weekday} className={cn("flex flex-col gap-3 px-5 py-3 sm:flex-row sm:items-center", !day.active && "opacity-70")}>
                <div className="flex w-44 items-center gap-3">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={day.active}
                    aria-label={`${WEEKDAYS_DA[day.weekday]} er mødedag`}
                    onClick={() => setD(d.map((x, j) => (j === i ? { ...x, active: !x.active } : x)))}
                    className={cn("relative h-6 w-11 shrink-0 rounded-full transition-colors", day.active ? "bg-primary" : "bg-line-strong")}
                  >
                    <span className={cn("absolute top-0.5 left-0.5 size-5 rounded-full bg-white shadow transition-transform", day.active && "translate-x-5")} />
                  </button>
                  <span className="text-sm font-medium">{WEEKDAYS_DA[day.weekday]}</span>
                </div>
                <Input type="time" aria-label={`Mødetidspunkt ${WEEKDAYS_DA[day.weekday]}`} className="h-9 w-32" value={day.startTime} disabled={!day.active} onChange={(e) => setD(d.map((x, j) => (j === i ? { ...x, startTime: e.target.value } : x)))} />
                {day.active && (
                  <div className="flex flex-wrap gap-1.5">
                    {rolesFor(day.weekday).length === 0 ? (
                      <span className="text-[13px] text-warning">Ingen roller tilknyttet</span>
                    ) : (
                      rolesFor(day.weekday).map((r) => <span key={r.id} className="inline-flex items-center gap-1.5 rounded-full bg-surface-2 px-2 py-0.5 text-xs"><RoleDot color={r.color} className="size-2" />{r.name}</span>)
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
          <div className="flex justify-end border-t border-line px-5 py-3">
            <Button variant="primary" loading={saving === "days"} onClick={saveDays}>Gem mødedage</Button>
          </div>
        </Card>

        <Card>
          <CardHeader icon={<Palette className="size-4" />} title="Udseende" />
          <div className="px-5 pb-5">
            <Segmented
              label="Tema"
              value={s.appearance.theme}
              onChange={(theme) => {
                const next = { ...s, appearance: { theme } };
                setS(next);
                applyTheme(theme);
                apiFetch("/api/settings", { method: "PUT", body: { appearance: { theme } } }).then(() => toast("Temaet er gemt.")).catch((e) => toast(errorMessage(e), "error"));
              }}
              options={[{ value: "system", label: "Som systemet" }, { value: "light", label: "Lyst" }, { value: "dark", label: "Mørkt" }]}
            />
          </div>
        </Card>

        <Card>
          <CardHeader icon={<Download className="size-4" />} title="Eksport" description="Gælder PDF, Excel og CSV." />
          <div className="grid gap-4 px-5 pb-5 sm:grid-cols-2">
            <Field label="Titel på eksport" htmlFor="ex-title"><Input id="ex-title" value={s.export.title} maxLength={120} onChange={(e) => setS({ ...s, export: { ...s.export, title: e.target.value } })} /></Field>
            <Field label="PDF-retning" htmlFor="ex-or">
              <Select id="ex-or" value={s.export.pdfOrientation} onChange={(e) => setS({ ...s, export: { ...s.export, pdfOrientation: e.target.value as "landscape" | "portrait" } })}>
                <option value="landscape">Liggende</option>
                <option value="portrait">Stående</option>
              </Select>
            </Field>
            <Field label="CSV-separator" htmlFor="ex-sep" hint="Semikolon passer til dansk Excel.">
              <Select id="ex-sep" value={s.export.csvSeparator} onChange={(e) => setS({ ...s, export: { ...s.export, csvSeparator: e.target.value as ";" | "," } })}>
                <option value=";">Semikolon (;)</option>
                <option value=",">Komma (,)</option>
              </Select>
            </Field>
            <div className="flex items-end pb-1">
              <div className="w-full"><Switch checked={s.export.includeTime} onChange={(v) => setS({ ...s, export: { ...s.export, includeTime: v } })} label="Vis mødetidspunkt" /></div>
            </div>
          </div>
          <div className="flex justify-end border-t border-line px-5 py-3">
            <Button variant="primary" loading={saving === "export"} onClick={() => save("export", "Eksportindstillingerne")}>Gem</Button>
          </div>
        </Card>

        <Card>
          <CardHeader
            icon={<Sheet className="size-4" />}
            title="Google Sheets"
            description="Offentliggjorte skemaer kan synkroniseres til et regneark. Ændringer i arket overskrives aldrig uden bekræftelse."
            action={sheets ? (sheets.ok ? <Badge tone="success">Forbundet</Badge> : <Badge tone="warning">Ikke sat op</Badge>) : undefined}
          />
          <div className="flex flex-col gap-4 px-5 pb-5">
            {sheets && !sheets.ok && (
              <p className="rounded-xl bg-warning-soft px-4 py-3 text-[13px] text-warning">
                Serveren mangler en Google-servicekonto. Angiv <code>GOOGLE_SERVICE_ACCOUNT_EMAIL</code> og <code>GOOGLE_PRIVATE_KEY</code> i serverkonfigurationen (se README).
              </p>
            )}
            {sheets?.ok && sheets.email && (
              <p className="text-[13px] text-muted">Del regnearket med <strong className="break-all text-ink">{sheets.email}</strong> som redaktør.</p>
            )}
            <div className="grid gap-4 sm:grid-cols-[2fr_1fr]">
              <Field label="Regneark (link eller id)" htmlFor="gs-id"><Input id="gs-id" value={s.sheets.spreadsheetId} placeholder="https://docs.google.com/spreadsheets/d/…" onChange={(e) => setS({ ...s, sheets: { ...s.sheets, spreadsheetId: e.target.value } })} /></Field>
              <Field label="Fane" htmlFor="gs-tab"><Input id="gs-tab" value={s.sheets.sheetName} maxLength={100} onChange={(e) => setS({ ...s, sheets: { ...s.sheets, sheetName: e.target.value } })} /></Field>
            </div>
            {sheets?.last && <p className="text-xs text-muted">Seneste synkronisering: {formatDateDa(sheets.last.syncedAt.slice(0, 10))} · {sheets.last.rows} møder</p>}
            <p className="text-xs text-muted">Synkronisér fra Skema → Eksportér → Synkronisér til Google Sheets.</p>
          </div>
          <div className="flex justify-end border-t border-line px-5 py-3">
            <Button variant="primary" loading={saving === "sheets"} onClick={() => save("sheets", "Google Sheets-indstillingerne")}>Gem</Button>
          </div>
        </Card>

        <Card>
          <button type="button" onClick={() => setAdvanced(!advanced)} aria-expanded={advanced} className="flex w-full items-center justify-between gap-3 px-5 py-5 text-left">
            <span className="flex items-start gap-3">
              <SlidersHorizontal className="mt-0.5 size-4 text-primary" />
              <span>
                <span className="block text-[15px] font-semibold">Avanceret planlægning</span>
                <span className="block text-[13px] text-muted">Vægtning af hensyn. Standardværdierne passer til de fleste.</span>
              </span>
            </span>
            <ChevronDown className={cn("size-4 text-muted transition-transform", advanced && "rotate-180")} />
          </button>
          {advanced && (
            <>
              <div className="flex flex-col gap-5 border-t border-line px-5 py-5">
                {WEIGHTS.map((w) => (
                  <div key={w.key} className="grid gap-2 sm:grid-cols-[1fr_220px] sm:items-center">
                    <div>
                      <label htmlFor={`w-${w.key}`} className="text-sm font-medium">{w.label}</label>
                      <p className="text-xs text-muted">{w.hint}</p>
                    </div>
                    <div className="flex items-center gap-3">
                      <input
                        id={`w-${w.key}`}
                        type="range"
                        min={0}
                        max={20}
                        step={1}
                        value={s.scheduling.weights[w.key]}
                        onChange={(e) => setS({ ...s, scheduling: { ...s.scheduling, weights: { ...s.scheduling.weights, [w.key]: Number(e.target.value) } } })}
                        className="w-full accent-[var(--primary)]"
                      />
                      <span className="w-6 text-right text-sm tabular">{s.scheduling.weights[w.key]}</span>
                    </div>
                  </div>
                ))}
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Historik, der tages med (måneder)" htmlFor="w-hist" hint="Tidligere tildelinger bruges til at udligne fordelingen.">
                    <Input id="w-hist" type="number" min={0} max={24} value={s.scheduling.historyMonths} onChange={(e) => setS({ ...s, scheduling: { ...s.scheduling, historyMonths: Math.max(0, Math.min(24, Number(e.target.value) || 0)) } })} />
                  </Field>
                  <Field label="Tidsgrænse for beregning (sekunder)" htmlFor="w-time" hint="Bedste løsning inden for tiden bruges.">
                    <Input id="w-time" type="number" min={1} max={20} value={Math.round(s.scheduling.timeLimitMs / 1000)} onChange={(e) => setS({ ...s, scheduling: { ...s.scheduling, timeLimitMs: Math.max(1, Math.min(20, Number(e.target.value) || 4)) * 1000 } })} />
                  </Field>
                </div>
              </div>
              <div className="flex justify-between gap-2 border-t border-line px-5 py-3">
                <Button variant="ghost" onClick={() => setS({ ...s, scheduling: structuredClone(DEFAULT_SETTINGS.scheduling) })}>Gendan standard</Button>
                <Button variant="primary" loading={saving === "scheduling"} onClick={() => save("scheduling", "Planlægningsindstillingerne")}>Gem</Button>
              </div>
            </>
          )}
        </Card>
      </div>
    </>
  );
}

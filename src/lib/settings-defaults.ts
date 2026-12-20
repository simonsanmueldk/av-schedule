import { DEFAULT_WEIGHTS } from "./scheduler/types";
import type { Settings } from "./types";

export const DEFAULT_SETTINGS: Settings = {
  scheduling: { weights: { ...DEFAULT_WEIGHTS }, historyMonths: 3, timeLimitMs: 4000 },
  appearance: { theme: "system" },
  sheets: { spreadsheetId: "", sheetName: "AV-skema" },
  export: { title: "AV-skema", csvSeparator: ";", includeTime: true, pdfOrientation: "landscape" },
};

export function mergeSettings(stored: Partial<Record<keyof Settings, unknown>>): Settings {
  const s = structuredClone(DEFAULT_SETTINGS);
  for (const key of Object.keys(s) as Array<keyof Settings>) {
    const v = stored[key];
    if (v && typeof v === "object") {
      if (key === "scheduling") {
        const sv = v as Partial<Settings["scheduling"]>;
        s.scheduling = { ...s.scheduling, ...sv, weights: { ...s.scheduling.weights, ...(sv.weights ?? {}) } };
      } else {
        Object.assign(s[key], v);
      }
    }
  }
  return s;
}

import type { FachZeile, Prio } from "../api";
import type { Entscheidung, LernmittelZeile } from "../cortex/fachApi";
import { leseAppSprache, uebersetze, type AppSprache } from "../einstellungen/appSprache";
import { cortexVon, LERNMODI, LERNMODUS_EN, PRIO_EN, type Lernmodus } from "./logik";

// Structured diff proposals for the optional tutor sidebar inside the 5-step wizard (0.8.56, P2).
// Proposals never write directly; the learner previews before -> after and clicks "Übernehmen".

export type WizardAenderung =
  | { art: "datum"; fachId: string; fachName: string; vorher: string | null; nachher: string }
  | { art: "prio"; fachId: string; fachName: string; vorher: Prio | null; nachher: Prio }
  | { art: "pause"; fachId: string; fachName: string; vorher: boolean; nachher: boolean }
  | { art: "budget"; fachId: string; fachName: string; vorher: string | null; nachher: string }
  | { art: "quelle"; fachId: string; fachName: string; datei: string; titel: string; vorher: Entscheidung | null; nachher: Entscheidung }
  | { art: "lernmodus"; fachId: string; fachName: string; vorher: Lernmodus | null; nachher: Lernmodus }
  | { art: "schwerpunkt"; fachId: string; fachName: string; text: string }
  | { art: "regel"; cortex: string; text: string };

export interface WizardVorschlagEintrag {
  id: string;
  schritt: number;
  label: string;
  vorherText: string;
  nachherText: string;
  aenderung: WizardAenderung;
}

export interface WizardTutorKontext {
  faecher: readonly FachZeile[];
  budget: Record<string, string>;
  quellen: Record<string, readonly LernmittelZeile[]>;
  modi: Record<string, string | null>;
  bekannteCortices: readonly string[];
  heute: string;
}

function entscheidungText(e: Entscheidung, sprache: AppSprache): string {
  if (e === "durcharbeiten") return "Prio 1";
  if (e === "nachschlagen") return "Prio 2";
  return uebersetze(sprache, "Ignorieren", "Ignore");
}

const PRIO_WERTE: readonly Prio[] = ["hoch", "mittel", "niedrig"];
const ENTSCHEIDUNG_WERTE: readonly Entscheidung[] = ["durcharbeiten", "nachschlagen", "nicht"];
const FENCE_RE = /```wizard-vorschlag\s*([\s\S]*?)```/gi;

const nameVon = (f: FachZeile) => f.kurz ?? f.titel;

function istGueltigesDatum(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const [j, mo, t] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const d = new Date(Date.UTC(j, mo - 1, t));
  return d.getUTCFullYear() === j && d.getUTCMonth() === mo - 1 && d.getUTCDate() === t;
}

function normBudget(raw: string): string | null {
  const clean = raw.trim().replace(",", ".");
  const n = Number(clean);
  if (!Number.isFinite(n) || n <= 0 || n > 7) return null;
  return String(n);
}

function schluesselVon(a: WizardAenderung): string {
  switch (a.art) {
    case "quelle":
      return `quelle:${a.fachId}:${a.datei}`;
    case "schwerpunkt":
      return `schwerpunkt:${a.fachId}:${a.text.toLowerCase()}`;
    case "regel":
      return `regel:${a.cortex.toLowerCase()}:${a.text.toLowerCase()}`;
    default:
      // Single-value fields keep at most one open proposal per (art, fachId) so rules never duplicate.
      return `${a.art}:${a.fachId}`;
  }
}

function baueEintrag(a: WizardAenderung, sprache: AppSprache = leseAppSprache()): WizardVorschlagEintrag | null {
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  switch (a.art) {
    case "datum":
      if (a.vorher === a.nachher) return null;
      return {
        id: schluesselVon(a),
        schritt: 2,
        label: `${a.fachName} · ${t("Prüfungstermin", "Exam date")}`,
        vorherText: a.vorher ?? t("nicht gesetzt", "not set"),
        nachherText: a.nachher,
        aenderung: a,
      };
    case "prio":
      if (a.vorher === a.nachher) return null;
      return {
        id: schluesselVon(a),
        schritt: 2,
        label: `${a.fachName} · ${t("Priorität", "Priority")}`,
        vorherText: a.vorher ? (sprache === "en" ? PRIO_EN[a.vorher] : a.vorher) : t("nach Datum", "by date"),
        nachherText: sprache === "en" ? PRIO_EN[a.nachher] : a.nachher,
        aenderung: a,
      };
    case "pause":
      if (a.vorher === a.nachher) return null;
      return {
        id: schluesselVon(a),
        schritt: 2,
        label: `${a.fachName} · ${t("Status", "Status")}`,
        vorherText: a.vorher ? t("pausiert", "paused") : t("aktiv", "active"),
        nachherText: a.nachher ? t("pausiert", "paused") : t("aktiv", "active"),
        aenderung: a,
      };
    case "budget":
      if (a.vorher === a.nachher) return null;
      return {
        id: schluesselVon(a),
        schritt: 2,
        label: `${a.fachName} · ${t("Wochen-Budget", "Weekly budget")}`,
        vorherText: a.vorher ? t(`${a.vorher} Lerntage`, `${a.vorher} study days`) : t("leer", "empty"),
        nachherText: t(`${a.nachher} Lerntage`, `${a.nachher} study days`),
        aenderung: a,
      };
    case "quelle":
      if (a.vorher === a.nachher) return null;
      return {
        id: schluesselVon(a),
        schritt: 1,
        label: `${a.fachName} · ${a.titel}`,
        vorherText: a.vorher ? entscheidungText(a.vorher, sprache) : t("noch offen", "still open"),
        nachherText: entscheidungText(a.nachher, sprache),
        aenderung: a,
      };
    case "lernmodus":
      if (a.vorher === a.nachher) return null;
      return {
        id: schluesselVon(a),
        schritt: 2,
        label: `${a.fachName} · ${t("Lernmodus", "Learning mode")}`,
        vorherText: a.vorher ? (sprache === "en" ? LERNMODUS_EN[a.vorher] : a.vorher) : t("nicht gesetzt", "not set"),
        nachherText: sprache === "en" ? LERNMODUS_EN[a.nachher] : a.nachher,
        aenderung: a,
      };
    case "schwerpunkt":
      return {
        id: schluesselVon(a),
        schritt: 2,
        label: `${a.fachName} · ${t("Prüfer-Schwerpunkt", "Examiner focus")}`,
        vorherText: t("neu", "new"),
        nachherText: a.text,
        aenderung: a,
      };
    case "regel":
      return {
        id: schluesselVon(a),
        schritt: 0,
        label: `${a.cortex} · ${t("Lernregel", "Learning rule")}`,
        vorherText: t("neu", "new"),
        nachherText: a.text,
        aenderung: a,
      };
  }
}

function pruefeRoh(raw: unknown, k: WizardTutorKontext, sprache: AppSprache = leseAppSprache()): WizardVorschlagEintrag | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const fach = typeof r.fachId === "string" ? k.faecher.find((f) => f.id === r.fachId) : undefined;
  switch (r.art) {
    case "datum": {
      if (!fach || typeof r.nachher !== "string" || !istGueltigesDatum(r.nachher)) return null;
      return baueEintrag({ art: "datum", fachId: fach.id, fachName: nameVon(fach), vorher: fach.datum ?? null, nachher: r.nachher }, sprache);
    }
    case "prio": {
      if (!fach || typeof r.nachher !== "string" || !PRIO_WERTE.includes(r.nachher as Prio)) return null;
      return baueEintrag({ art: "prio", fachId: fach.id, fachName: nameVon(fach), vorher: fach.prio ?? null, nachher: r.nachher as Prio }, sprache);
    }
    case "pause": {
      if (!fach || typeof r.nachher !== "boolean") return null;
      return baueEintrag({ art: "pause", fachId: fach.id, fachName: nameVon(fach), vorher: Boolean(fach.pausiert), nachher: r.nachher }, sprache);
    }
    case "budget": {
      if (!fach || (typeof r.nachher !== "string" && typeof r.nachher !== "number")) return null;
      const nachher = normBudget(String(r.nachher));
      if (!nachher) return null;
      return baueEintrag({ art: "budget", fachId: fach.id, fachName: nameVon(fach), vorher: k.budget[fach.id]?.trim() || null, nachher }, sprache);
    }
    case "quelle": {
      if (!fach || typeof r.datei !== "string" || typeof r.nachher !== "string" || !ENTSCHEIDUNG_WERTE.includes(r.nachher as Entscheidung)) return null;
      const q = (k.quellen[fach.id] ?? []).find((z) => z.datei === r.datei);
      if (!q) return null;
      return baueEintrag(
        {
          art: "quelle",
          fachId: fach.id,
          fachName: nameVon(fach),
          datei: q.datei,
          titel: q.titel,
          vorher: q.entscheidung ?? null,
          nachher: r.nachher as Entscheidung,
        },
        sprache,
      );
    }
    case "lernmodus": {
      if (!fach || typeof r.nachher !== "string" || !LERNMODI.includes(r.nachher as Lernmodus)) return null;
      const vorher = LERNMODI.includes(k.modi[fach.id] as Lernmodus) ? (k.modi[fach.id] as Lernmodus) : null;
      return baueEintrag({ art: "lernmodus", fachId: fach.id, fachName: nameVon(fach), vorher, nachher: r.nachher as Lernmodus }, sprache);
    }
    case "schwerpunkt": {
      const text = typeof r.text === "string" ? r.text.trim() : "";
      if (!fach || !text) return null;
      return baueEintrag({ art: "schwerpunkt", fachId: fach.id, fachName: nameVon(fach), text }, sprache);
    }
    case "regel": {
      const cortex = typeof r.cortex === "string" ? r.cortex.trim() : "";
      const text = typeof r.text === "string" ? r.text.trim() : "";
      if (!cortex || !text) return null;
      return baueEintrag({ art: "regel", cortex, text }, sprache);
    }
    default:
      return null;
  }
}

/** Keeps at most one proposal per target key; newer entries replace older ones in place. */
export function dedupeVorschlaege(liste: WizardVorschlagEintrag[]): WizardVorschlagEintrag[] {
  const map = new Map<string, WizardVorschlagEintrag>();
  for (const e of liste) map.set(e.id, e);
  return [...map.values()];
}

/** User message for the tool-less wizard sidebar; system instructions live in Rust. */
export function wizardTutorAuftrag(frage: string, k: WizardTutorKontext): string {
  const zeilen = ["Aktueller Stand:"];
  for (const f of k.faecher) {
    const quellen = (k.quellen[f.id] ?? []).map((q) => `${q.datei} („${q.titel}“: ${q.entscheidung ?? "offen"})`).join(", ");
    zeilen.push(
      `- ${f.id} (${nameVon(f)}, Cortex ${cortexVon(f, k.bekannteCortices)}): datum=${f.datum ?? "leer"}, prio=${f.prio ?? "auto"}, pausiert=${Boolean(f.pausiert)}, budget=${k.budget[f.id] || "leer"}, modus=${k.modi[f.id] ?? "leer"}${quellen ? `, quellen=[${quellen}]` : ""}`,
    );
  }
  zeilen.push(`Wunsch des Lernenden: ${frage.trim()}`);
  return zeilen.join("\n");
}

/** Extracts validated diff proposals from a tutor reply and removes the raw JSON block from the message. */
export function parseTutorAntwort(
  antwort: string,
  k: WizardTutorKontext,
  sprache: AppSprache = leseAppSprache(),
): { text: string; vorschlaege: WizardVorschlagEintrag[] } {
  const gefunden: WizardVorschlagEintrag[] = [];
  FENCE_RE.lastIndex = 0;
  for (const m of antwort.matchAll(FENCE_RE)) {
    try {
      const parsed: unknown = JSON.parse(m[1].trim());
      const liste = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of liste) {
        const e = pruefeRoh(item, k, sprache);
        if (e) gefunden.push(e);
      }
    } catch {
      // Ignore malformed JSON; prose stays visible.
    }
  }
  FENCE_RE.lastIndex = 0;
  const text = antwort.replace(FENCE_RE, "").trim();
  return { text, vorschlaege: dedupeVorschlaege(gefunden) };
}

function findeFach(text: string, k: WizardTutorKontext, nurAktiv: boolean): FachZeile | null {
  const low = text.toLowerCase();
  const kandidaten = nurAktiv ? k.faecher.filter((f) => !f.pausiert) : k.faecher;
  const treffer = k.faecher
    .flatMap((f) => [f.kurz, f.titel, f.id].filter((n): n is string => Boolean(n && n.trim())).map((n) => ({ f, n: n.toLowerCase() })))
    .filter(({ n }) => new RegExp(`(?<![\\p{L}\\p{N}])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "iu").test(low))
    .sort((a, b) => b.n.length - a.n.length)[0];
  if (treffer) return treffer.f;
  return kandidaten.length === 1 ? kandidaten[0] : null;
}

function leseDatum(text: string, heute: string): string | null {
  const iso = /\b(\d{4}-\d{2}-\d{2})\b/.exec(text);
  if (iso && istGueltigesDatum(iso[1])) return iso[1];
  const de = /\b(\d{1,2})\.(\d{1,2})\.(?:(\d{4})|(?=\s|$|[,;!?]))/.exec(text);
  if (!de) return null;
  const tag = de[1].padStart(2, "0");
  const monat = de[2].padStart(2, "0");
  if (de[3]) {
    const voll = `${de[3]}-${monat}-${tag}`;
    return istGueltigesDatum(voll) ? voll : null;
  }
  const jahr = Number(heute.slice(0, 4));
  const kandidat = `${jahr}-${monat}-${tag}`;
  if (istGueltigesDatum(kandidat) && kandidat >= heute) return kandidat;
  const naechstes = `${jahr + 1}-${monat}-${tag}`;
  return istGueltigesDatum(naechstes) ? naechstes : null;
}

/** Lightweight offline matcher for unambiguous affirmative German requests when the tutor call failed. */
export function lokaleVorschlaege(
  eingabe: string,
  k: WizardTutorKontext,
  sprache: AppSprache = leseAppSprache(),
): WizardVorschlagEintrag[] {
  if (eingabe.includes("?") || /\b(?:nicht|kein(?:e[nrsm]?)?|nie|niemals)\b/i.test(eingabe)) return [];
  const low = eingabe.toLowerCase();
  const aus: WizardVorschlagEintrag[] = [];

  // 1. Source priority ("Skript Kap. 4 ist jetzt Prio 1 / Prio 2 / ignorieren").
  const quelleZiel: Entscheidung | null = /\bprio\s*1\b/i.test(eingabe)
    ? "durcharbeiten"
    : /\bprio\s*2\b/i.test(eingabe)
      ? "nachschlagen"
      : /\b(ignorier\w*|weglassen)\b/i.test(eingabe)
        ? "nicht"
        : null;
  if (quelleZiel) {
    const beste = k.faecher
      .flatMap((f) => (k.quellen[f.id] ?? []).map((q) => ({ f, q })))
      .filter(({ q }) => q.titel.trim().length > 0 && low.includes(q.titel.toLowerCase()))
      .sort((a, b) => b.q.titel.length - a.q.titel.length)[0];
    if (beste) {
      const e = baueEintrag(
        {
          art: "quelle",
          fachId: beste.f.id,
          fachName: nameVon(beste.f),
          datei: beste.q.datei,
          titel: beste.q.titel,
          vorher: beste.q.entscheidung ?? null,
          nachher: quelleZiel,
        },
        sprache,
      );
      if (e) aus.push(e);
    }
  }

  // 2. Moved exam date ("Prüfung T3 verschoben auf 15.02.2027").
  if (/\b(prüfung|pruefung|klausur|termin)\b/i.test(eingabe)) {
    const d = leseDatum(eingabe, k.heute);
    const f = findeFach(eingabe, k, true);
    if (d && f) {
      const e = baueEintrag({ art: "datum", fachId: f.id, fachName: nameVon(f), vorher: f.datum ?? null, nachher: d }, sprache);
      if (e) aus.push(e);
    }
  }

  // 3. Learning mode ("mehr Altklausuren rechnen", "mehr Übungen", "Lernmodus Mix").
  if (!quelleZiel && /\b(mehr|lieber|fokus|rechnen|lernmodus|modus)\b/i.test(eingabe)) {
    const modus: Lernmodus | null = /altklausur/i.test(eingabe)
      ? "Altklausuren"
      : /übung|uebung/i.test(eingabe)
        ? "Übungen"
        : /skript|theorie/i.test(eingabe)
          ? "Skript-Theorie"
          : /\bmix\b/i.test(eingabe)
            ? "Mix"
            : null;
    const f = findeFach(eingabe, k, true);
    if (modus && f) {
      const vorher = LERNMODI.includes(k.modi[f.id] as Lernmodus) ? (k.modi[f.id] as Lernmodus) : null;
      const e = baueEintrag({ art: "lernmodus", fachId: f.id, fachName: nameVon(f), vorher, nachher: modus }, sprache);
      if (e) aus.push(e);
    }
  }

  // 4. Subject priority ("T3 Priorität hoch").
  const prioMatch = /\b(?:priorität|prioritaet|prio)\s+(hoch|mittel|niedrig)\b/i.exec(eingabe);
  if (prioMatch) {
    const f = findeFach(eingabe, k, false);
    if (f) {
      const e = baueEintrag(
        { art: "prio", fachId: f.id, fachName: nameVon(f), vorher: f.prio ?? null, nachher: prioMatch[1].toLowerCase() as Prio },
        sprache,
      );
      if (e) aus.push(e);
    }
  }

  // 5. Pause / resume.
  if (/\b(pausier\w*|fortsetz\w*|aktivier\w*)\b/i.test(eingabe)) {
    const nachher = /\bpausier\w*/i.test(eingabe);
    const f = findeFach(eingabe, k, false);
    if (f) {
      const e = baueEintrag({ art: "pause", fachId: f.id, fachName: nameVon(f), vorher: Boolean(f.pausiert), nachher }, sprache);
      if (e) aus.push(e);
    }
  }

  // 6. Weekly budget ("T3 3,5 Lerntage" or "T3 3 Tage/Woche"), ignoring countdowns ("noch 3 Tage").
  const budgetMatch = /\b(\d+(?:[.,]\d+)?)\s*(?:lerntage?|tage?\s*(?:\/|pro|je)\s*woche)\b/i.exec(eingabe);
  if (budgetMatch && !(budgetMatch.index > 0 && /\bnoch\s+$/i.test(eingabe.slice(0, budgetMatch.index)))) {
    const nachher = normBudget(budgetMatch[1]);
    const f = findeFach(eingabe, k, true);
    if (nachher && f) {
      const e = baueEintrag(
        { art: "budget", fachId: f.id, fachName: nameVon(f), vorher: k.budget[f.id]?.trim() || null, nachher },
        sprache,
      );
      if (e) aus.push(e);
    }
  }

  return dedupeVorschlaege(aus);
}

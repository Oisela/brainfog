import type { AppSprache } from "../../einstellungen/appSprache";

/** One item in the free-tutor 2-part prior-knowledge check (Karte 3523). */
export interface CheckPunkt {
  konzept: string;
  frage: string;
  optionen: string[];
  richtig: number;
}

/** Validated 2-part prior-knowledge check emitted by the free tutor on a new topic start. */
export interface FreiVorwissenCheck {
  thema: string;
  stichprobe?: CheckPunkt;
  grundlagen: [CheckPunkt, CheckPunkt];
}

export interface CheckAuswahl {
  stichprobe?: number | "unsicher";
  grundlagen: [number | "auffrischen" | undefined, number | "auffrischen" | undefined];
}

const FENCE_RE = /^```vorwissen-check[^\n]*\n([\s\S]*?)^```[ \t]*$/im;

function sauberText(wert: unknown, max: number): string | null {
  if (typeof wert !== "string") return null;
  const s = wert.trim().replace(/\s+/g, " ");
  return s.length > 0 && s.length <= max ? s : null;
}

function pruefePunkt(roh: unknown, themaKey: string): CheckPunkt | null {
  if (!roh || typeof roh !== "object") return null;
  const o = roh as Record<string, unknown>;
  const konzept = sauberText(o.konzept, 100);
  if (!konzept || konzept.toLowerCase() === themaKey) return null;
  const frage = sauberText(o.frage, 240);
  if (!frage || !Array.isArray(o.optionen) || o.optionen.length < 2 || o.optionen.length > 3) return null;
  const optionen: string[] = [];
  for (const item of o.optionen) {
    const opt = sauberText(item, 120);
    if (!opt) return null;
    optionen.push(opt);
  }
  if (typeof o.richtig !== "number" || !Number.isInteger(o.richtig) || o.richtig < 0 || o.richtig >= optionen.length) {
    return null;
  }
  return { konzept, frage, optionen, richtig: o.richtig };
}

/** Extracts and validates the optional fenced `vorwissen-check` block from a tutor reply. */
export function extrahiereVorwissenCheck(text: string): FreiVorwissenCheck | null {
  const m = FENCE_RE.exec(text);
  if (!m) return null;
  let roh: unknown;
  try {
    roh = JSON.parse(m[1].trim());
  } catch {
    return null;
  }
  if (!roh || typeof roh !== "object") return null;
  const o = roh as Record<string, unknown>;
  const thema = sauberText(o.thema, 120);
  if (!thema) return null;
  const themaKey = thema.toLowerCase();
  if (!Array.isArray(o.grundlagen) || o.grundlagen.length !== 2) return null;
  const g0 = pruefePunkt(o.grundlagen[0], themaKey);
  const g1 = pruefePunkt(o.grundlagen[1], themaKey);
  if (!g0 || !g1 || g0.konzept.toLowerCase() === g1.konzept.toLowerCase()) return null;
  let stichprobe: CheckPunkt | undefined;
  if (o.stichprobe !== undefined && o.stichprobe !== null) {
    const s = pruefePunkt(o.stichprobe, themaKey);
    if (!s) return null;
    stichprobe = s;
  }
  return stichprobe
    ? { thema, stichprobe, grundlagen: [g0, g1] }
    : { thema, grundlagen: [g0, g1] };
}

/** Builds the structured learner message sent back to the tutor after evaluation. */
export function auswertenNachricht(
  check: FreiVorwissenCheck,
  wahl: CheckAuswahl,
  sprache: AppSprache,
): string {
  const en = sprache === "en";
  const sitzt: string[] = [];
  const luecken: string[] = [];

  if (check.stichprobe) {
    const s = check.stichprobe;
    const w = wahl.stichprobe;
    if (w === s.richtig) {
      sitzt.push(en ? `${s.konzept} (spot check passed)` : `${s.konzept} (Stichprobe bestanden)`);
    } else if (typeof w === "number" && w >= 0 && w < s.optionen.length) {
      luecken.push(
        en
          ? `${s.konzept} (spot check missed — picked “${s.optionen[w]}” instead of “${s.optionen[s.richtig]}”)`
          : `${s.konzept} (Stichprobe verpatzt — gewählt: „${s.optionen[w]}“ statt „${s.optionen[s.richtig]}“)`,
      );
    } else {
      luecken.push(
        en
          ? `${s.konzept} (spot check: unsure right now)`
          : `${s.konzept} (Stichprobe: gerade unsicher)`,
      );
    }
  }

  check.grundlagen.forEach((g, idx) => {
    const w = wahl.grundlagen[idx];
    if (w === g.richtig) {
      sitzt.push(g.konzept);
    } else if (typeof w === "number" && w >= 0 && w < g.optionen.length) {
      luecken.push(
        en
          ? `${g.konzept} (missed — picked “${g.optionen[w]}” instead of “${g.optionen[g.richtig]}”)`
          : `${g.konzept} (verpatzt — gewählt: „${g.optionen[w]}“ statt „${g.optionen[g.richtig]}“)`,
      );
    } else {
      luecken.push(
        en
          ? `${g.konzept} (quick refresher requested)`
          : `${g.konzept} (kurz auffrischen gewünscht)`,
      );
    }
  });

  if (en) {
    const zeilen = [`[Prior-knowledge check · ${check.thema}]`];
    if (sitzt.length > 0) zeilen.push(`Solid (skip): ${sitzt.join("; ")}.`);
    if (luecken.length > 0) {
      zeilen.push(`Gaps (brief ~60 s refresher only): ${luecken.join("; ")}.`);
      zeilen.push(`Please skip everything solid, briefly refresh only the gaps, and then start directly into ${check.thema}.`);
    } else {
      zeilen.push(`Everything passed — please skip basics completely and start directly at target level on ${check.thema}.`);
    }
    return zeilen.join("\n");
  }

  const zeilen = [`[Vorwissen-Check · ${check.thema}]`];
  if (sitzt.length > 0) zeilen.push(`Sitzt (überspringen): ${sitzt.join("; ")}.`);
  if (luecken.length > 0) {
    zeilen.push(`Lücken (nur kurz ~60 s auffrischen): ${luecken.join("; ")}.`);
    zeilen.push(`Bitte Bestandenes überspringen, nur die Lücken kurz auffrischen und danach direkt mit ${check.thema} weitermachen.`);
  } else {
    zeilen.push(`Alles bestanden — bitte Basis komplett überspringen und direkt auf Ziel-Niveau in ${check.thema} starten.`);
  }
  return zeilen.join("\n");
}

/** Builds the quiet skip message when the learner chooses "Ohne Check direkt loslegen". */
export function ohneCheckNachricht(thema: string, sprache: AppSprache): string {
  return sprache === "en"
    ? `[Prior-knowledge check · ${thema}] Start without check — please jump straight into ${thema}.`
    : `[Vorwissen-Check · ${thema}] Ohne Check direkt loslegen — bitte direkt in ${thema} starten.`;
}

const hoerer = new Set<() => void>();
let aktuell: FreiVorwissenCheck | null = null;

function melde(): void {
  for (const h of hoerer) h();
}

/** External store for the currently open free-tutor 2-part prior-knowledge check. */
export const freiVorwissenCheck = {
  zustand: (): FreiVorwissenCheck | null => aktuell,
  abonniere(fn: () => void): () => void {
    hoerer.add(fn);
    return () => {
      hoerer.delete(fn);
    };
  },
  setze(neu: FreiVorwissenCheck | null): void {
    if (aktuell === neu) return;
    aktuell = neu;
    melde();
  },
  schliesse(): void {
    if (aktuell === null) return;
    aktuell = null;
    melde();
  },
};

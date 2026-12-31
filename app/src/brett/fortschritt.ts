/**
 * The honest progress of "Lektion erstellen" (LP1, 0.8.18): counted only from what the run already
 * reports (sources read, steps planned, step being written, sections passed their probe). The view
 * only shows it. Never full before the run is done; a phase not reached yet counts zero.
 */
export interface LaufStand {
  /** Sources he ticked; zero means the tutor explains freely and there is nothing to read. */
  quellen: number;
  gelesen: number;
  /** Steps of the plan so far: counted in the streamed text, or the finished plan's. */
  geplant: number;
  /** The step whose script is being written now (1-based), 0 before the first. */
  schreibt: number;
  /** The plan came back (window "bereit"): reading, planning and writing are over. */
  planFertig: boolean;
  /** Sections with their probe, once the core reports them (0.8.9, H5). */
  abschnitte: { bereit: number; geplant: number } | null;
  /** Milliseconds since Los. */
  seitMs: number;
}

export interface Fortschritt {
  /** 0 … 1, exactly 1 only when done. */
  gesamt: number;
  /** The current step: its words and share; `null` when its share cannot be known (planning). */
  schritt: { text: string; anteil: number | null };
  /** "0:42" and, once it can be estimated, "noch etwa 3 min". */
  zeit: string;
  fertig: boolean;
}

// Weights of the phases; writing the step scripts is the long part.
const LESEN = 0.15;
const PLANEN = 0.15;
const SCHREIBEN = 0.5;
const PRUEFEN = 0.2;
/** Before this share and this time an estimate of what is left would only jump around. */
const SCHAETZEN_AB = 0.2;
const SCHAETZEN_AB_MS = 15_000;
/** The planning phase, its length unknown, fills only up to this share of its weight. */
const PLAN_HALB = 0.5;

const anteil = (a: number, b: number) =>
  b > 0 ? Math.min(1, Math.max(0, a / b)) : 0;

export function uhr(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function fortschritt(l: LaufStand): Fortschritt {
  const fertigAbschnitte =
    l.abschnitte && l.abschnitte.geplant > 0 ? l.abschnitte.bereit : 0;
  const schreibtSchon = l.schreibt > 0 || fertigAbschnitte > 0 || l.planFertig;
  const lesen =
    l.quellen === 0 || l.geplant > 0 || schreibtSchon
      ? 1
      : anteil(l.gelesen, l.quellen);
  const planen = schreibtSchon ? 1 : l.geplant > 0 ? PLAN_HALB : 0;
  const abschnitteSchreibAnteil = l.abschnitte
    ? anteil(fertigAbschnitte, l.abschnitte.geplant)
    : 0;
  const schreiben = l.planFertig
    ? 1
    : Math.max(anteil(l.schreibt - 1, l.geplant), abschnitteSchreibAnteil);
  const pruefen = l.abschnitte
    ? anteil(l.abschnitte.bereit, l.abschnitte.geplant)
    : l.planFertig
      ? 1
      : 0;
  const fertig = l.planFertig && pruefen === 1;
  const summe =
    LESEN * lesen + PLANEN * planen + SCHREIBEN * schreiben + PRUEFEN * pruefen;
  // Only "done" may fill the bar; until then a hair stays open.
  const gesamt = fertig ? 1 : Math.min(0.99, summe);

  const abschnitteAlleDa =
    !!l.abschnitte &&
    l.abschnitte.geplant > 0 &&
    l.abschnitte.bereit >= l.abschnitte.geplant;
  const schreibtWert = Math.max(l.schreibt, fertigAbschnitte);
  const schritt = fertig
    ? { text: "Fertig", anteil: 1 }
    : (l.planFertig || abschnitteAlleDa) && l.abschnitte
      ? {
          text: `Abschnitte prüfen: ${l.abschnitte.bereit} von ${l.abschnitte.geplant}`,
          anteil: pruefen,
        }
      : schreibtWert > 0 && l.geplant > 0
        ? {
            text: `Schritte schreiben: ${Math.min(schreibtWert, l.geplant)} von ${l.geplant}`,
            anteil: schreiben,
          }
          : l.geplant > 0 ||
              (l.quellen > 0 && l.gelesen >= l.quellen) ||
              l.quellen === 0
            ? {
                text:
                  l.geplant > 0
                    ? `Gliederung: ${l.geplant} Schritte bisher`
                    : "Gliederung",
                anteil: null,
              }
            : {
                text: `Quellen lesen: ${l.gelesen} von ${l.quellen}`,
                anteil: lesen,
              };

  let zeit = uhr(l.seitMs);
  if (!fertig && gesamt >= SCHAETZEN_AB && l.seitMs >= SCHAETZEN_AB_MS) {
    const rest = (l.seitMs * (1 - gesamt)) / gesamt;
    zeit +=
      rest < 60_000
        ? " · noch unter 1 min"
        : ` · noch etwa ${Math.ceil(rest / 60_000)} min`;
  }
  return { gesamt, schritt, zeit, fertig };
}

/** One line of what happened while preparing: done lines keep their tick, the last open one runs. */
export interface VerlaufZeile {
  text: string;
  fertig: boolean;
}

// The live labels of the core (tutor_frei.rs, `werkzeug_aktion`, tutor_lektion/tutor_uebung) in their done form.
const ERLEDIGT: [RegExp, string][] = [
  [/^Schritt (\d+) schreiben$/, "Schritt $1 geschrieben"],
  [/^Kachel (\d+) bauen$/, "Kachel $1 gebaut"],
  [/^Kachel bauen$/, "Kachel gebaut"],
  [/^Kachel schreiben$/, "Kachel geschrieben"],
  [/^Drehbuch schreiben$/, "Drehbuch geschrieben"],
  [/^Quelle lesen$/, "Quelle gelesen"],
  [/^Blatt lesen$/, "Blatt gelesen"],
  [/^Quelle suchen(.*)$/, "Quelle gesucht$1"],
  [/^Ordner prüfen$/, "Ordner geprüft"],
  [/^Gliederung planen$/, "Gliederung geplant"],
  [/^Aufgaben planen$/, "Aufgaben geplant"],
  [/^Schritte schreiben$/, "Schritte geschrieben"],
  [/^Theorie vorbereiten$/, "Theorie vorbereitet"],
  [/^Vertieft planen$/, "Vertieft geplant"],
  [/^Assembler · Suche(.*)$/, "Assembler · Gesucht$1"],
  [/^Assembler · (.+) prüfen(.*)$/, "Assembler · $1 geprüft$2"],
  [/^Assembler · (.+) abfragen(.*)$/, "Assembler · $1 abgefragt$2"],
  [/^Assembler · (.+) laden(.*)$/, "Assembler · $1 geladen$2"],
  [/^Assembler · Notiz lesen$/, "Assembler · Notiz gelesen"],
];
export const erledigt = (a: string) => {
  const r = ERLEDIGT.find(([m]) => m.test(a));
  return r ? a.replace(r[0], r[1]) : a;
};

const ASSEMBLER_PRAEFIX = "Assembler · ";

/** Splits an Assembler live step label so the UI can show a quiet tag without text clutter (#3087). */
export function zerlegeAktion(text: string): { bereich: "Assembler" | null; text: string } {
  if (text.startsWith(ASSEMBLER_PRAEFIX)) {
    return { bereich: "Assembler", text: text.slice(ASSEMBLER_PRAEFIX.length) };
  }
  return { bereich: null, text };
}

/**
 * Reconciles streamed `aktionen` with authoritative core step states (`kernZeilen`) and built
 * section counts so a finished „Gliederung planen“ step never stays active or masks real progress
 * in `Live-Aktivität` and `macht gerade:` (#3093).
 */
export function aktuelleLiveAktionen(
  aktionen: string[],
  kernZeilen: { schritt: string; text: string; stand: string }[],
  abschnitte: { bereit: number; geplant: number } | null = null,
): { aktionen: string[]; planAbgeschlossen: boolean; laufend: string | null } {
  const planenFertig = kernZeilen.some((z) => z.schritt === "planen" && z.stand === "fertig");
  const schreibtZeile = kernZeilen.find((z) => z.schritt === "schreiben" && z.stand === "laeuft");
  const fertigAbschnitte = abschnitte && abschnitte.geplant > 0 ? abschnitte.bereit : 0;
  const planAbgeschlossen = planenFertig || !!schreibtZeile || fertigAbschnitte > 0;
  const letzte = aktionen.at(-1);
  const planVeraltet = planAbgeschlossen && !!letzte && /^Gliederung planen/.test(letzte);
  if (!planVeraltet) {
    return { aktionen, planAbgeschlossen, laufend: letzte ?? null };
  }
  const naechste =
    schreibtZeile?.text ??
    (abschnitte && abschnitte.geplant > 0 && abschnitte.bereit < abschnitte.geplant
      ? `Schritte schreiben: ${abschnitte.bereit} fertig`
      : "Schritte schreiben");
  return {
    aktionen: aktionen.at(-1) === naechste ? aktionen : [...aktionen, naechste],
    planAbgeschlossen,
    laufend: naechste,
  };
}

/**
 * LP1 (Nachtrag 4. 12.): what happened stays as a list with ticks instead of one line that changes.
 * `aktionen` are the core's live labels in order; "Quelle lesen" shows only while it runs, the read
 * source then stands in `gelesen` by name.
 */
export function verlaufZeilen(l: {
  gelesen: string[];
  aktionen: string[];
  geplant: number;
  planFertig: boolean;
  abschnitte: { bereit: number; geplant: number } | null;
}): VerlaufZeile[] {
  const zeilen: VerlaufZeile[] = l.gelesen.map((g) => ({ text: g, fertig: true }));
  const letzte = l.aktionen.length - 1;
  const aktionen = l.aktionen.filter((a, i) => a !== "Quelle lesen" || (i === letzte && !l.planFertig));
  // Once the plan is back, the window names it with its title instead.
  if (l.geplant > 0 && !l.planFertig) {
    const fertig = aktionen.some((a) => a !== "Quelle lesen");
    const text = `Gliederung: ${l.geplant} ${l.geplant === 1 ? "Schritt" : "Schritte"}`;
    zeilen.push({ text: fertig ? text : `${text} …`, fertig });
  }
  aktionen.forEach((a, i) => {
    const laeuft = i === aktionen.length - 1 && !l.planFertig;
    zeilen.push(laeuft ? { text: `${a} …`, fertig: false } : { text: erledigt(a), fertig: true });
  });
  if (l.abschnitte && l.abschnitte.geplant > 0)
    zeilen.push({
      text: `Abschnitte geprüft: ${l.abschnitte.bereit} von ${l.abschnitte.geplant}`,
      fertig: l.abschnitte.bereit >= l.abschnitte.geplant,
    });
  return zeilen;
}

/**
 * Whether a built section is ready to play (AT1895): includes sections with bounded layout probe
 * findings (`spielbar`) so lesson preparation finishes cleanly on 100 % / Go instead of hanging.
 */
export function abschnittFertig(a: { bereit: boolean; spielbar?: boolean }): boolean {
  return a.bereit || Boolean(a.spielbar);
}

/** Count of sections ready to play in a preparation snapshot. */
export function abschnitteBereit(v: {
  bereit: number;
  abschnitte: { bereit: boolean; spielbar?: boolean }[];
}): number {
  return Math.max(v.bereit, v.abschnitte.filter(abschnittFertig).length);
}

/**
 * AT1895: concise user-facing status for an unready section — never raw internal probe diagnostics
 * ("Probe mit Befund", "überdeckt", KaTeX/script internals), which belong in the developer log.
 */
export function abschnittHinweis(
  a: { punkt: number; probe: string; drehbuch: string[] },
  laeuft: boolean,
): string {
  const nr = a.punkt + 1;
  if (laeuft) {
    if (a.probe === "befunde" || a.drehbuch.length > 0) return `Abschnitt ${nr} wird nachgebessert …`;
    if (a.probe === "gebeten") return `Abschnitt ${nr} wird geprüft …`;
    return `Abschnitt ${nr} wird vorbereitet …`;
  }
  return `Abschnitt ${nr} wird beim Start live erklärt.`;
}

/** Token usage reported for an AI step during preparation (#3103, Karte 3329). */
export interface LiveVerbrauch {
  tokens_ein: number;
  tokens_aus: number;
  cache_treffer?: number;
}

export type SchrittQuelle = "code" | "ki";

const CODE_SCHRITT = /^(?:Assembler · |Quelle (?:lesen|gelesen|suchen|gesucht)|Blatt (?:lesen|gelesen)|Ordner (?:prüfen|geprüft))/;

/** Distinguishes deterministic local code steps (0 AI tokens) from AI-driven steps (#3103). */
export function schrittQuelle(text: string): SchrittQuelle {
  return CODE_SCHRITT.test(text) ? "code" : "ki";
}

/** Formats token counts with German thousands separators for tabular display and clipboard export. */
export function formatiereTokens(n: number): string {
  return Math.max(0, Math.round(n)).toLocaleString("de-DE");
}

function formatiereInOut(tokensEin: number, tokensAus: number, cacheTreffer = 0): string {
  const cache = Math.min(Math.max(0, Math.round(cacheTreffer)), Math.max(0, Math.round(tokensEin)));
  const inText =
    cache > 0
      ? `${formatiereTokens(tokensEin)} In (davon ${formatiereTokens(cache)} Cache)`
      : `${formatiereTokens(tokensEin)} In`;
  return `${inText} / ${formatiereTokens(tokensAus)} Out`;
}

/** Attributes an incoming AI token usage event to the most recent AI step (or -1 as fallback). */
export function bucheLiveVerbrauch(
  aktionen: string[],
  bisher: Record<number, LiveVerbrauch>,
  neu: LiveVerbrauch,
): Record<number, LiveVerbrauch> {
  if (neu.tokens_ein <= 0 && neu.tokens_aus <= 0) return bisher;
  let ziel = -1;
  for (let i = aktionen.length - 1; i >= 0; i--) {
    if (schrittQuelle(aktionen[i]) === "ki") {
      ziel = i;
      break;
    }
  }
  const alt = bisher[ziel];
  const cache = (alt?.cache_treffer ?? 0) + Math.max(0, neu.cache_treffer ?? 0);
  const eintrag: LiveVerbrauch = {
    tokens_ein: (alt?.tokens_ein ?? 0) + Math.max(0, neu.tokens_ein),
    tokens_aus: (alt?.tokens_aus ?? 0) + Math.max(0, neu.tokens_aus),
  };
  if (cache > 0) eintrag.cache_treffer = cache;
  return {
    ...bisher,
    [ziel]: eintrag,
  };
}

/** Compact per-step source & token label shown on each live activity row (#3103). */
export function schrittTokenText(quelle: SchrittQuelle, tokens: LiveVerbrauch | undefined, aktiv: boolean): string {
  if (quelle === "code") return "Code · 0 Tokens";
  if (tokens && (tokens.tokens_ein > 0 || tokens.tokens_aus > 0)) {
    const gesamt = tokens.tokens_ein + tokens.tokens_aus;
    return `KI · ${formatiereTokens(gesamt)} Tokens (${formatiereInOut(tokens.tokens_ein, tokens.tokens_aus, tokens.cache_treffer)})`;
  }
  return aktiv ? "KI · läuft" : "KI";
}

export interface LiveBilanz {
  codeSchritte: number;
  kiSchritte: number;
  tokensEin: number;
  tokensAus: number;
  cacheTreffer: number;
  tokensGesamt: number;
  text: string;
}

/** Formats the AI summary badge honestly: never shows "0 Tokens" while AI steps run or lack usage data (FB3446). */
export function kiBilanzText(
  bilanz: Pick<LiveBilanz, "kiSchritte" | "tokensEin" | "tokensAus" | "tokensGesamt"> & { cacheTreffer?: number },
  laeuft: boolean,
): string {
  if (bilanz.tokensGesamt > 0) {
    return `KI: ${bilanz.kiSchritte} · ${formatiereTokens(bilanz.tokensGesamt)} Tokens (${formatiereInOut(bilanz.tokensEin, bilanz.tokensAus, bilanz.cacheTreffer)})`;
  }
  if (bilanz.kiSchritte === 0) return "KI: 0 · 0 Tokens";
  return laeuft
    ? `KI: ${bilanz.kiSchritte} · läuft …`
    : `KI: ${bilanz.kiSchritte} · keine Token-Angabe`;
}

/** Summarizes local-code vs. AI steps and total token usage across the live activity log (#3103, FB3446). */
export function liveBilanz(
  aktionen: string[],
  verbrauch?: Record<number, LiveVerbrauch>,
  laeuft = false,
): LiveBilanz {
  let codeSchritte = 0;
  let kiSchritte = 0;
  for (const a of aktionen) {
    if (schrittQuelle(a) === "code") codeSchritte += 1;
    else kiSchritte += 1;
  }
  let tokensEin = 0;
  let tokensAus = 0;
  let cacheTreffer = 0;
  if (verbrauch) {
    for (const v of Object.values(verbrauch)) {
      tokensEin += Math.max(0, v.tokens_ein);
      tokensAus += Math.max(0, v.tokens_aus);
      cacheTreffer += Math.max(0, v.cache_treffer ?? 0);
    }
  }
  const tokensGesamt = tokensEin + tokensAus;
  const gesamtText =
    tokensGesamt > 0
      ? `Gesamt: ${formatiereTokens(tokensGesamt)} Tokens (${formatiereInOut(tokensEin, tokensAus, cacheTreffer)})`
      : kiSchritte === 0
        ? "Gesamt: 0 Tokens"
        : laeuft
          ? "Gesamt: läuft …"
          : "Gesamt: keine Token-Angabe";
  const text = `Code: ${codeSchritte} (0 Tokens) · KI: ${kiSchritte} · ${gesamtText}`;
  return { codeSchritte, kiSchritte, tokensEin, tokensAus, cacheTreffer, tokensGesamt, text };
}

/** Formats the structured live activity log for clipboard export (#3103). */
export function formatiereLiveProtokoll(
  aktionen: string[],
  laeuft: boolean,
  verbrauch?: Record<number, LiveVerbrauch>,
): string {
  const bilanz = liveBilanz(aktionen, verbrauch, laeuft);
  const schritte = aktionen.length === 1 ? "1 Schritt" : `${aktionen.length} Schritte`;
  const kopf = `Live-Aktivität (${schritte} · ${bilanz.text})`;
  if (aktionen.length === 0) return kopf;
  const zeilen = aktionen.map((roh, i) => {
    const aktiv = laeuft && i === aktionen.length - 1;
    const quelle = schrittQuelle(roh);
    const zeichen = aktiv ? "…" : "✓";
    const badge = schrittTokenText(quelle, verbrauch?.[i], aktiv);
    const text = aktiv ? `${roh} …` : erledigt(roh);
    return `${i + 1}. [${zeichen}] [${badge}] ${text}`;
  });
  return [kopf, ...zeilen].join("\n");
}



import { invoke } from "@tauri-apps/api/core";
import type { EinstufungsAntwort } from "../../../../typen/EinstufungsAntwort";
import type { EinstufungsFrage } from "../../../../typen/EinstufungsFrage";
import type { FeynmanPruefung } from "../../../../typen/FeynmanPruefung";
import type { MessErgebnis } from "../../../../typen/MessErgebnis";
import type { Messung } from "../../../../typen/Messung";
import type { VorbereitungWas } from "../../../../typen/VorbereitungWas";
import { leseAppSprache, pl, uebersetze, type AppSprache } from "../../einstellungen/appSprache";

export interface FeynmanPunktEingabe {
  id: string;
  frage: string;
  erwartet: string;
}

export function feynmanPunkteAus(fragen: EinstufungsFrage[]): FeynmanPunktEingabe[] {
  return fragen.map((f) => {
    const teile: string[] = [];
    for (const idx of f.richtig) {
      const opt = f.optionen.find((o) => o.index === idx);
      if (opt?.text.trim()) teile.push(opt.text.trim());
    }
    const antwort = f.antwort.trim();
    if (antwort && !teile.some((t) => t.toLowerCase() === antwort.toLowerCase())) {
      teile.push(antwort);
    }
    return {
      id: f.id,
      frage: f.frage,
      erwartet: teile.join(" — "),
    };
  });
}

const ANKER_STOPP = new Set([
  "aber", "alle", "also", "auch", "beim", "bereits", "bleibt", "dabei", "dadurch", "dafür",
  "damit", "dann", "daran", "darauf", "daraus", "dass", "dazu", "dein", "deine", "dem", "den",
  "denn", "der", "des", "deshalb", "dich", "die", "dies", "diese", "diesem", "diesen", "dieser",
  "dieses", "doch", "dort", "durch", "ein", "eine", "einem", "einen", "einer", "eines", "entsteht",
  "ergibt", "etwa", "etwas", "fällt", "folgt", "formel", "formeln", "frage", "für", "ganz",
  "genau", "gibt", "gilt", "gleich", "gleichung", "groß", "gut", "haben", "hängt", "heißt",
  "hier", "ich", "ihm", "ihn", "ihr", "ihre", "immer", "ist", "jedes", "jetzt", "kann", "kein",
  "keine", "klar", "klein", "kurz", "lautet", "liegt", "man", "mehr", "mein", "meine", "mich",
  "mir", "mit", "muss", "nach", "nicht", "nichts", "noch", "nur", "oder", "ohne", "sehr", "sein",
  "seine", "sich", "sie", "sind", "sitzen", "sitzt", "sondern", "steht", "stehen", "thema",
  "über", "und", "uns", "unter", "vom", "von", "vor", "wann", "war", "warum", "was", "weil",
  "welche", "welcher", "welches", "wenn", "wer", "werden", "wie", "wieder", "wird", "wobei",
  "zeigt", "zum", "zur", "zwar", "zwischen",
]);
const LATEX_BEREICH = /\$\$[\s\S]*?\$\$|\$[^$]*\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)/g;
const FORMEL_ZEICHEN = /[\d=/^_\\<>+*(){}[\]]/;

/**
 * FL7B: Extracts up to 8 spoiler-free cue words strictly from question prompts — never from
 * answer options, solutions, formulas, or numbers.
 */
export function stichwortAnkerAus(fragen: EinstufungsFrage[]): string[] {
  const gesehen = new Set<string>();
  const out: string[] = [];
  for (const f of fragen) {
    const ohneFormel = f.frage.replace(LATEX_BEREICH, " ");
    for (const roh of ohneFormel.split(/\s+/)) {
      const wort = roh.replace(/^[^\p{L}\p{N}-]+|[^\p{L}\p{N}-]+$/gu, "");
      if (wort.length < 3 || FORMEL_ZEICHEN.test(wort)) continue;
      const klein = wort.toLowerCase();
      if (ANKER_STOPP.has(klein) || gesehen.has(klein)) continue;
      gesehen.add(klein);
      out.push(wort);
      if (out.length >= 8) return out;
    }
  }
  return out;
}

export const SKIZZE_BILD_TYPEN = ["image/png", "image/jpeg", "image/webp"] as const;
/** Matches `lern_core::bruecke::MAX_BILD` (2 MiB). */
export const SKIZZE_BILD_MAX_BYTES = 2 * 1024 * 1024;
const SKIZZE_BILD_ENDUNG = /\.(png|jpe?g|webp)$/i;

/** Validates file type (falls back to extension when the picker omits MIME) and byte limit. */
export function pruefeSkizzeBild(
  datei: Pick<File, "name" | "type" | "size">,
  sprache: AppSprache = leseAppSprache(),
): string | null {
  const typOk = datei.type
    ? (SKIZZE_BILD_TYPEN as readonly string[]).includes(datei.type.toLowerCase())
    : SKIZZE_BILD_ENDUNG.test(datei.name);
  if (!typOk) return uebersetze(sprache, "Nur PNG, JPEG oder WebP sind erlaubt.", "Only PNG, JPEG, or WebP are allowed.");
  if (datei.size <= 0) return uebersetze(sprache, "Die Bilddatei ist leer.", "The image file is empty.");
  if (datei.size > SKIZZE_BILD_MAX_BYTES) {
    return uebersetze(sprache, "Das Bild ist zu groß (höchstens 2 MB).", "The image is too large (max. 2 MB).");
  }
  return null;
}

export function leseSkizzeBildBase64(datei: File, sprache: AppSprache = leseAppSprache()): Promise<string> {
  return new Promise((fertig, fehler) => {
    const leser = new FileReader();
    const bildFehler = () => new Error(uebersetze(sprache, "Bild nicht lesbar.", "Image could not be read."));
    leser.onload = () => {
      const ergebnis = typeof leser.result === "string" ? leser.result : "";
      const komma = ergebnis.indexOf(",");
      if (komma < 0) {
        fehler(bildFehler());
        return;
      }
      fertig(ergebnis.slice(komma + 1));
    };
    leser.onerror = () => fehler(bildFehler());
    leser.readAsDataURL(datei);
  });
}

function skizzeFeld(skizze?: string): { skizze: string } | object {
  const sauber = skizze?.trim();
  return sauber ? { skizze: sauber } : {};
}

export const messenApi = {
  /** The core decides whether a run measures (NO7): vault cards first, otherwise fast AI domain MC. */
  fragen: (was: VorbereitungWas, wunsch: unknown) => invoke<Messung | null>("tutor_messen_fragen", { was, wunsch }),
  abgeben: (id: string, thema: string, antworten: EinstufungsAntwort[]) =>
    invoke<MessErgebnis>("tutor_messen_abgeben", { id, thema, antworten }),
  feynmanPruefen: (
    thema: string,
    themaTitel: string,
    punkte: FeynmanPunktEingabe[],
    erklaerung: string,
    skizze?: string,
  ) =>
    invoke<FeynmanPruefung>("tutor_messen_feynman_pruefen", {
      thema,
      themaTitel,
      punkte,
      erklaerung,
      ...skizzeFeld(skizze),
    }),
  feynmanAbgeben: (id: string, thema: string, erklaerung: string, pruefung: FeynmanPruefung, skizze?: string) =>
    invoke<MessErgebnis>("tutor_messen_feynman_abgeben", { id, thema, erklaerung, pruefung, ...skizzeFeld(skizze) }),
  handschriftErkennen: (titel: string, bild: string) =>
    invoke<string>("handschrift_erkennen", { titel, bild }),
};

/** Questions of one run waiting for him: `key` of its window, `id` of the run in the core's log. */
export interface OffeneMessung {
  key: string;
  id: string;
  messung: Messung;
  sichtbar: boolean;
}

const MAX_PUNKT_ZEICHEN = 56;
// Raw LaTeX delimiters or commands must never be truncated or shown unrendered in the plain-text status banner (#2022).
const HAT_LATEX = /[$\\]/;

function saubererTitel(text: string): string | null {
  const sauber = text.trim().replace(/[?:!.,;]+$/, "");
  if (!sauber || HAT_LATEX.test(sauber)) return null;
  if (sauber.length <= MAX_PUNKT_ZEICHEN) return sauber;
  return `${sauber.slice(0, MAX_PUNKT_ZEICHEN - 1).trimEnd()}…`;
}

function verbinde(namen: string[], sprache: AppSprache): string {
  const eindeutig = [...new Set(namen.map((n) => n.trim()).filter(Boolean))];
  const sichtbar = eindeutig.slice(0, 3);
  const rest = eindeutig.length - sichtbar.length;
  const basis =
    sichtbar.length <= 1
      ? (sichtbar[0] ?? "")
      : `${sichtbar.slice(0, -1).join(", ")} & ${sichtbar.at(-1)}`;
  return rest > 0 ? `${basis} (+${rest} ${uebersetze(sprache, "weitere", "more")})` : basis;
}

function zaehlZusammenfassung(fehltZahl: number, sitztZahl: number, sprache: AppSprache): string {
  const fehlt = pl(sprache, fehltZahl, "1 Thema wird", `${fehltZahl} Themen werden`, "1 topic will be", `${fehltZahl} topics will be`);
  const sitztKurz = pl(sprache, sitztZahl, "1 Thema", `${sitztZahl} Themen`, "1 topic", `${sitztZahl} topics`);
  if (fehltZahl > 0 && sitztZahl > 0) {
    return uebersetze(
      sprache,
      `Vorwissen übernommen: ${fehlt} zuerst erklärt, ${sitztKurz} kürzer.`,
      `Prior knowledge applied: ${fehlt} explained first, ${sitztKurz} kept brief.`,
    );
  }
  if (fehltZahl > 0) {
    return uebersetze(
      sprache,
      `Vorwissen übernommen: ${fehlt} zuerst erklärt.`,
      `Prior knowledge applied: ${fehlt} explained first.`,
    );
  }
  if (sitztZahl > 0) {
    const sitztVoll = pl(sprache, sitztZahl, "1 Thema sitzt", `${sitztZahl} Themen sitzen`, "1 topic is solid", `${sitztZahl} topics are solid`);
    return uebersetze(
      sprache,
      `Vorwissen übernommen: ${sitztVoll} – wird kürzer gehalten.`,
      `Prior knowledge applied: ${sitztVoll} — will be kept brief.`,
    );
  }
  return uebersetze(
    sprache,
    "Übernommen: Antworten fließen in die Lektion ein.",
    "Applied: answers will shape the lesson.",
  );
}

/**
 * UG1828 / #2022: short, concrete plain-text summary of what Messen took over from the learner's
 * answers (clean concept titles when available, otherwise clean topic counts — never raw LaTeX question text).
 */
export function messenZusammenfassung(
  _messung: Messung,
  ergebnis: MessErgebnis,
  sprache: AppSprache = leseAppSprache(),
): string {
  const fehltNamen = ergebnis.fehlt.map((k) => saubererTitel(k.titel));
  const sitztNamen = ergebnis.sitzt.map((k) => saubererTitel(k.titel));
  const alleNamenSauber =
    (ergebnis.fehlt.length > 0 || ergebnis.sitzt.length > 0) &&
    fehltNamen.every((n): n is string => n !== null) &&
    sitztNamen.every((n): n is string => n !== null);
  if (alleNamenSauber) {
    const fehltText = verbinde(fehltNamen, sprache);
    const sitztText = verbinde(sitztNamen, sprache);
    if (fehltText && sitztText) {
      return uebersetze(
        sprache,
        `Übernommen: ${fehltText} zuerst erklären; ${sitztText} kürzer.`,
        `Applied: explain ${fehltText} first; keep ${sitztText} brief.`,
      );
    }
    if (fehltText) {
      return uebersetze(
        sprache,
        `Übernommen: ${fehltText} zuerst erklären.`,
        `Applied: explain ${fehltText} first.`,
      );
    }
    if (sitztText) {
      return uebersetze(
        sprache,
        `Übernommen: ${sitztText} sitzt – wird kürzer gehalten.`,
        `Applied: ${sitztText} already solid — will be kept brief.`,
      );
    }
  }
  const fehltZahl = ergebnis.fehlt.length || ergebnis.fragen.filter((f) => !f.richtig).length;
  const sitztZahl = ergebnis.sitzt.length || ergebnis.fragen.filter((f) => f.richtig).length;
  return zaehlZusammenfassung(fehltZahl, sitztZahl, sprache);
}

let offene: OffeneMessung[] = [];
// Runs whose answers went in: the mark then says the tiles are being fitted.
let abgegeben = new Set<string>();
// UG1828: short visible takeaway per window key after Messen finishes.
let zusammenfassungen = new Map<string, string>();
const hoerer = new Set<() => void>();
const melde = () => {
  for (const h of hoerer) h();
};

/**
 * NO7, „Messen“: the check questions of the preparations that wait for him. The mark in the header
 * says „braucht dich“ while a run has questions; „Beantworten“ shows the window, putting it away
 * keeps them; „Abgeben“ hands them to the core and the run goes on.
 */
export const messen = {
  abonniere(h: () => void) {
    hoerer.add(h);
    return () => void hoerer.delete(h);
  },
  offene: () => offene,
  wartet: (key: string) => offene.some((o) => o.key === key),
  abgegeben: (key: string) => abgegeben.has(key),
  zusammenfassung: (key: string): string | null => zusammenfassungen.get(key) ?? null,
  frage(key: string, id: string, messung: Messung) {
    offene = [...offene.filter((o) => o.key !== key), { key, id, messung, sichtbar: false }];
    abgegeben = new Set([...abgegeben].filter((k) => k !== key));
    const neu = new Map(zusammenfassungen);
    neu.delete(key);
    zusammenfassungen = neu;
    melde();
  },
  zeige(key: string, sichtbar = true) {
    offene = offene.map((o) => (o.key === key ? { ...o, sichtbar } : sichtbar ? { ...o, sichtbar: false } : o));
    melde();
  },
  async abgeben(key: string, antworten: EinstufungsAntwort[]) {
    const o = offene.find((x) => x.key === key);
    if (!o) return null;
    if (import.meta.env.DEV && o.id.startsWith("dev-demo-")) {
      const r: MessErgebnis = { fragen: [], fehlt: [], sitzt: [] };
      offene = offene.filter((x) => x.key !== key);
      abgegeben = new Set([...abgegeben, key]);
      zusammenfassungen = new Map([...zusammenfassungen, [key, messenZusammenfassung(o.messung, r)]]);
      melde();
      return r;
    }
    const r = await messenApi.abgeben(o.id, o.messung.thema.id, antworten);
    offene = offene.filter((x) => x.key !== key);
    abgegeben = new Set([...abgegeben, key]);
    zusammenfassungen = new Map([...zusammenfassungen, [key, messenZusammenfassung(o.messung, r)]]);
    melde();
    return r;
  },
  async abgebenFeynman(key: string, erklaerung: string, pruefung: FeynmanPruefung, skizze?: string) {
    const o = offene.find((x) => x.key === key);
    if (!o) return null;
    if (import.meta.env.DEV && o.id.startsWith("dev-demo-")) {
      const r: MessErgebnis = { fragen: [], fehlt: [], sitzt: [] };
      offene = offene.filter((x) => x.key !== key);
      abgegeben = new Set([...abgegeben, key]);
      zusammenfassungen = new Map([...zusammenfassungen, [key, messenZusammenfassung(o.messung, r)]]);
      melde();
      return r;
    }
    const r = await messenApi.feynmanAbgeben(o.id, o.messung.thema.id, erklaerung, pruefung, skizze);
    offene = offene.filter((x) => x.key !== key);
    abgegeben = new Set([...abgegeben, key]);
    zusammenfassungen = new Map([...zusammenfassungen, [key, messenZusammenfassung(o.messung, r)]]);
    melde();
    return r;
  },
  weg(key: string) {
    if (!offene.some((o) => o.key === key) && !abgegeben.has(key) && !zusammenfassungen.has(key)) return;
    offene = offene.filter((o) => o.key !== key);
    abgegeben = new Set([...abgegeben].filter((k) => k !== key));
    const neu = new Map(zusammenfassungen);
    neu.delete(key);
    zusammenfassungen = neu;
    melde();
  },
};

import { faecherUebersicht, type FachZeile } from "../../api";
import { hilfsmittelText } from "../../ansichten/pruefungen-darstellung";
import { lernmittelListe } from "../../cortex/fachApi";
import { appLocale, leseAppSprache } from "../../einstellungen/appSprache";
import { explorerApi } from "../../explorer/api";
import type { FreiModell } from "../../tutor/frei/modellwahl.platz";
import type { Datei } from "../../../../typen/Datei";
import {
  FAECHER_THEMEN,
  type AssembledBriefing,
  type AssemblerAuftrag,
  type CortexThemaStand,
  type ModellId,
  type Modus,
  type RedemengeWahl,
} from "./daten";
import type { LiveAbAnfrage } from "./kalibrierungStore";
import { geruestAlsText } from "./vorlagenGeruest";

export interface SkriptQuelle {
  id: string;
  name: string;
  pfad: string;
  art: "skript" | "pdf" | "notiz" | "lernmittel";
}

export interface AssemblerVaultDaten {
  cortexe: CortexThemaStand[];
  skripteJeCortex: Record<string, SkriptQuelle[]>;
  alleSkripte: SkriptQuelle[];
  quelle: "vault" | "demo";
}

export const FALLBACK_MODELLE: readonly FreiModell[] = [
  { verbindung: "claude-abo", modell: "claude-opus-4-6", name: "Claude Opus (Fallback)" },
  { verbindung: "claude-abo", modell: "claude-sonnet-4-6", name: "Claude Sonnet (Fallback)" },
  { verbindung: "google-api", modell: "gemini-2.5-pro", name: "Gemini Pro (Fallback)" },
  { verbindung: "google-api", modell: "gemini-2.5-flash", name: "Gemini Flash (Fallback)" },
  { verbindung: "openai-api", modell: "gpt-5", name: "GPT (Fallback)" },
];

export const REDEMENGE_TEXT: Record<RedemengeWahl, string> = {
  knapp: "Knapp",
  normal: "Normal",
  ausfuehrlich: "Ausführlich",
};

export const MODUS_TEXT: Record<Exclude<Modus, "alle">, string> = {
  lektion: "Lektion",
  uebung: "Übung",
  vorlesung: "Vorlesung",
  zwischenfrage: "Zwischenfrage",
};

export const modellSchluessel = (m: FreiModell) => `${m.verbindung}\n${m.modell}`;

/** Maps a concrete configured model ID to the G3 rule family used by `assembleCortexBriefing`. */
export function modellZuFamilie(modell: string): Exclude<ModellId, "alle"> {
  const s = modell.toLowerCase();
  if (s.includes("opus")) return "claude-opus";
  if (s.includes("claude") || s.includes("sonnet") || s.includes("haiku")) return "claude-sonnet";
  if (s.includes("gemini") && s.includes("flash")) return "gemini-flash";
  if (s.includes("gemini")) return "gemini-pro";
  return "gpt";
}

const dateiname = (pfad: string) => pfad.split("/").pop() || pfad;

const slugify = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "cortex";

const istQuelle = (pfad: string) => /\.(pdf|md|txt)$/i.test(pfad);

function dateiZuQuelle(d: Datei): SkriptQuelle {
  const istPdf = /\.pdf$/i.test(d.pfad);
  const art: SkriptQuelle["art"] = d.art === "skript" ? "skript" : istPdf ? "pdf" : "notiz";
  return {
    id: d.kennung,
    name: dateiname(d.pfad),
    pfad: d.pfad,
    art,
  };
}

function dedupeUndSortiereQuellen(liste: SkriptQuelle[]): SkriptQuelle[] {
  const gesehen = new Set<string>();
  const einzig: SkriptQuelle[] = [];
  for (const q of liste) {
    const key = q.pfad.toLowerCase();
    if (gesehen.has(key)) continue;
    gesehen.add(key);
    einzig.push(q);
  }
  const rang = (q: SkriptQuelle) => (q.art === "skript" ? 0 : q.art === "pdf" ? 1 : q.art === "lernmittel" ? 2 : 3);
  return einzig.sort((a, b) => rang(a) - rang(b) || a.name.localeCompare(b.name, appLocale(leseAppSprache())));
}

function passtDateiZuNamen(d: Datei, namen: string[]): boolean {
  const normNamen = namen.map((n) => n.trim().toLowerCase()).filter(Boolean);
  const cortex = d.cortex?.trim().toLowerCase() ?? "";
  const ersterOrdner = d.pfad.split("/")[0]?.trim().toLowerCase() ?? "";
  return normNamen.some((n) => cortex === n || ersterOrdner === n);
}

function fachZuCortexStand(f: FachZeile, skripte: SkriptQuelle[]): CortexThemaStand {
  const fachName = f.kurz && f.kurz.toLowerCase() !== f.titel.toLowerCase() ? `${f.kurz} · ${f.titel}` : f.titel;
  const sitzt = f.themen.filter((t) => t.stufe === "A").map((t) => t.titel);
  const nachfragen = f.themen.filter((t) => t.stufe === "H" || t.stufe === "C").map((t) => t.titel);
  const fehlt = f.themen.filter((t) => t.stufe === null).map((t) => t.titel).slice(0, 5);
  const hilfsmittel = hilfsmittelText(f.angaben?.hilfsmittel) ?? "Keine Angabe";
  const pruefung = f.termin
    ? `Prüfung am ${f.termin}${f.tage_bis !== null && f.tage_bis >= 0 ? ` (in ${f.tage_bis} Tagen)` : ""}`
    : "Kein Prüfungstermin hinterlegt";

  return {
    id: `vault-fach:${f.id}`,
    fachId: f.id,
    fachName,
    titel: f.themen[0]?.titel ?? f.titel,
    pruefungsrelevanz: f.tage_bis !== null && f.tage_bis >= 0 && f.tage_bis <= 30 ? "hoch" : "mittel",
    altpruefungenText: pruefung,
    hauptskript: skripte[0]?.name ?? "Kein Skriptum hinterlegt",
    pruefer: f.angaben?.prof ?? "—",
    hilfsmittel,
    langzeit: {
      sitzt,
      nachfragen,
      fehlt,
      wasWirkt: "Echter Vault-Cortex: Kachel auf Basis deines Wunsch-Themas und Skriptums testen.",
      wirktKacheln: [],
    },
    kurzzeit7Tage: {
      letzteEinheit: "Aus aktuellem Vault-Stand geladen",
      geradeGeuebt: nachfragen.slice(0, 2),
      nachgeprueftSitzt: sitzt.slice(0, 2),
      nachgeprueftFehlt: fehlt.slice(0, 2),
      beobachtet: [],
    },
    haenger: [],
    ursache: null,
    kuerzenStreichen: sitzt.slice(0, 3).map((t) => `${t} kurz halten (sitzt bereits)`),
  };
}

function ordnerZuCortexStand(name: string, skripte: SkriptQuelle[]): CortexThemaStand {
  return {
    id: `vault-cortex:${name}`,
    fachId: slugify(name),
    fachName: name,
    titel: name,
    pruefungsrelevanz: "mittel",
    altpruefungenText: "Cortex-Ordner aus Datei-Vault",
    hauptskript: skripte[0]?.name ?? "Kein Skriptum hinterlegt",
    pruefer: "—",
    hilfsmittel: "Keine Angabe",
    langzeit: {
      sitzt: [],
      nachfragen: [],
      fehlt: [name],
      wasWirkt: "Echter Vault-Cortex: Kachel auf Basis deines Wunsch-Themas und Skriptums testen.",
      wirktKacheln: [],
    },
    kurzzeit7Tage: {
      letzteEinheit: "Aus Datei-Vault geladen",
      geradeGeuebt: [],
      nachgeprueftSitzt: [],
      nachgeprueftFehlt: [],
      beobachtet: [],
    },
    haenger: [],
    ursache: null,
    kuerzenStreichen: [],
  };
}

export function demoVaultFallback(themen: readonly CortexThemaStand[] = FAECHER_THEMEN): AssemblerVaultDaten {
  const skripteJeCortex: Record<string, SkriptQuelle[]> = {};
  const alle: SkriptQuelle[] = [];
  for (const t of themen) {
    const quelle: SkriptQuelle = {
      id: `demo-${t.id}`,
      name: t.hauptskript,
      pfad: t.hauptskript,
      art: "skript",
    };
    skripteJeCortex[t.id] = [quelle];
    alle.push(quelle);
  }
  return {
    cortexe: [...themen],
    skripteJeCortex,
    alleSkripte: dedupeUndSortiereQuellen(alle),
    quelle: "demo",
  };
}

/**
 * Loads all real subjects (`faecher_uebersicht`) and file-vault Cortices (`dateien_vaults` +
 * `dateien_baum`) together with their PDFs/scripts (`lernmittel_liste` + vault files).
 * Falls back cleanly to demo data when the vault is empty or running in browser dev mode.
 */
export async function ladeAssemblerVaultDaten(
  fallbackThemen: readonly CortexThemaStand[] = FAECHER_THEMEN,
): Promise<AssemblerVaultDaten> {
  const [uebersicht, vaults] = await Promise.all([
    faecherUebersicht().catch(() => null),
    explorerApi.vaults().catch(() => []),
  ]);

  const aktiveVaults = vaults.filter((v) => v.pfad);
  const baeume = (
    await Promise.all(aktiveVaults.map((v) => explorerApi.baum(v.id).catch(() => null)))
  ).filter((b): b is NonNullable<typeof b> => b !== null);

  const alleDateien = baeume.flatMap((b) => b.dateien).filter((d) => d.da && istQuelle(d.pfad));
  const alleSkripte = dedupeUndSortiereQuellen(alleDateien.map(dateiZuQuelle));

  const faecher = uebersicht?.faecher ?? [];
  const lernmittelListen = await Promise.all(
    faecher.map((f) => lernmittelListe(f.id).catch(() => [])),
  );

  const cortexe: CortexThemaStand[] = [];
  const skripteJeCortex: Record<string, SkriptQuelle[]> = {};
  const bekannteNamen = new Set<string>();

  faecher.forEach((f, idx) => {
    const namen = [f.titel, f.kurz ?? "", f.id].filter(Boolean);
    for (const n of namen) bekannteNamen.add(n.trim().toLowerCase());

    const ausBaum = alleDateien.filter((d) => passtDateiZuNamen(d, namen)).map(dateiZuQuelle);
    const ausLernmittel: SkriptQuelle[] = lernmittelListen[idx].map((l) => ({
      id: l.datei,
      name: l.titel,
      pfad: l.titel,
      art: "lernmittel",
    }));
    const skripte = dedupeUndSortiereQuellen([...ausBaum, ...ausLernmittel]);
    const stand = fachZuCortexStand(f, skripte);
    cortexe.push(stand);
    skripteJeCortex[stand.id] = skripte;
  });

  const ordnerCortexe = [...new Set(baeume.flatMap((b) => b.cortex))].sort((a, b) =>
    a.localeCompare(b, appLocale(leseAppSprache())),
  );
  for (const name of ordnerCortexe) {
    if (bekannteNamen.has(name.trim().toLowerCase())) continue;
    const skripte = dedupeUndSortiereQuellen(
      alleDateien.filter((d) => passtDateiZuNamen(d, [name])).map(dateiZuQuelle),
    );
    const stand = ordnerZuCortexStand(name, skripte);
    cortexe.push(stand);
    skripteJeCortex[stand.id] = skripte;
  }

  if (cortexe.length === 0) {
    return demoVaultFallback(fallbackThemen);
  }

  return {
    cortexe,
    skripteJeCortex,
    alleSkripte: dedupeUndSortiereQuellen([
      ...alleSkripte,
      ...Object.values(skripteJeCortex).flat(),
    ]),
    quelle: "vault",
  };
}

/** Builds the live Minitest request for `ab_varianten_erzeugen` from the current Assembler inputs. */
export function baueMinitestAnfrage({
  auftrag,
  briefing,
  modell,
  aufwand,
}: {
  auftrag: AssemblerAuftrag;
  briefing: AssembledBriefing;
  modell: FreiModell;
  aufwand: string;
}): LiveAbAnfrage {
  const redemenge: RedemengeWahl = auftrag.redemenge ?? "normal";
  const modusLabel = MODUS_TEXT[auftrag.modus];
  const redeLabel = REDEMENGE_TEXT[redemenge];
  const top1 = briefing.top3[0]?.vorlage;
  const skriptText = auftrag.skriptumDatei?.trim() || briefing.thema.hauptskript;

  const wunschZeile = auftrag.wunsch.trim()
    ? `Erklärwunsch: ${auftrag.wunsch.trim()}`
    : `Erklärwunsch: Klares, interaktives Kernbild und passende Formel zu „${briefing.thema.titel}“`;

  const aufgabe = [
    `Fach / Cortex: ${briefing.thema.fachName}`,
    `Thema: ${briefing.thema.titel}`,
    `Modus: ${modusLabel}`,
    `Redemenge: ${redeLabel}`,
    `Skriptum / Quelle: ${skriptText}`,
    wunschZeile,
    `Top-3-Vorlagen vom Code-Router: ${briefing.top3.map((r) => `${r.vorlage.key} (${r.vorlage.titel})`).join(", ")}`,
  ].join("\n");

  const kriterium = [
    `Führungs-Grad: ${briefing.fuehrung.titel}`,
    `Redemenge (${redeLabel}): ${
      redemenge === "knapp"
        ? "sehr komprimiert, Stichpunkte & Kernformel ohne Fließtext"
        : redemenge === "ausfuehrlich"
          ? "ausführliche Zwischenschritte, klare Herleitungs-Hinweise & Begründungen"
          : "ausgewogen: Bild + Formel + 1–2 prägnante Sätze"
    }`,
    top1 ? `Bevorzugte Kopplung (${top1.key}): ${top1.kopplung}` : "",
    top1 ? geruestAlsText(top1.key) : "",
  ]
    .filter(Boolean)
    .join("\n");

  const aktiveRegeln = [
    ...briefing.schichten.fach,
    ...briefing.schichten.persoenlich,
    ...briefing.schichten.modell,
  ]
    .slice(0, 6)
    .map((b) => `- ${b.titel}: ${b.text}`)
    .join("\n");

  return {
    verbindung: modell.verbindung,
    modell: modell.modell,
    aufwand,
    vorlage_key: top1?.key ?? "funktion-regler",
    titel: `${briefing.thema.fachName} · ${briefing.thema.titel}`,
    aufgabe,
    kriterium,
    modus: "minitest",
    runde: 1,
    gewinner_bisher: null,
    bisherige_html: null,
    feedback: aktiveRegeln
      ? `Aktive Cortex-Regeln:\n${aktiveRegeln}`
      : `Stoff-Grenze: ${briefing.skriptGrenze}`,
    komplett_neu: true,
  };
}

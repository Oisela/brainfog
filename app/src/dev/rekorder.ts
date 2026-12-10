import { chat } from "../brett/chat";
import { loesche, lies } from "../einstellungen/speicher";
import { beobachteFehler, leseFehler } from "../feedback/konsole";
import { beobachteOrt, leseKontext, type FeedbackKontext } from "../feedback/kontext";
import { nimmBildschirm } from "../feedback/screenshot";
import { klickZeile, mmss, ortZeile } from "../feedback/sprachFeedback";
import { sprachAufnahme } from "../sprache/aufnahme";
import { liveModus } from "../sprache/live";
import { trenneWerkzeuge } from "../tutor/TutorAntwort";
import { freiSteuerung } from "../tutor/frei/steuerung";

/**
 * DEV-only session recorder for the orange Test-Vault bar (DR1).
 * Captures event snapshots (no video), full tutor chat + tool calls, console logs, and
 * timestamped user comments as a structured local package, plus a local feedback channel
 * for fixes and questions linked to their snapshots. Never active in release builds.
 */

export const REKORDER_PAKET_KEY = "dev.rekorder.paket";
export const REKORDER_RUECKKANAL_KEY = "dev.rekorder.rueckkanal";
export const RUECKKANAL_EVENT = "dev-rekorder:rueckkanal";
export const DEV_META_BESITZER = "dev-meta";

/** Minimum gap between click/zoom snapshots so rapid interaction does not flood storage. */
export const SNAPSHOT_PAUSE_MS = 1500;
/** Cap on kept snapshots in one local package to stay within browser storage limits. */
export const MAX_SNAPSHOTS = 40;

export type SnapshotAusloeser = "start" | "tutor_schritt" | "klick" | "zoom" | "kommentar" | "senden" | "stopp";

export interface DevSnapshot {
  id: string;
  sek: number;
  zeit: string;
  ausloeser: SnapshotAusloeser;
  beschreibung: string;
  ansicht: string;
  lektion: string | null;
  schritt: string | null;
  dataUrl: string | null;
  hinweis: string | null;
}

export interface DevChatEintrag {
  nr: number;
  frage: string;
  antwort: string;
  werkzeuge: string[];
}

export interface DevKommentar {
  id: string;
  sek: number;
  zeit: string;
  quelle: "meta" | "tutor";
  art: "sprache" | "text";
  text: string;
  snapshotId: string | null;
}

export interface DevEreignis {
  sek: number;
  art: string;
  text: string;
  snapshotId?: string;
}

export interface DevRekorderPaket {
  version: 1;
  sitzungId: string;
  paketNr: number;
  erstelltAm: string;
  dauerSek: number;
  kontext: FeedbackKontext;
  snapshots: DevSnapshot[];
  chat: DevChatEintrag[];
  kommentare: DevKommentar[];
  ereignisse: DevEreignis[];
  logs: string[];
}

export interface DevFix {
  id: string;
  titel: string;
  beschreibung?: string;
  erledigt?: boolean;
}

export interface DevFrage {
  id: string;
  text: string;
  snapshotId?: string;
  bildUrl?: string;
  beantwortet?: boolean;
}

export interface DevRueckkanal {
  aktualisiertAm?: string;
  fixes: DevFix[];
  fragen: DevFrage[];
}

export interface MikrofonLage {
  tutorLiveAn: boolean;
  tutorStimme: "spricht" | "hoert" | "nimmt_auf" | null;
  aufnahmePhase: "ruhe" | "hoert" | "schreibt";
  aufnahmeBesitzer: string | null;
}

export type RekorderPhase = "ruhe" | "laeuft";

export interface DevRekorderZustand {
  phase: RekorderPhase;
  sitzungId: string | null;
  seitMs: number | null;
  gesendet: number;
  snapshots: DevSnapshot[];
  kommentare: DevKommentar[];
  ereignisse: DevEreignis[];
  logs: string[];
  letztesPaket: DevRekorderPaket | null;
  rueckkanal: DevRueckkanal;
  meldung: string | null;
}

export interface DevRekorderBeobachter {
  onEreignis: (art: "klick" | "zoom" | "ort", text: string) => Promise<void> | void;
  onTutorSchritt: (beschreibung: string) => Promise<void> | void;
  onFehler: (zeile: string) => void;
}

export interface DevRekorderTeile {
  jetzt: () => number;
  kontext: () => FeedbackKontext;
  chatStand: () => { verlauf: { frage: string; antwort: string }[]; frage: string | null; live: string | null };
  fehler: () => string[];
  mikroLage: () => MikrofonLage;
  nimmSnapshot: () => Promise<{ dataUrl: string | null; hinweis: string | null }>;
  beobachte: (cb: DevRekorderBeobachter) => () => void;
  speicher: { lies(k: string): string | null; schreib(k: string, v: string): void; loesche(k: string): void };
  /**
   * When false (default in the live app), clicks/zooms/navigation log fast JSON events only
   * instead of cloning the full DOM with `html-to-image` on every interaction.
   */
  autoScreenshots?: boolean;
}

/** True whenever the tutor or another dictation button currently owns the microphone. */
export function istTutorMikroAktiv(lage: MikrofonLage): boolean {
  if (lage.tutorLiveAn) return true;
  if (lage.tutorStimme === "hoert" || lage.tutorStimme === "nimmt_auf") return true;
  return lage.aufnahmePhase !== "ruhe" && lage.aufnahmeBesitzer !== null && lage.aufnahmeBesitzer !== DEV_META_BESITZER;
}

/**
 * Splits speech cleanly without interfering with the tutor: while the tutor microphone is active,
 * speech belongs to "tutor"; otherwise it is routed as "meta" feedback for the dev agent.
 */
export function bestimmeSprachZiel(lage: MikrofonLage): "tutor" | "meta" {
  return istTutorMikroAktiv(lage) ? "tutor" : "meta";
}

/** Guards starting the meta dictation button so it never steals or blocks the tutor microphone. */
export function darfMetaMikroStarten(lage: MikrofonLage): { erlaubt: boolean; grund: string | null } {
  if (istTutorMikroAktiv(lage)) {
    return {
      erlaubt: false,
      grund: "Tutor-Mikro aktiv – Text-Kommentar nutzen oder Tutor-Mikro pausieren.",
    };
  }
  if (lage.aufnahmePhase === "schreibt" && lage.aufnahmeBesitzer === DEV_META_BESITZER) {
    return { erlaubt: false, grund: "Meta-Kommentar wird gerade verschriftlicht." };
  }
  return { erlaubt: true, grund: null };
}

/** Extracts tutor conversation turns plus tool-call names via the existing `trenneWerkzeuge` parser. */
export function sammleTutorChat(
  verlauf: readonly { frage: string; antwort: string }[],
  laufendeFrage: string | null,
  laufendeAntwort: string | null,
): DevChatEintrag[] {
  const liste: DevChatEintrag[] = verlauf.map((e, i) => {
    const t = trenneWerkzeuge(e.antwort);
    return { nr: i + 1, frage: e.frage, antwort: t.text, werkzeuge: t.werkzeuge };
  });
  if (laufendeFrage) {
    const t = trenneWerkzeuge(laufendeAntwort ?? "");
    liste.push({ nr: liste.length + 1, frage: laufendeFrage, antwort: t.text, werkzeuge: t.werkzeuge });
  }
  return liste;
}

export function parseRueckkanal(roh: string | null): DevRueckkanal {
  if (!roh) return { fixes: [], fragen: [] };
  try {
    const wert: unknown = JSON.parse(roh);
    if (!wert || typeof wert !== "object" || Array.isArray(wert)) return { fixes: [], fragen: [] };
    const obj = wert as Record<string, unknown>;
    const fixes: DevFix[] = Array.isArray(obj.fixes)
      ? obj.fixes.filter(
          (f): f is DevFix =>
            !!f && typeof f === "object" && typeof (f as DevFix).id === "string" && typeof (f as DevFix).titel === "string",
        )
      : [];
    const fragen: DevFrage[] = Array.isArray(obj.fragen)
      ? obj.fragen.filter(
          (q): q is DevFrage =>
            !!q && typeof q === "object" && typeof (q as DevFrage).id === "string" && typeof (q as DevFrage).text === "string",
        )
      : [];
    const aktualisiertAm = typeof obj.aktualisiertAm === "string" ? obj.aktualisiertAm : undefined;
    return { aktualisiertAm, fixes, fragen };
  } catch {
    return { fixes: [], fragen: [] };
  }
}

export function parsePaket(roh: string | null): DevRekorderPaket | null {
  if (!roh) return null;
  try {
    const wert = JSON.parse(roh) as Partial<DevRekorderPaket>;
    if (!wert || wert.version !== 1 || typeof wert.sitzungId !== "string" || !Array.isArray(wert.snapshots)) return null;
    return wert as DevRekorderPaket;
  } catch {
    return null;
  }
}

/** Resolves the screenshot image and metadata referenced by a Rückkanal question. */
export function findeSnapshotFuerFrage(
  frage: DevFrage,
  snapshots: readonly DevSnapshot[],
  paket: DevRekorderPaket | null,
): { bildUrl: string | null; snapshot: DevSnapshot | null } {
  const quelle = frage.snapshotId
    ? snapshots.find((s) => s.id === frage.snapshotId) ?? paket?.snapshots.find((s) => s.id === frage.snapshotId) ?? null
    : null;
  return {
    bildUrl: quelle?.dataUrl ?? frage.bildUrl ?? null,
    snapshot: quelle,
  };
}

export function neuerDevRekorder(teile: DevRekorderTeile) {
  const { jetzt, kontext, chatStand, fehler, mikroLage, nimmSnapshot, beobachte, speicher } = teile;
  const hoerer = new Set<() => void>();
  let abmelden: (() => void) | null = null;
  let snapZaehler = 0;
  let kommentarZaehler = 0;
  let letzterEventSnapMs = -Infinity;
  let laufZaehler = 0;
  let stoppt = false;

  let z: DevRekorderZustand = {
    phase: "ruhe",
    sitzungId: null,
    seitMs: null,
    gesendet: 0,
    snapshots: [],
    kommentare: [],
    ereignisse: [],
    logs: [],
    letztesPaket: parsePaket(speicher.lies(REKORDER_PAKET_KEY)),
    rueckkanal: parseRueckkanal(speicher.lies(REKORDER_RUECKKANAL_KEY)),
    meldung: null,
  };

  function setze(neu: Partial<DevRekorderZustand>) {
    z = { ...z, ...neu };
    hoerer.forEach((h) => h());
  }

  const sekunde = () => (z.seitMs === null ? 0 : Math.max(0, Math.floor((jetzt() - z.seitMs) / 1000)));

  async function erfasseSnapshot(ausloeser: SnapshotAusloeser, beschreibung: string): Promise<DevSnapshot | null> {
    const lauf = laufZaehler;
    const k = kontext();
    const sek = sekunde();
    let dataUrl: string | null = null;
    let hinweis: string | null = null;
    try {
      const bild = await nimmSnapshot();
      dataUrl = bild.dataUrl;
      hinweis = bild.hinweis;
    } catch (e) {
      hinweis = e instanceof Error ? e.message : String(e);
    }
    if (lauf !== laufZaehler) return null;
    const snap: DevSnapshot = {
      id: `snap-${++snapZaehler}`,
      sek,
      zeit: mmss(sek),
      ausloeser,
      beschreibung,
      ansicht: k.ansicht || "unbekannt",
      lektion: k.lektion,
      schritt: k.schritt,
      dataUrl,
      hinweis,
    };
    const snapshots = [...z.snapshots, snap].slice(-MAX_SNAPSHOTS);
    const ereignisse = [...z.ereignisse, { sek, art: ausloeser, text: beschreibung, snapshotId: snap.id }];
    setze({ snapshots, ereignisse });
    return snap;
  }

  function bauePaket(paketNr: number): DevRekorderPaket {
    const cs = chatStand();
    const alleLogs = Array.from(new Set([...fehler(), ...z.logs]));
    return {
      version: 1,
      sitzungId: z.sitzungId ?? `dev-${jetzt()}`,
      paketNr,
      erstelltAm: new Date(jetzt()).toISOString(),
      dauerSek: sekunde(),
      kontext: kontext(),
      snapshots: [...z.snapshots],
      chat: sammleTutorChat(cs.verlauf, cs.frage, cs.live),
      kommentare: [...z.kommentare],
      ereignisse: [...z.ereignisse],
      logs: alleLogs,
    };
  }

  function kuerzeBilder(paket: DevRekorderPaket, behalten: number): DevRekorderPaket {
    const ab = Math.max(0, paket.snapshots.length - behalten);
    return {
      ...paket,
      snapshots: paket.snapshots.map((s, idx) =>
        idx < ab ? { ...s, dataUrl: null, hinweis: s.hinweis ?? "Bild wegen Speicherlimit gekürzt" } : s,
      ),
    };
  }

  function speicherePaket(paket: DevRekorderPaket): boolean {
    for (const variante of [paket, kuerzeBilder(paket, 6), kuerzeBilder(paket, 0)]) {
      try {
        speicher.schreib(REKORDER_PAKET_KEY, JSON.stringify(variante));
        return true;
      } catch {
        // Retry with fewer or no images when localStorage hits QuotaExceededError.
      }
    }
    return false;
  }

  async function starte(): Promise<void> {
    if (z.phase === "laeuft") return;
    laufZaehler++;
    snapZaehler = 0;
    kommentarZaehler = 0;
    letzterEventSnapMs = -Infinity;
    const sitzungId = `dev-${jetzt()}`;
    setze({
      phase: "laeuft",
      sitzungId,
      seitMs: jetzt(),
      gesendet: 0,
      snapshots: [],
      kommentare: [],
      ereignisse: [],
      logs: [...fehler()],
      meldung: "Aufnahme läuft.",
    });
    const autoSnaps = teile.autoScreenshots !== false;
    abmelden = beobachte({
      onEreignis: async (art, text) => {
        if (z.phase !== "laeuft") return;
        const t = jetzt();
        if (autoSnaps && (art === "ort" || t - letzterEventSnapMs >= SNAPSHOT_PAUSE_MS)) {
          letzterEventSnapMs = t;
          const ausloeser: SnapshotAusloeser = art === "zoom" ? "zoom" : "klick";
          await erfasseSnapshot(ausloeser, text);
        } else {
          setze({ ereignisse: [...z.ereignisse, { sek: sekunde(), art, text }] });
        }
      },
      onTutorSchritt: async (beschreibung) => {
        if (z.phase !== "laeuft") return;
        if (autoSnaps) {
          letzterEventSnapMs = jetzt();
          await erfasseSnapshot("tutor_schritt", beschreibung);
        } else {
          setze({ ereignisse: [...z.ereignisse, { sek: sekunde(), art: "tutor_schritt", text: beschreibung }] });
        }
      },
      onFehler: (zeile) => {
        if (z.phase !== "laeuft") return;
        setze({
          logs: [...z.logs, `${mmss(sekunde())} ${zeile}`],
          ereignisse: [...z.ereignisse, { sek: sekunde(), art: "fehler", text: zeile }],
        });
      },
    });
    if (autoSnaps) {
      await erfasseSnapshot("start", `Start, ${ortZeile(kontext())}`);
    } else {
      setze({ ereignisse: [...z.ereignisse, { sek: 0, art: "start", text: `Start, ${ortZeile(kontext())}` }] });
    }
  }

  async function sende(): Promise<DevRekorderPaket | null> {
    if (z.phase !== "laeuft" || stoppt) return null;
    const lauf = laufZaehler;
    await erfasseSnapshot("senden", `Senden #${z.gesendet + 1}`);
    if (lauf !== laufZaehler) return null;
    const paketNr = z.gesendet + 1;
    const paket = bauePaket(paketNr);
    const ok = speicherePaket(paket);
    setze({
      gesendet: paketNr,
      letztesPaket: paket,
      meldung: ok ? `Paket #${paketNr} lokal gespeichert.` : "Paket erstellt, aber Speicherlimit erreicht.",
    });
    return paket;
  }

  async function stoppe(): Promise<DevRekorderPaket | null> {
    if (z.phase !== "laeuft" || stoppt) return null;
    stoppt = true;
    const lauf = laufZaehler;
    abmelden?.();
    abmelden = null;
    try {
      await erfasseSnapshot("stopp", "Stopp");
      if (lauf !== laufZaehler) return null;
      laufZaehler++;
      const paketNr = z.gesendet + 1;
      const paket = bauePaket(paketNr);
      const ok = speicherePaket(paket);
      setze({
        phase: "ruhe",
        gesendet: paketNr,
        letztesPaket: paket,
        meldung: ok
          ? `Aufnahme gestoppt (Paket #${paketNr} lokal gespeichert).`
          : `Aufnahme gestoppt, aber Speicherlimit erreicht (Paket #${paketNr} nicht lokal gespeichert).`,
      });
      return paket;
    } finally {
      stoppt = false;
    }
  }

  async function kommentarHinzufuegen(
    rohText: string,
    art: "text" | "sprache",
    erzwungeneQuelle?: "meta" | "tutor",
  ): Promise<DevKommentar | null> {
    const text = rohText.trim();
    if (!text) return null;
    const lauf = laufZaehler;
    const quelle = erzwungeneQuelle ?? bestimmeSprachZiel(mikroLage());
    const snap =
      z.phase === "laeuft" && !stoppt
        ? await erfasseSnapshot("kommentar", `${quelle === "meta" ? "Meta" : "Tutor"}: ${text.slice(0, 60)}`)
        : null;
    if (snap === null && lauf !== laufZaehler) return null;
    const sek = sekunde();
    const eintrag: DevKommentar = {
      id: `kom-${++kommentarZaehler}`,
      sek,
      zeit: mmss(sek),
      quelle,
      art,
      text,
      snapshotId: snap?.id ?? z.snapshots[z.snapshots.length - 1]?.id ?? null,
    };
    setze({ kommentare: [...z.kommentare, eintrag] });
    return eintrag;
  }

  function setzeRueckkanal(kanal: DevRueckkanal): void {
    const sauber: DevRueckkanal = {
      aktualisiertAm: kanal.aktualisiertAm ?? new Date(jetzt()).toISOString(),
      fixes: [...kanal.fixes],
      fragen: [...kanal.fragen],
    };
    try {
      speicher.schreib(REKORDER_RUECKKANAL_KEY, JSON.stringify(sauber));
    } catch {
      // Ignore storage quota errors for dev feedback channel.
    }
    setze({ rueckkanal: sauber });
  }

  function ladeRueckkanal(): void {
    setze({ rueckkanal: parseRueckkanal(speicher.lies(REKORDER_RUECKKANAL_KEY)) });
  }

  function erledigeUndLoesche(): void {
    laufZaehler++;
    abmelden?.();
    abmelden = null;
    speicher.loesche(REKORDER_PAKET_KEY);
    speicher.loesche(REKORDER_RUECKKANAL_KEY);
    snapZaehler = 0;
    kommentarZaehler = 0;
    setze({
      phase: "ruhe",
      sitzungId: null,
      seitMs: null,
      gesendet: 0,
      snapshots: [],
      kommentare: [],
      ereignisse: [],
      logs: [],
      letztesPaket: null,
      rueckkanal: { fixes: [], fragen: [] },
      meldung: "Lokales Paket und Rückkanal gelöscht.",
    });
  }

  return {
    zustand: () => z,
    abonniere(h: () => void) {
      hoerer.add(h);
      return () => {
        hoerer.delete(h);
      };
    },
    starte,
    sende,
    stoppe,
    kommentarHinzufuegen,
    setzeRueckkanal,
    ladeRueckkanal,
    erledigeUndLoesche,
  };
}

export type DevRekorder = ReturnType<typeof neuerDevRekorder>;

/** Live app observers: clicks, ctrl/wheel zoom, tutor step/sentence changes, view changes, console errors. */
export function beobachteDevApp(cb: DevRekorderBeobachter): () => void {
  const onKlick = (e: MouseEvent) => {
    if (!(e.target instanceof Element)) return;
    const zeile = klickZeile(e.target);
    if (zeile) void cb.onEreignis("klick", zeile);
  };
  const onWheel = (e: WheelEvent) => {
    if (!e.ctrlKey && !e.metaKey) return;
    const richtung = e.deltaY < 0 ? "hinein" : "heraus";
    void cb.onEreignis("zoom", `Zoom ${richtung}`);
  };
  document.addEventListener("click", onKlick, true);
  document.addEventListener("wheel", onWheel, { capture: true, passive: true });

  let letzterSchritt = chat.zustand().spielt?.kachel ?? null;
  let letzterSatz = chat.zustand().satz;
  const ohneChat = chat.abonniere(() => {
    const s = chat.zustand();
    const kachel = s.spielt?.kachel ?? null;
    if (kachel && kachel !== letzterSchritt) {
      letzterSchritt = kachel;
      void cb.onTutorSchritt(`Tutor-Kachel: ${kachel}`);
    } else if (s.satz && s.satz !== letzterSatz) {
      letzterSatz = s.satz;
      void cb.onTutorSchritt(`Tutor: ${s.satz.slice(0, 60)}`);
    }
  });
  const ohneOrt = beobachteOrt((k) => void cb.onEreignis("ort", ortZeile(k)));
  const ohneFehler = beobachteFehler((zeile) => cb.onFehler(zeile));

  return () => {
    document.removeEventListener("click", onKlick, true);
    document.removeEventListener("wheel", onWheel, true);
    ohneChat();
    ohneOrt();
    ohneFehler();
  };
}

export function leseMikrofonLage(): MikrofonLage {
  const a = sprachAufnahme.zustand();
  return {
    tutorLiveAn: liveModus.zustand().an,
    tutorStimme: chat.zustand().stimme,
    aufnahmePhase: a.phase,
    aufnahmeBesitzer: a.besitzer,
  };
}

let captureLaeuft = false;

export const devRekorder = neuerDevRekorder({
  jetzt: () => Date.now(),
  kontext: leseKontext,
  chatStand: () => {
    const z = freiSteuerung.zustand();
    return { verlauf: z.stand?.verlauf ?? [], frage: z.frage, live: z.live };
  },
  fehler: leseFehler,
  mikroLage: leseMikrofonLage,
  autoScreenshots: false,
  nimmSnapshot: async () => {
    if (captureLaeuft) return { dataUrl: null, hinweis: "Vorherige Aufnahme läuft noch." };
    captureLaeuft = true;
    try {
      const b = await nimmBildschirm();
      return { dataUrl: b.dataUrl, hinweis: b.hinweis };
    } finally {
      captureLaeuft = false;
    }
  },
  beobachte: beobachteDevApp,
  speicher: {
    lies,
    // Write directly to localStorage so QuotaExceededError is not swallowed by speicher.schreib.
    schreib: (k, v) => localStorage.setItem(k, v),
    loesche,
  },
});

/** DEV-only bridge on `window` so a local dev-agent can inspect the package or push fixes/questions. */
export interface DevRekorderBruecke {
  paket: () => DevRekorderPaket | null;
  setzeRueckkanal: (kanal: DevRueckkanal) => void;
  loesche: () => void;
}

declare global {
  interface Window {
    __devRekorder?: DevRekorderBruecke;
  }
}

if (import.meta.env.DEV && import.meta.env.MODE !== "test" && typeof window !== "undefined") {
  window.__devRekorder = {
    paket: () => devRekorder.zustand().letztesPaket ?? parsePaket(lies(REKORDER_PAKET_KEY)),
    setzeRueckkanal: (kanal) => devRekorder.setzeRueckkanal(kanal),
    loesche: () => devRekorder.erledigeUndLoesche(),
  };
}

import { lazy, Suspense, useContext, useDeferredValue, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import type { Extension } from "@codemirror/state";
import {
  notizLoeschen,
  notizSeiteAnlegen,
  notizSeiteLesen,
  notizSeiteSpeichern,
  notizTitelSetzen,
  notizVerschieben,
  notizVerschiebenZurueck,
  notizZuordnen,
  verweisZiele,
  type FachZeile,
  type NotizSeite,
  type NotizVerschoben,
  type VerweisZiel,
} from "../api";
import { alleOffenen, fensterSchliesst, notizOeffnen } from "../ansichten/notiz-offen";
import {
  notizSpeicher,
  zustandText,
  type NotizSpeicher,
  type SpeicherZustand,
} from "../ansichten/notiz-speicher";
import { BildKontext } from "../bild/BildDialog";
import { appLocale, leseAppSprache, uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { lies, schreib } from "../einstellungen/speicher";
import { useNavigation } from "../layout/navigation";
import { Markdown } from "../markdown/Markdown";
import { DiktatKnopf } from "../sprache/DiktatKnopf";
import { notizBestand } from "./bestand";
import type { EditorGriff } from "./SeitenEditor";
import { NotizInfo } from "./NotizInfo";
import { echteAblage } from "./NotizLeiste";
import { NotizMenue, NotizVerschieben } from "./NotizMenue";
import { a4StandardLesen, a4StandardSetzen } from "./seitenLayout";
import { Zeichen } from "./Zeichen";
import { artWort, zielVon } from "./verweise";
import { Zuordnung, type Bezuege } from "./Zuordnung";
// Suggestions over the bridge (notiz-vorschlaege): marks in the editor, counter and list beside it.
import { vorschlagSteuerung } from "./editor/vorschlaege";
import { useRandkommentare } from "./Randkommentare";
import { Vorschlaege } from "./Vorschlaege";
import { CoachZeile } from "../schreiben/CoachZeile";
import { useSchreibRand } from "../schreiben/useSchreibRand";
import { LiveSyncBanner } from "./LiveSyncBanner";
import { fuehreTextDreiWegeZusammen, verbindeBeideFassungen } from "./liveSync";
import "../schreiben/schreiben.css";

// CodeMirror is large and only needed once a page opens: it must not slow the start of the app.
const SeitenEditor = lazy(() => import("./SeitenEditor"));

/** How the shell says that a note does not exist (`fehler` in src-tauri/src/notizen.rs). */
export const NOTIZ_FEHLT = "Diese Notiz gibt es nicht mehr.";

/**
 * One field: the page reads as finished, only the cursor's line shows its source. "quelltext"
 * (three dots) shows the plain Markdown, if the live preview is ever in the way. "Lesen" (three
 * dots, Esc back) shows the reading view of a lesson: images and tables, which the field cannot draw.
 */
const ANSICHT_KEY = "lern.notizen.ansicht";

/** Below this width the folders and the outline take the place of the sheet instead of standing beside it. */
export const SCHMAL = "(max-width: 860px)";

/** How often an open note looks whether its file changed outside the app (Obsidian, Git, MCP). */
export const AUSSEN_MS = 2000;

const ZUSTAND_EN: Record<SpeicherZustand, string> = {
  ruhe: "Saved",
  gespeichert: "Saved",
  ungespeichert: "Unsaved changes",
  speichert: "Saving …",
  fehler: "Save failed",
};

/** The word in the tab row: always there, with the time of the last write once there was one. */
export function standWort(
  zustand: SpeicherZustand,
  um: Date | null,
  fehler: string | null,
  neuGeladen: boolean,
  sprache: AppSprache = leseAppSprache(),
): string {
  if (neuGeladen && zustand === "ruhe") {
    return uebersetze(sprache, "Von außen neu geladen", "Reloaded from outside");
  }
  if (zustand === "gespeichert" || zustand === "ruhe") {
    const zeit = um ? um.toLocaleTimeString(appLocale(sprache), { hour: "2-digit", minute: "2-digit" }) : null;
    const basis = uebersetze(sprache, "Gespeichert", "Saved");
    return zeit ? `${basis} ${zeit}` : basis;
  }
  const wort = sprache === "en" ? ZUSTAND_EN[zustand] : zustandText(zustand);
  return `${wort}${fehler ? `: ${fehler}` : ""}`;
}

/** A move from the three dots that can still be taken back. */
interface Gezogen extends NotizVerschoben {
  wohin: string;
}

interface Props {
  id: string;
  faecher: readonly FachZeile[];
  /** A note that does not exist any more goes back without a word. */
  stillBeiFehlen?: boolean;
  onZurueck: () => void;
  /** Opens another note in this view. */
  onOeffne: (id: string) => void;
  /** The note went to the bin. */
  onGeloescht: (titel: string) => void;
  /** The tree beside the page shows the title too. */
  onTitelGeaendert?: () => void;
  /** More editor extensions (suggestions and comments by Claude); keep the array stable. */
  erweiterungen?: readonly Extension[];
  /** Puts the actions of the page into the tab row; without it they stand above the page. */
  kopf?: (rechts: ReactNode) => ReactNode;
  /** The outline beside the page is open (L). */
  gliederung?: boolean;
  onGliederung?: () => void;
  /** Opens the quick switcher (Ctrl+O). */
  onSuche?: () => void;
  /** The handle of the editor, when the parent places the microphone itself (Schreiben, DK1). */
  griff?: RefObject<EditorGriff | null>;
  /** No microphone in the tab row: the parent shows one. */
  ohneDiktat?: boolean;
  /** The page switched to or from reading: a microphone outside must not dictate into a hidden editor. */
  onLesen?: (lesen: boolean) => void;
}

/** One note as a whole page: title, properties, and the text in one sheet, saved while writing. */
export function Seite({
  id,
  faecher,
  stillBeiFehlen = false,
  onZurueck,
  onOeffne,
  onGeloescht,
  onTitelGeaendert,
  erweiterungen,
  kopf,
  gliederung = false,
  onGliederung,
  onSuche,
  griff: fremderGriff,
  ohneDiktat = false,
  onLesen,
}: Props) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const { lernpfad, oeffneFach, oeffneKnoten } = useNavigation();
  const [seite, setSeite] = useState<NotizSeite | null>(null);
  const [ladeFehler, setLadeFehler] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [zustand, setZustand] = useState<SpeicherZustand>("ruhe");
  const [fehler, setFehler] = useState<string | null>(null);
  // Another text stands in the file: the writer decides, nothing is overwritten by itself.
  const [konflikt, setKonflikt] = useState<{ basis: string; lokal: string; remote: string; stand: string } | null>(null);
  const [autoMergeHinweis, setAutoMergeHinweis] = useState(false);
  const [neuGeladen, setNeuGeladen] = useState(false);
  const [ziele, setZiele] = useState<VerweisZiel[]>([]);
  const [quelltext, setQuelltext] = useState(() => lies(ANSICHT_KEY) === "quelltext");
  const [meldung, setMeldung] = useState<string | null>(null);
  const [gespeichertUm, setGespeichertUm] = useState<Date | null>(null);
  const [gezogen, setGezogen] = useState<Gezogen | null>(null);
  const [wohin, setWohin] = useState(false);
  // Renaming by hand (ST2): no field over the text, but the menu still has „Umbenennen …“.
  const [neuerTitel, setNeuerTitel] = useState<string | null>(null);
  const [lesen, setLesen] = useState(false);
  const [a4Standard, setA4Standard] = useState(a4StandardLesen);
  const [a4, setA4] = useState(a4Standard);
  useEffect(() => {
    const std = a4StandardLesen();
    setA4Standard(std);
    setA4(std);
  }, [id]);
  useEffect(() => onLesen?.(lesen), [lesen, onLesen]);
  const bildLader = useContext(BildKontext);
  const verzText = useDeferredValue(text);
  // Suggestions: one link between editor and list per note, its extension before the given ones.
  const vorschlaege = useMemo(() => vorschlagSteuerung(), [id]);
  const kommentare = useRandkommentare({ notiz: id, steuerung: vorschlaege, steuertMarken: false });
  const { coach, randTeil, zeile: randZeile } = useSchreibRand({ id, titel: seite?.titel ?? "" });
  const alleErweiterungen = useMemo(
    () => [vorschlaege.erweiterung, ...coach.erweiterungen, ...(erweiterungen ?? [])],
    [vorschlaege, coach.erweiterungen, erweiterungen],
  );

  const stand = useRef("");
  const basisText = useRef("");
  const aktuellerText = useRef("");
  const ladeNr = useRef(0);
  const aktivId = useRef<string | null>(id);
  aktivId.current = id;
  const textSpeicher = useRef<NotizSpeicher | null>(null);
  const eigenerGriff = useRef<EditorGriff | null>(null);
  const griff = fremderGriff ?? eigenerGriff;
  const zieleRef = useRef(ziele);
  zieleRef.current = ziele;
  // The title is the first heading of the text itself (ST2): the core sets it when the text is saved.
  const titel = seite?.titel ?? "";
  const titelRef = useRef(titel);
  titelRef.current = titel;
  const konfliktRef = useRef(konflikt);
  konfliktRef.current = konflikt;

  useEffect(() => {
    const lauf = ++ladeNr.current;
    aktivId.current = id;
    let lebt = true;
    const gilt = () => lebt && ladeNr.current === lauf;
    const schliessen: (() => void)[] = [];
    let schaut = false;
    let eigenerTitel = "";
    // Per-note stand and baseline so an autosave flush after switching notes cannot touch the next note.
    let eigenerStand = "";
    let eigeneBasis = "";

    // Reset page state immediately on id change so an old draft never lingers into the next note.
    stand.current = "";
    basisText.current = "";
    aktuellerText.current = "";
    setSeite(null);
    setLadeFehler(null);
    setText("");
    setZustand("ruhe");
    setFehler(null);
    setKonflikt(null);
    setAutoMergeHinweis(false);
    setNeuGeladen(false);
    setGespeichertUm(null);
    setMeldung(null);
    setGezogen(null);
    setWohin(false);
    setNeuerTitel(null);

    let letzteTitelQuelle: string | null = null;
    // Mirrors `lern_core::notizen::titel_aus_text`: first heading of any level (#..######) outside
    // fenced code blocks, else the first non-empty line without list/quote markers.
    const titelQuelle = (s: string): string => {
      let imCode = false;
      let ersteZeile = "";
      for (const roh of s.split(/\r?\n/)) {
        const zeile = roh.trim();
        if (zeile.startsWith("```") || zeile.startsWith("~~~")) {
          imCode = !imCode;
          continue;
        }
        if (imCode || !zeile) continue;
        const m = /^#{1,6}\s+(.+)$/.exec(zeile);
        if (m) {
          const t = m[1].replace(/#+$/, "").trim();
          if (t) return t;
          continue;
        }
        if (!ersteZeile) {
          const wort = zeile.replace(/^[>\-*+\s]+/, "").trim();
          if (wort) ersteZeile = wort;
        }
      }
      return ersteZeile;
    };

    // Syncs notizSpeicher on the next macrotask after `await schreibe(text)` finishes `gespeichert = text`.
    function uebernehmeNachLauf(ziel: string) {
      const timer = setTimeout(() => {
        if (gilt() && aktuellerText.current === ziel && !textSpeicher.current?.offen()) {
          textSpeicher.current?.uebernehmen(ziel, true);
        }
      }, 0);
      schliessen.push(() => clearTimeout(timer));
    }

    function werfeKonflikt(basis: string, lokal: string, remote: string, neuerStand: string): never {
      setKonflikt({ basis, lokal, remote, stand: neuerStand });
      setAutoMergeHinweis(false);
      throw uebersetze(
        leseAppSprache(),
        "Die Datei wurde außerhalb der App geändert.",
        "The file was modified outside the app.",
      );
    }

    async function schreibeText(t: string) {
      if (gilt()) {
        eigenerStand = stand.current;
        eigeneBasis = basisText.current;
      }
      const r = await notizSeiteSpeichern(id, t, eigenerStand);
      if (r.art === "ok") {
        eigenerStand = r.stand;
        eigeneBasis = t;
        if (gilt()) {
          stand.current = r.stand;
          basisText.current = t;
          setSeite((s) => s && { ...s, knoten: r.knoten });
          setKonflikt(null);
          const ueb = titelQuelle(t);
          if (ueb !== letzteTitelQuelle) {
            letzteTitelQuelle = ueb;
            // The core may have named the page by its heading or first line just now.
            void notizSeiteLesen(id).then(
              (n) => {
                if (!gilt()) return;
                eigenerTitel = n.titel;
                setSeite((s) => (s && s.titel !== n.titel ? { ...s, titel: n.titel } : s));
                onTitelGeaendert?.();
              },
              () => {},
            );
          }
        }
        return;
      }

      // External update arrived while editing: merge disjoint paragraphs before asking the user.
      const erg = fuehreTextDreiWegeZusammen(eigeneBasis, t, r.text);
      if (erg.art === "unveraendert") {
        if (t.replace(/\r\n/g, "\n") === r.text.replace(/\r\n/g, "\n")) {
          eigenerStand = r.stand;
          eigeneBasis = r.text;
          if (gilt()) {
            stand.current = r.stand;
            basisText.current = r.text;
            setKonflikt(null);
          }
          return;
        }
        // Remote text matches our baseline (only stand changed): retry saving local text with r.stand.
        const r2 = await notizSeiteSpeichern(id, t, r.stand);
        if (r2.art === "ok") {
          eigenerStand = r2.stand;
          eigeneBasis = t;
          if (gilt()) {
            stand.current = r2.stand;
            basisText.current = t;
            setSeite((s) => s && { ...s, knoten: r2.knoten });
            setKonflikt(null);
          }
          return;
        }
        if (gilt() && !fensterSchliesst()) werfeKonflikt(eigeneBasis, t, r2.text, r2.stand);
      } else if (erg.art === "remote-uebernommen") {
        // User typed while the save was in flight: keep old stand/basis so the next autosave merges against r.text.
        if (gilt() && aktuellerText.current !== t) return;
        eigenerStand = r.stand;
        eigeneBasis = erg.text;
        if (gilt()) {
          stand.current = r.stand;
          basisText.current = erg.text;
          aktuellerText.current = erg.text;
          griff.current?.neuLaden(erg.text);
          setSeite((s) => s && { ...s, text: erg.text });
          setText(erg.text);
          letzteTitelQuelle = titelQuelle(erg.text);
          setNeuGeladen(true);
          setKonflikt(null);
          uebernehmeNachLauf(erg.text);
        }
        return;
      } else if (erg.art === "zusammengefuehrt") {
        // User typed while the first save was in flight: let the next autosave merge the newer text against r.text.
        if (gilt() && aktuellerText.current !== t) return;
        const r2 = await notizSeiteSpeichern(id, erg.text, r.stand);
        if (r2.art === "ok") {
          eigenerStand = r2.stand;
          eigeneBasis = erg.text;
          if (!gilt()) return;
          if (aktuellerText.current === t) {
            stand.current = r2.stand;
            basisText.current = erg.text;
            aktuellerText.current = erg.text;
            griff.current?.neuLaden(erg.text);
            setSeite((s) => s && { ...s, text: erg.text, knoten: r2.knoten });
            setText(erg.text);
            uebernehmeNachLauf(erg.text);
            letzteTitelQuelle = titelQuelle(erg.text);
            setKonflikt(null);
            setAutoMergeHinweis(true);
            return;
          }
          // User kept typing during r2: merge their newer edits against what was just written (`erg.text`).
          const nachMerge = fuehreTextDreiWegeZusammen(t, aktuellerText.current, erg.text);
          if (nachMerge.art === "zusammengefuehrt") {
            stand.current = r2.stand;
            basisText.current = erg.text;
            aktuellerText.current = nachMerge.text;
            griff.current?.neuLaden(nachMerge.text);
            setSeite((s) => s && { ...s, text: nachMerge.text, knoten: r2.knoten });
            setText(nachMerge.text);
            textSpeicher.current?.aendern(nachMerge.text);
            letzteTitelQuelle = titelQuelle(nachMerge.text);
            setKonflikt(null);
            setAutoMergeHinweis(true);
            return;
          }
          if (nachMerge.art === "unveraendert" || nachMerge.art === "remote-uebernommen") {
            stand.current = r2.stand;
            basisText.current = erg.text;
            setSeite((s) => s && { ...s, knoten: r2.knoten });
            if (nachMerge.art === "remote-uebernommen") {
              aktuellerText.current = erg.text;
              griff.current?.neuLaden(erg.text);
              setSeite((s) => s && { ...s, text: erg.text });
              setText(erg.text);
              uebernehmeNachLauf(erg.text);
            }
            setKonflikt(null);
            setAutoMergeHinweis(true);
            return;
          }
          if (!fensterSchliesst()) werfeKonflikt(t, aktuellerText.current, erg.text, r2.stand);
        } else if (gilt() && !fensterSchliesst()) {
          werfeKonflikt(eigeneBasis, t, r2.text, r2.stand);
        }
      }
      if (gilt() && !fensterSchliesst()) {
        werfeKonflikt(eigeneBasis, t, r.text, r.stand);
      }
      // Nobody is left to decide: the text goes into a note of its own instead of getting lost.
      const kopieTitel = (eigenerTitel || titelRef.current || "Ohne Titel").trim();
      const kopie = await notizSeiteAnlegen(`${kopieTitel} (Konfliktkopie)`, null, [], []);
      const gespeichert = await notizSeiteSpeichern(kopie.id, t, kopie.stand);
      if (gespeichert && gespeichert.art !== "ok") {
        throw uebersetze(
          leseAppSprache(),
          "Konfliktkopie konnte nicht gespeichert werden.",
          "Could not save conflict copy.",
        );
      }
    }

    /**
     * The file changed outside the app (Obsidian, a sync, the bridge): without own unsaved
     * changes the page simply shows the new text. With them, saving runs the three-way merge
     * and asks only on a true paragraph conflict.
     */
    async function schaueNachAussen() {
      const speicher = textSpeicher.current;
      if (!gilt() || schaut || !speicher || speicher.offen() || konfliktRef.current) return;
      schaut = true;
      const vorher = stand.current;
      try {
        const n = await notizSeiteLesen(id);
        // Typed, saved or asked in the meantime: what was read may be old already.
        if (!gilt() || stand.current !== vorher || speicher.offen() || konfliktRef.current) return;
        if (n.stand !== vorher) {
          const erg = fuehreTextDreiWegeZusammen(basisText.current, aktuellerText.current, n.text);
          if (erg.art === "remote-uebernommen" && speicher.uebernehmen(erg.text)) {
            eigenerStand = n.stand;
            eigeneBasis = erg.text;
            stand.current = n.stand;
            basisText.current = erg.text;
            aktuellerText.current = erg.text;
            griff.current?.neuLaden(erg.text);
            // The lazy editor may not stand yet (no `griff`): it starts from `seite.text`, so that
            // must be the new text too, or the next keystroke would write the old one back.
            setSeite((s) => s && { ...s, text: erg.text });
            setText(erg.text);
            letzteTitelQuelle = titelQuelle(erg.text);
            setNeuGeladen(true);
          } else if (erg.art === "unveraendert" && speicher.uebernehmen(n.text)) {
            eigenerStand = n.stand;
            eigeneBasis = n.text;
            stand.current = n.stand;
            basisText.current = n.text;
          }
        }
        eigenerTitel = n.titel;
        setSeite((s) =>
          s &&
          (s.fach !== n.fach || s.themen.join() !== n.themen.join() || s.knoten.join() !== n.knoten.join() || s.titel !== n.titel)
            ? { ...s, fach: n.fach, themen: n.themen, knoten: n.knoten, titel: n.titel }
            : s,
        );
      } catch {
        // Gone or unreadable for a moment (a sync writes it): the next look or saving tells.
      } finally {
        schaut = false;
      }
    }

    alleOffenen()
      .then(() => notizSeiteLesen(id))
      .then(
        (n) => {
          if (!gilt()) return;
          eigenerTitel = n.titel;
          eigenerStand = n.stand;
          eigeneBasis = n.text;
          letzteTitelQuelle = titelQuelle(n.text);
          stand.current = n.stand;
          basisText.current = n.text;
          aktuellerText.current = n.text;
          setSeite(n);
          setText(n.text);
          const melde = (z: SpeicherZustand, f?: string) => {
            if (!gilt()) return;
            setZustand(z);
            setFehler(f ?? null);
            setNeuGeladen(false);
            if (z === "gespeichert") setGespeichertUm(new Date());
          };
          textSpeicher.current = notizSpeicher(schreibeText, { anfang: n.text, onZustand: melde });
          // Under its topic if it has one: the note at the topic waits for this file then.
          schliessen.push(notizOeffnen(n.themen[0] ?? `notiz:${id}`, textSpeicher.current));
          // Coming back from Obsidian is the usual moment; the clock catches Git and the bridge.
          const uhr = setInterval(() => {
            if (document.visibilityState === "visible") void schaueNachAussen();
          }, AUSSEN_MS);
          const zurueck = () => void schaueNachAussen();
          window.addEventListener("focus", zurueck);
          schliessen.push(() => {
            clearInterval(uhr);
            window.removeEventListener("focus", zurueck);
          });
        },
        (e) => {
          if (!gilt()) return;
          if (stillBeiFehlen && String(e) === NOTIZ_FEHLT) onZurueck();
          else setLadeFehler(String(e));
        },
      );
    // Links work without suggestions too, so a failure here costs nothing but the list.
    verweisZiele().then(
      (z) => gilt() && setZiele(z),
      () => {},
    );
    return () => {
      if (gilt()) {
        eigenerStand = stand.current;
        eigeneBasis = basisText.current;
      }
      lebt = false;
      if (aktivId.current === id) aktivId.current = null;
      // Leaving the note or the view: write what is still open.
      for (const s of schliessen) s();
      textSpeicher.current = null;
    };
  }, [id]);

  // A page just made (no title, no text) starts at the text: its first line names it (ST2).
  const frisch = seite !== null && seite.titel === "Ohne Titel" && !seite.text.trim();
  useEffect(() => {
    if (!frisch) return;
    const t = setTimeout(() => griff.current?.fokus(), 50);
    return () => clearTimeout(t);
  }, [frisch]);

  const titelVon = useMemo(() => {
    const m = new Map(ziele.map((z) => [z.id.toUpperCase(), z.titel]));
    return (ziel: string) => m.get(ziel.toUpperCase());
  }, [ziele]);

  // Esc leaves reading, unless something else (a menu, a field) took the key first.
  useEffect(() => {
    if (!lesen) return;
    function onTaste(e: globalThis.KeyboardEvent) {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      setLesen(false);
    }
    window.addEventListener("keydown", onTaste);
    return () => window.removeEventListener("keydown", onTaste);
  }, [lesen]);

  function zeigeQuelltext(an: boolean) {
    setQuelltext(an);
    schreib(ANSICHT_KEY, an ? "quelltext" : "schreiben");
  }

  function schalteA4Standard() {
    const neu = !a4Standard;
    a4StandardSetzen(neu);
    setA4Standard(neu);
    if (neu) setA4(true);
  }


  async function verschieben(ablage: string, wohin: string) {
    const zielId = id;
    setWohin(false);
    setMeldung(null);
    setGezogen(null);
    try {
      const erg = await notizVerschieben(zielId, await echteAblage(ablage));
      if (aktivId.current !== zielId) return;
      setGezogen({ ...erg, wohin });
    } catch (e) {
      if (aktivId.current === zielId) setMeldung(String(e));
    }
    void notizBestand.laden();
  }

  async function verschiebenZurueck(g: Gezogen) {
    const zielId = id;
    setGezogen(null);
    try {
      await notizVerschiebenZurueck(g.id, g.von, g.fach);
    } catch (e) {
      if (aktivId.current === zielId) setMeldung(String(e));
    }
    void notizBestand.laden();
  }

  /** Narrow, the outline stands in place of the page: it gives the place back for the jump. */
  function springeZu(zeile: number, _titel: string, index: number) {
    if (window.matchMedia?.(SCHMAL).matches) onGliederung?.();
    if (lesen) {
      // The reading view has its own headings; the index counts them in the same order.
      requestAnimationFrame(() =>
        document.querySelectorAll(".notiz-lesen :is(h1, h2, h3, h4, h5, h6)")[index]?.scrollIntoView({ block: "start" }),
      );
      return;
    }
    // After the page is back on screen, or CodeMirror measures a hidden editor.
    requestAnimationFrame(() => griff.current?.zuZeile(zeile));
  }

  /** Esc ends writing: the cursor's line shows as finished text again, as in the design. */
  function onTextTaste(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "Escape" || e.defaultPrevented) return;
    const feld = griff.current?.ansicht()?.contentDOM;
    if (!feld || !feld.contains(e.target as Node)) return;
    // Esc only concerns the text; during IME composition it belongs to the IME (some webviews only report keyCode 229).
    e.stopPropagation();
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
    e.preventDefault();
    feld.blur();
  }

  function aendern(neu: string) {
    aktuellerText.current = neu;
    setText(neu);
    textSpeicher.current?.aendern(neu);
  }

  /** Follows a link of the text. A dead link says so, it must not look like a broken click. */
  function folge(ziel: string) {
    setMeldung(null);
    const z = zielVon(ziele, ziel);
    if (!z) {
      setMeldung(
        tr(
          "Dieser Link führt ins Leere: Das Ziel gibt es nicht mehr.",
          "This link leads nowhere: the target no longer exists.",
        ),
      );
    } else if (z.art === "notiz") onOeffne(z.id);
    else if (z.art === "lektion") lernpfad({ thema: z.thema ?? "", titel: z.titel, lektion: z.id });
    else if (z.art === "thema" && z.fach) oeffneFach({ fach: z.fach, thema: z.id });
    else if (z.art === "knoten") oeffneKnoten(z.id);
    else {
      setMeldung(
        tr(
          `${artWort(z.art, sprache)} „${z.titel}“ lässt sich von hier nicht öffnen.`,
          `${artWort(z.art, sprache)} "${z.titel}" cannot be opened from here.`,
        ),
      );
    }
  }

  const zuordnenKette = useRef<Promise<void>>(Promise.resolve());

  function zuordnen(aendere: (b: Bezuege) => Bezuege): Promise<void> {
    const zielId = id;
    const schritt = zuordnenKette.current.catch(() => {}).then(async () => {
      if (aktivId.current !== zielId) return;
      setMeldung(null);
      try {
        // From the file, not from this page: saving may have added nodes in the meantime.
        await textSpeicher.current?.sofort();
        const a = await notizSeiteLesen(zielId);
        const b = aendere({ fach: a.fach, themen: a.themen, knoten: a.knoten });
        const neu = await notizZuordnen(zielId, b.fach, b.themen, b.knoten);
        if (aktivId.current !== zielId) return;
        stand.current = neu.stand;
        setSeite(neu);
      } catch (e) {
        if (aktivId.current === zielId) setMeldung(String(e));
      }
    });
    zuordnenKette.current = schritt;
    return schritt;
  }

  async function umbenennen(t: string) {
    if (!t || t === titel) return;
    const zielId = id;
    try {
      await textSpeicher.current?.sofort();
      await notizTitelSetzen(zielId, t);
      const aktuell = await notizSeiteLesen(zielId);
      if (aktivId.current !== zielId) return;
      stand.current = aktuell.stand;
      setSeite((s) => (s ? { ...s, titel: aktuell.titel } : aktuell));
      onTitelGeaendert?.();
    } catch (f) {
      if (aktivId.current === zielId) setFehler(String(f));
    }
  }

  function eigeneFassung() {
    if (!konflikt) return;
    stand.current = konflikt.stand;
    basisText.current = konflikt.remote;
    setKonflikt(null);
    void textSpeicher.current?.sofort();
  }

  /** Through the editor, so that Ctrl+Z brings the own text back. */
  function andereFassung() {
    if (!konflikt) return;
    const zielText = konflikt.remote;
    stand.current = konflikt.stand;
    basisText.current = zielText;
    aktuellerText.current = zielText;
    setKonflikt(null);
    setSeite((s) => (s ? { ...s, text: zielText } : s));
    setText(zielText);
    griff.current?.setzeText(zielText);
    textSpeicher.current?.uebernehmen(zielText, true);
  }

  /** Keeps both versions stacked in the editor (with Ctrl+Z) and saves immediately. */
  function beideFassungen() {
    if (!konflikt) return;
    const kombiniert = verbindeBeideFassungen(aktuellerText.current, konflikt.remote);
    stand.current = konflikt.stand;
    basisText.current = konflikt.remote;
    aktuellerText.current = kombiniert;
    setKonflikt(null);
    setSeite((s) => (s ? { ...s, text: kombiniert } : s));
    setText(kombiniert);
    griff.current?.setzeText(kombiniert);
    textSpeicher.current?.aendern(kombiniert);
    void textSpeicher.current?.sofort();
  }

  async function loeschen() {
    const zielId = id;
    const loeschTitel = titel.trim() || tr("Ohne Titel", "Untitled");
    setMeldung(null);
    try {
      await textSpeicher.current?.sofort();
      await notizLoeschen(zielId);
      if (aktivId.current !== zielId) return;
      onGeloescht(loeschTitel);
    } catch (e) {
      if (aktivId.current === zielId) setMeldung(String(e));
    }
  }

  // The tabs stay while a note is read or cannot be shown: its tab is the way to another one.
  if (ladeFehler || !seite) {
    return (
      <section className="ansicht notiz-seite">
        <div className="notiz-bogen">
          {kopf?.(null)}
          <div className="notiz-blatt">
            {ladeFehler ? (
              <>
                <p className="fehler">{ladeFehler}</p>
                <button onClick={onZurueck}>{tr("Zur Liste", "Back to list")}</button>
              </>
            ) : (
              <p className="gedaempft">{tr("Notiz wird gelesen …", "Loading note …")}</p>
            )}
          </div>
        </div>
      </section>
    );
  }

  const status = standWort(zustand, gespeichertUm, fehler, neuGeladen, sprache);
  const rechts = (
    <>
      <span
        className={zustand === "fehler" ? "tab-status fehler" : zustand === "ruhe" || zustand === "gespeichert" ? "tab-status" : "tab-status gedaempft"}
        role="status"
        data-testid="notiz-status"
      >
        {(zustand === "ruhe" || zustand === "gespeichert") && <Zeichen name="haken" groesse={16} />}
        <span>{status}</span>
      </span>
      {!ohneDiktat && (
        <DiktatKnopf
          ziel={() => griff.current?.wurzel() ?? null}
          deaktiviert={lesen}
          onText={(t) => griff.current?.einfuegen(t)}
        />
      )}
      <Vorschlaege notiz={id} steuerung={vorschlaege} />
      {kommentare.knoepfe}
      <button
        type="button"
        className="klein"
        aria-pressed={a4}
        data-testid="notiz-a4"
        title={tr("Text auf zentrierte A4-Seitenbreite umschalten", "Toggle centered A4 page width")}
        onClick={() => setA4((v) => !v)}
      >
        {tr("A4-Seite", "A4 page")}
      </button>
      {(a4 || a4Standard) && (
        <button
          type="button"
          className="klein"
          aria-pressed={a4Standard}
          data-testid="notiz-a4-standard"
          title={tr(
            "A4-Seitenlayout dauerhaft als Standard für Markdown-Dateien merken",
            "Remember A4 page layout as default for Markdown files",
          )}
          onClick={schalteA4Standard}
        >
          {tr("Als Standard", "Set default")}
        </button>
      )}
      {onGliederung && (
        <button type="button" className="klein" aria-pressed={gliederung} data-testid="notiz-gliederung" onClick={onGliederung}>
          {tr("Gliederung", "Outline")} <kbd>L</kbd>
        </button>
      )}
      <NotizMenue
        konflikt={konflikt !== null}
        quelltext={quelltext}
        onQuelltext={zeigeQuelltext}
        lesen={lesen}
        onLesen={setLesen}
        onUmbenennen={() => setNeuerTitel(titel)}
        onVerschieben={() => setWohin(true)}
        onSuche={() => onSuche?.()}
        onAlle={onZurueck}
        onLoeschen={() => void loeschen()}
      />
    </>
  );

  return (
    <section className="ansicht notiz-seite" data-testid="notiz-seite" data-gliederung={gliederung ? "" : undefined}>
      <div className="notiz-bogen">
        {kopf ? kopf(rechts) : <div className="notiz-werkzeug">{rechts}</div>}
        <article className="notiz-blatt" data-a4={a4 ? "" : undefined}>
          {neuerTitel !== null && (
            <input
              className="notiz-umbenennen"
              data-testid="notiz-umbenennen"
              aria-label={tr("Neuer Titel der Notiz", "New note title")}
              autoFocus
              value={neuerTitel}
              onChange={(e) => setNeuerTitel(e.target.value)}
              onKeyDown={(e) => {
                // Esc only concerns this field: listeners further up must not also close their view.
                if (e.key === "Escape") e.stopPropagation();
                // During IME composition Enter and Esc belong to the IME; some webviews only report keyCode 229.
                if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
                if (e.key === "Escape") {
                  e.preventDefault();
                  setNeuerTitel(null);
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  const t = neuerTitel.trim();
                  setNeuerTitel(null);
                  void umbenennen(t);
                }
              }}
              onBlur={() => setNeuerTitel(null)}
            />
          )}
          <Zuordnung seite={seite} faecher={faecher} ziele={ziele} text={verzText} onAendern={(f) => void zuordnen(f)} />
          {konflikt ? (
            <LiveSyncBanner
              art="konflikt"
              onEigene={eigeneFassung}
              onAndere={andereFassung}
              onBeide={beideFassungen}
            />
          ) : autoMergeHinweis ? (
            <LiveSyncBanner art="hinweis" onSchliessen={() => setAutoMergeHinweis(false)} />
          ) : null}
          {wohin && (
            <NotizVerschieben id={id} onVerschieben={(a, w) => void verschieben(a, w)} onAbbrechen={() => setWohin(false)} />
          )}
          {meldung && (
            <p className="klein gedaempft" role="status">
              {meldung}
            </p>
          )}
          {gezogen && (
            <p className="notiz-rueckgaengig klein" role="status" data-testid="notiz-gezogen">
              <span>
                {tr(
                  `„${titel.trim()}“ liegt jetzt in ${gezogen.wohin}.`,
                  `"${titel.trim()}" is now in ${gezogen.wohin}.`,
                )}
              </span>
              <button className="verweis" onClick={() => void verschiebenZurueck(gezogen)}>
                {tr("Rückgängig", "Undo")}
              </button>
            </p>
          )}
          <div className="kommentar-layout">
            <div className="kommentar-haupt">
              <div className="notiz-text" onKeyDown={onTextTaste} hidden={lesen}>
                <Suspense fallback={<p className="klein gedaempft notiz-laedt">{tr("Editor wird geladen …", "Loading editor …")}</p>}>
                  <SeitenEditor
                    key={id}
                    anfang={seite.text}
                    eigeneId={id}
                    bereich={tr(`Text von ${seite.titel}`, `Text of ${seite.titel}`)}
                    ziele={() => zieleRef.current}
                    zieleStand={ziele}
                    onAendern={aendern}
                    onSpeichern={() => void textSpeicher.current?.sofort()}
                    onLink={folge}
                    quelltext={quelltext}
                    erweiterungen={alleErweiterungen}
                    onKommentieren={kommentare.starteKommentar}
                    griff={griff}
                    bildLader={bildLader}
                  />
                </Suspense>
              </div>
              {lesen && (
                <div className="notiz-lesen" data-testid="notiz-vorschau" role="region" aria-label={tr("Lesen", "Read")}>
                  {text.trim() === "" ? (
                    <p className="klein gedaempft">{tr("Diese Seite ist noch leer.", "This page is still empty.")}</p>
                  ) : (
                    <Markdown text={text} onLink={folge} titelVon={titelVon} titelStand={ziele} />
                  )}
                </div>
              )}
            </div>
            {kommentare.spalte}
          </div>
        </article>
        {seite && (
          <div className="explorer-md-coach">
            {randTeil}
            <CoachZeile
              {...coach.zeile}
              {...randZeile}
              onUeberdenken={() =>
                void (textSpeicher.current?.sofort() ?? Promise.resolve()).then(() => coach.steuerung.ueberdenke(id))
              }
            />
          </div>
        )}
      </div>
      {gliederung && (
        <NotizInfo text={verzText} notizId={id} onOeffne={onOeffne} onSpringeZu={springeZu} onSchliessen={onGliederung}>
          <h2>{tr("Schreiben", "Writing")}</h2>
          <p className="klein gedaempft">
            {sprache === "en" ? (
              <>
                The cursor line shows the source, everything else renders as finished; Esc exits editing. Formulas with{" "}
                <span className="mono">$…$</span> or <span className="mono">mk</span> and Tab, block formulas with{" "}
                <span className="mono">dm</span> and Tab. Inside formulas <span className="mono">@a</span> becomes α and{" "}
                <span className="mono">x/</span> becomes a fraction; <span className="mono">dv</span>,{" "}
                <span className="mono">vb</span>, <span className="mono">ket</span>, or{" "}
                <span className="mono">pmat</span> with Tab insert macros. Tab jumps ahead, Ctrl+Z undoes a replacement,
                Ctrl+Enter follows a link. <kbd>U</kbd> toggles folders, <kbd>L</kbd> toggles this pane.
              </>
            ) : (
              <>
                Die Zeile mit dem Cursor zeigt den Quelltext, alles andere steht da wie fertig; Esc beendet das Schreiben.
                Formeln mit <span className="mono">$…$</span> oder <span className="mono">mk</span> und Tab, auf eigenen
                Zeilen mit <span className="mono">dm</span> und Tab. In Formeln wird <span className="mono">@a</span> zu α
                und <span className="mono">x/</span> zum Bruch; <span className="mono">dv</span>,{" "}
                <span className="mono">vb</span>, <span className="mono">ket</span> oder <span className="mono">pmat</span>{" "}
                mit Tab setzen die Makros. Tab springt weiter, Strg+Z nimmt eine Ersetzung zurück, Strg+Enter folgt einem
                Link. <kbd>U</kbd> zeigt die Ordner, <kbd>L</kbd> diese Spalte.
              </>
            )}
          </p>
        </NotizInfo>
      )}
    </section>
  );
}

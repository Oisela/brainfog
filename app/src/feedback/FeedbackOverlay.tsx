import { useEffect, useRef, useState } from "react";
import { Dialog } from "../design/Dialog";
import { Schalter } from "../design/Schalter";
import type { FeedbackArt } from "../../../typen/FeedbackArt";
import { feedbackSenden, hoereBildAbwurf, type FeedbackAnhang } from "../api";
import { hoereFeedbackAnfragen, setzeFeedbackOffen, type FeedbackAnfrage } from "./anfrage";
import { ANHAENGE_MAX, bildAusZwischenablage, bilderAusAblage, holeAnhaenge, tauriBildLesen, type Anhang, type Quelle } from "./bilder";
import { mitDebug, sammleDebug, type DebugInfo } from "./debug";
import { feedbackTaste, kannSenden } from "./eingabe";
import { leseFehler, mitKonsolenfehlern, vergissFehler } from "./konsole";
import { sprachFeedback } from "./sprachFeedback";
import { entwurfKontext, leseKontext, type FeedbackKontext } from "./kontext";
import { MarkierEbene } from "./MarkierEbene";
import { FEEDBACK_UI, entferne, fuegeHinzu, setzeText, type Markierung } from "./markierung";
import { lageSchluessel, markiertesBild, nimmBildschirm, ohnePrefix, type Bildschirm } from "./screenshot";
import { FeldDiktat } from "../sprache/DiktatKnopf";

/** How long "Danke, gespeichert." stays before the overlay closes by itself. */
const DANKE_MS = 650;

export const ARTEN: { wert: FeedbackArt; name: string }[] = [
  { wert: "fehler", name: "Fehler" },
  { wert: "wunsch", name: "Wunsch" },
  { wert: "aussehen", name: "Aussehen" },
  { wert: "inhalt", name: "Inhalt" },
];

interface Props {
  offen: boolean;
  onSchliesse: () => void;
  /** Opens the dialog (the round button and text selections ask for it). */
  onOeffne?: () => void;
  /** Where focus goes on close if the element that had it is gone (e.g. a removed button). */
  fallbackFokus?: () => HTMLElement | null;
  /** For tests: replaces the real capture. */
  aufnahme?: () => Promise<Bildschirm>;
}

/**
 * Result of the capture: the picture or why there is none, and the scene it shows (`lage`,
 * see `lageSchluessel`). Only marks made in the same scene are drawn into it.
 */
export type Aufnahme = ({ bild: Bildschirm; fehler: null } | { bild: null; fehler: string }) & { lage?: string };

/** The label says what the picture is, and that the marked places are drawn into it. */
export function bildText(mitStellen: boolean): string {
  return mitStellen ? "Screenshot mit den Stellen mitschicken" : "Screenshot dieser Ansicht mitschicken";
}

/** The text as stored: sentence (or the mark comments), console errors, then debug details. */
export function feedbackText(
  text: string,
  markierungen: readonly Markierung[],
  fehler: readonly string[],
  debug: Pick<DebugInfo, "zeilen"> | null,
): string {
  const kopf =
    text.trim() ||
    markierungen
      .filter((m) => m.text.trim())
      .map((m) => `${m.nr}. ${m.text.trim()}`)
      .join("\n");
  const mitFehlern = mitKonsolenfehlern(kopf, fehler);
  return debug ? mitDebug(mitFehlern, debug) : mitFehlern;
}

/** A sentence, or at least one mark with a comment. */
export function kannFeedbackSenden(text: string, markierungen: readonly Markierung[], sendet: boolean): boolean {
  return kannSenden(text, sendet) || (!sendet && markierungen.some((m) => m.text.trim() !== ""));
}

/** Kind, screenshot and marks for the Tauri command (field names as in `FeedbackAnhang`). */
export async function baueAnhang(
  art: FeedbackArt | null,
  mitBild: boolean,
  aufnahme: Aufnahme | null,
  markierungen: readonly Markierung[],
  markiere: typeof markiertesBild = markiertesBild,
): Promise<FeedbackAnhang> {
  // `lage` is the app's own bookkeeping, not part of the file format.
  const anhang: FeedbackAnhang = { markierungen: markierungen.map(({ lage: _lage, ...m }) => m) };
  if (art) anhang.art = art;
  if (!mitBild) return anhang;
  if (!aufnahme?.bild) {
    anhang.screenshot_hinweis = `Kein Screenshot: ${aufnahme?.fehler ?? "nicht aufgenommen"}.`;
    return anhang;
  }
  const { bild } = aufnahme;
  const hinweise = bild.hinweis ? [bild.hinweis] : [];
  // A mark from another view or scroll position would land on the wrong spot of this picture.
  const passend = markierungen.filter((m) => !m.lage || !aufnahme.lage || m.lage === aufnahme.lage);
  const fremd = markierungen.filter((m) => !passend.includes(m)).map((m) => m.nr);
  if (fremd.length > 0) {
    hinweise.push(
      `${fremd.length === 1 ? "Markierung" : "Markierungen"} ${fremd.join(", ")} ${fremd.length === 1 ? "stammt" : "stammen"} aus einer anderen Ansicht und ${fremd.length === 1 ? "ist" : "sind"} nicht eingezeichnet.`,
    );
  }
  if (hinweise.length > 0) anhang.screenshot_hinweis = hinweise.join(" ");
  if (passend.length > 0) {
    const markiert = await markiere(bild, passend).catch(() => null);
    if (markiert) {
      anhang.screenshot = ohnePrefix(markiert);
      anhang.screenshot_roh = ohnePrefix(bild.dataUrl);
      return anhang;
    }
  }
  anhang.screenshot = ohnePrefix(bild.dataUrl);
  return anhang;
}

/**
 * The feedback dialog: kind, one text field, marks, screenshot, own pictures. The component stays
 * mounted while closed so a draft survives an accidental Esc; it is only emptied after a
 * successful send. The screenshot is taken on sending: the capture blocks the page for a while
 * (html-to-image clones the whole DOM), so at opening it made typing wait, and a kept picture went
 * out with a draft sent later.
 */
export function FeedbackOverlay({ offen, onSchliesse, onOeffne, fallbackFokus, aufnahme }: Props) {
  const [text, setText] = useState("");
  const [art, setArt] = useState<FeedbackArt | null>(null);
  const [sperrt, setSperrt] = useState(false);
  const [mitBild, setMitBild] = useState(true);
  const [markierungen, setMarkierungen] = useState<Markierung[]>([]);
  const [markieren, setMarkieren] = useState(false);
  const [sendet, setSendet] = useState(false);
  const [danke, setDanke] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [anhaenge, setAnhaenge] = useState<Anhang[]>([]);
  const [bildFehler, setBildFehler] = useState<string | null>(null);
  const [zieht, setZieht] = useState(false);
  const feld = useRef<HTMLTextAreaElement>(null);
  const dateiwahl = useRef<HTMLInputElement>(null);
  // Pictures are prepared one batch after the other, so the free places are always counted right.
  const bildKette = useRef<Promise<void>>(Promise.resolve());
  const timer = useRef<number | undefined>(undefined);
  // Context of the place where the draft was started, not where it is sent.
  const kontext = useRef<FeedbackKontext | null>(null);
  // The novelty the draft is about, if it was opened from "Feedback dazu".
  const neuerung = useRef<string | null>(null);
  const debug = useRef<DebugInfo | null>(null);
  const zustand = useRef({ text, markierungen, offen, anhaenge, nimmtBilder: true });
  zustand.current = { text, markierungen, offen, anhaenge, nimmtBilder: !markieren && !sendet && !danke };
  const oeffne = useRef(onOeffne);
  oeffne.current = onOeffne;
  const nimm = useRef(aufnahme ?? nimmBildschirm);
  nimm.current = aufnahme ?? nimmBildschirm;

  /** Which scene is on screen now (view, lesson step, window size, scroll positions). */
  const lage = () => lageSchluessel(leseKontext());

  function nimmAuf(): Promise<Aufnahme> {
    const l = lage();
    return nimm.current().then(
      (b): Aufnahme => ({ bild: b, fehler: null, lage: l }),
      (e: unknown): Aufnahme => ({ bild: null, fehler: e instanceof Error ? e.message : "Bild ließ sich nicht aufnehmen", lage: l }),
    );
  }

  /** A new draft: context and debug details of this moment. */
  function neuerEntwurf() {
    kontext.current = leseKontext();
    debug.current = sammleDebug();
  }

  const leer = () =>
    zustand.current.text.trim() === "" && zustand.current.markierungen.length === 0 && zustand.current.anhaenge.length === 0;

  function setzeAnhaenge(liste: Anhang[]) {
    // At once, not on the next render: the next batch in the chain counts from here.
    zustand.current.anhaenge = liste;
    setAnhaenge(liste);
  }

  function haengeAn(quellen: readonly Quelle[]) {
    if (quellen.length === 0) return;
    setBildFehler(null);
    bildKette.current = bildKette.current.then(async () => {
      const frei = ANHAENGE_MAX - zustand.current.anhaenge.length;
      const { bilder, fehler: grund } = await holeAnhaenge(quellen, frei);
      if (bilder.length > 0) setzeAnhaenge([...zustand.current.anhaenge, ...bilder]);
      setBildFehler(grund);
    });
  }

  useEffect(() => {
    setzeFeedbackOffen(offen);
    if (!offen) return;
    if (leer() || !kontext.current) neuerEntwurf();
    else kontext.current = entwurfKontext(kontext.current, zustand.current.text, leseKontext());
    // Only opening matters; typing must not renew the snapshot.
  }, [offen]);

  useEffect(() => {
    if (!offen) return;
    // On the document: after "Entfernen" or a click on the backdrop the focus may be outside.
    const beimEinfuegen = (e: ClipboardEvent) => {
      if (!zustand.current.nimmtBilder) return;
      const sofort = bilderAusAblage(e.clipboardData);
      if (sofort.length > 0) {
        e.preventDefault();
        haengeAn(sofort);
        return;
      }
      if (e.clipboardData && e.clipboardData.getData("text/plain").trim() !== "") return;
      void bildAusZwischenablage()
        .then((datei) => datei ?? tauriBildLesen())
        .then((datei) => {
          if (datei && zustand.current.nimmtBilder) haengeAn([datei]);
        });
    };
    document.addEventListener("paste", beimEinfuegen);
    const stopp = hoereBildAbwurf((a) => {
      setZieht(a.art === "kommt" && zustand.current.nimmtBilder);
      if (a.art === "da" && zustand.current.nimmtBilder) haengeAn(a.pfade);
    });
    return () => {
      document.removeEventListener("paste", beimEinfuegen);
      stopp();
      setZieht(false);
    };
  }, [offen]);

  useEffect(
    () =>
      hoereFeedbackAnfragen((a: FeedbackAnfrage) => {
        const { markierungen: alt, offen: istOffen } = zustand.current;
        // An empty draft starts over on opening: context of this moment.
        if (!istOffen && leer()) {
          kontext.current = null;
          neuerung.current = null;
        }
        if (a.neuerung) neuerung.current = a.neuerung;
        if (a.markierung) setMarkierungen(fuegeHinzu(alt, { ...a.markierung, lage: lage() }));
        if (a.markieren) setMarkieren(true);
        oeffne.current?.();
      }),
    [],
  );

  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      setzeFeedbackOffen(false);
    },
    [],
  );

  useEffect(() => {
    if (offen && !markieren) feld.current?.focus();
  }, [markieren]);

  if (!offen) return null;

  function starteMarkieren() {
    setMarkieren(true);
  }

  /** Marks get the scene they were made in; the picture is taken again after marking (below). */
  function aendereMarkierungen(neu: Markierung[]) {
    const l = lage();
    setMarkierungen(neu.map((m) => (m.lage ? m : { ...m, lage: l })));
  }

  function beendeMarkieren() {
    if (zustand.current.markierungen.length > 0) debug.current = sammleDebug();
    setMarkieren(false);
  }

  if (markieren) {
    return (
      <MarkierEbene markierungen={markierungen} onAendere={aendereMarkierungen} onFertig={beendeMarkieren} />
    );
  }

  const fehlerZahl = leseFehler().length;
  const senden = !danke && kannFeedbackSenden(text, markierungen, sendet);

  async function sende() {
    if (danke || !kannFeedbackSenden(text, markierungen, sendet)) return;
    setSendet(true);
    setFehler(null);
    try {
      const fehlerListe = leseFehler();
      // The dialog carries FEEDBACK_UI and is left out of the picture.
      const jetzt = mitBild ? await nimmAuf() : null;
      const info = debug.current ?? sammleDebug();
      const anhang = await baueAnhang(art, mitBild, jetzt, markierungen);
      // Likewise a picture pasted a moment ago.
      await bildKette.current;
      const eigene = zustand.current.anhaenge;
      if (eigene.length > 0) anhang.anhaenge = eigene.map((a) => ohnePrefix(a.dataUrl));
      await feedbackSenden(
        feedbackText(text, markierungen, fehlerListe, info),
        sperrt,
        {
          ...(kontext.current ?? leseKontext()),
          fenster: info.fenster,
          darstellung: info.darstellung || null,
          neuerung: neuerung.current,
        },
        anhang,
      );
      vergissFehler(fehlerListe);
      kontext.current = null;
      neuerung.current = null;
      debug.current = null;
      setDanke(true);
      timer.current = window.setTimeout(() => {
        setText("");
        setArt(null);
        setSperrt(false);
        setMarkierungen([]);
        setzeAnhaenge([]);
        setBildFehler(null);
        setDanke(false);
        onSchliesse();
      }, DANKE_MS);
    } catch (e) {
      // The text stays, nothing is lost: the learner can try again or copy it.
      setFehler(String(e));
    } finally {
      setSendet(false);
    }
  }

  function onKeyDown(e: React.KeyboardEvent) {
    const aktion = feedbackTaste(e);
    if (!aktion || aktion === "schliessen") return;
    e.preventDefault();
    if (aktion === "senden") void sende();
    else if (!danke && aktion === "markieren") starteMarkieren();
  }

  function entferneAnhang(a: Anhang) {
    setzeAnhaenge(zustand.current.anhaenge.filter((x) => x !== a));
    setBildFehler(null);
    // The button is gone with its picture; Esc and Strg+Enter only work from inside the dialog.
    feld.current?.focus();
  }

  const voll = anhaenge.length >= ANHAENGE_MAX;

  return (
    <Dialog
      portal
      schleier={false}
      className="feedback"
      label="Feedback"
      onSchliessen={onSchliesse}
      schliessenBeiEsc={!danke}
      fokusAuf={feld}
      fallbackFokus={fallbackFokus}
      data-zieht={zieht ? "" : undefined}
      onKeyDown={onKeyDown}
      {...{ [FEEDBACK_UI]: "" }}
    >
      <div className="feedback-kopf">
        <span className="feedback-titel">Feedback</span>
        <button
          type="button"
          className="feedback-kopf-zu"
          disabled={danke}
          aria-label="Feedback schließen"
          title="Schließen (Esc)"
          onClick={onSchliesse}
        >
          ×
        </button>
      </div>

      <div className="feedback-art" role="group" aria-label="Art des Feedbacks">
        {ARTEN.map((a) => (
          <button
            key={a.wert}
            type="button"
            aria-pressed={art === a.wert}
            disabled={danke}
            // A second click takes the choice back: no kind is a valid answer too.
            onClick={() => setArt((jetzt) => (jetzt === a.wert ? null : a.wert))}
          >
            {a.name}
          </button>
        ))}
      </div>

      <div className="feedback-feld-box">
        <textarea
          ref={feld}
          value={text}
          rows={4}
          placeholder="Was ist dir aufgefallen? Ein Satz genügt."
          aria-label="Feedback"
          disabled={danke}
          onChange={(e) => setText(e.target.value)}
        />
        <div className="feedback-feld-mikro">
          <FeldDiktat feld={feld} wert={text} onWert={setText} deaktiviert={danke} />
        </div>
      </div>

      {markierungen.length > 0 && (
        <ol className="feedback-markierungen" aria-label="Markierungen">
          {markierungen.map((m) => (
            <li key={m.nr}>
              <span className="feedback-nadel" aria-hidden="true">
                Stelle {m.nr}
              </span>
              <input
                value={m.text}
                disabled={danke}
                placeholder={m.zitat ? `„${m.zitat}“` : (m.beschriftung ?? "Markierter Bereich")}
                aria-label={`Kommentar zu Markierung ${m.nr}`}
                onChange={(e) => setMarkierungen((l) => setzeText(l, m.nr, e.target.value))}
              />
              <button
                type="button"
                className="feedback-weg"
                disabled={danke}
                aria-label={`Markierung ${m.nr} löschen`}
                title="Löschen"
                onClick={() => setMarkierungen((l) => entferne(l, m.nr))}
              >
                ×
              </button>
            </li>
          ))}
        </ol>
      )}

      {anhaenge.length > 0 && (
        <ul className="feedback-anhaenge" aria-label="Eigene Bilder">
          {anhaenge.map((a) => (
            <li key={a.schluessel}>
              <img src={a.dataUrl} alt={`Vorschau von ${a.name}`} title={a.name} />
              <button
                type="button"
                className="feedback-anhang-weg"
                disabled={danke}
                aria-label={`${a.name} entfernen`}
                title="Entfernen"
                onClick={() => entferneAnhang(a)}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}

      <input
        ref={dateiwahl}
        type="file"
        hidden
        multiple
        accept="image/png,image/jpeg,image/webp"
        aria-label="Bilder auswählen"
        data-testid="feedback-dateiwahl"
        onChange={(e) => {
          const dateien = Array.from(e.target.files ?? []);
          // Otherwise picking the same file again after removing it fires no change.
          e.target.value = "";
          haengeAn(dateien);
        }}
      />

      <div className="feedback-werkzeuge">
        <button type="button" disabled={danke} onClick={starteMarkieren}>
          Stelle markieren <kbd>Alt+M</kbd>
        </button>
        <button
          type="button"
          className="feedback-bild-knopf"
          disabled={danke || sendet || voll}
          title={voll ? `Höchstens ${ANHAENGE_MAX} Bilder` : "PNG, JPG oder WebP, auch per Strg+V oder Ziehen ins Fenster"}
          onClick={() => dateiwahl.current?.click()}
        >
          Bild anhängen <kbd>Strg+V</kbd>
        </button>
        <button
          type="button"
          data-testid="sprach-feedback-start"
          disabled={danke || sendet}
          title="Bis zu 30 Minuten frei reden, während du die App benutzt. Nur dein Mikrofon, Klicks und Ansichten werden mit Zeit notiert."
          onClick={() => {
            onSchliesse();
            void sprachFeedback.starte();
          }}
        >
          Sprach-Feedback
        </button>
      </div>

      <div className="feedback-optionen">
        <label className="feedback-bild">
          <input type="checkbox" checked={mitBild} disabled={danke} onChange={(e) => setMitBild(e.target.checked)} />
          <span>{bildText(markierungen.length > 0)}</span>
        </label>
        <div className="feedback-sperrt">
          <Schalter an={sperrt} disabled={danke} onWechsel={setSperrt}>
            Sperrt das Lernen
          </Schalter>
        </div>
      </div>

      <div className="feedback-fuss">
        <p className="feedback-status gedaempft" data-testid="feedback-status" role="status">
          {danke
            ? "Danke, gespeichert."
            : sendet
              ? "Wird gespeichert …"
              : fehler
              ? `Nicht gespeichert: ${fehler}`
              : zieht
                ? "Loslassen hängt das Bild an."
                : bildFehler
                  ? bildFehler
                  : fehlerZahl > 0
                ? `${fehlerZahl === 1 ? "1 Konsolenfehler wird" : `${fehlerZahl} Konsolenfehler werden`} angehängt.`
                : "Esc schließt, Entwurf bleibt."}
        </p>
        <span className="feedback-knoepfe">
          <button type="button" className="feedback-schliessen" disabled={danke} onClick={onSchliesse}>
            Schließen
          </button>
          <button type="button" className="primaer" disabled={!senden} onClick={() => void sende()}>
            Senden <kbd>Strg+↵</kbd>
          </button>
        </span>
      </div>
    </Dialog>
  );
}

import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { chat, type ChatStand } from "../../brett/chat";
import { Text } from "../../brett/karten";
import { planDran } from "../../brett/lektion";
import { tutorBrett } from "../../brett/seite";
import { abonniereStift, hatNeueStriche, merkeStricheGesendet, stiftVorbereiten } from "../../brett/stift-bild";
import { WEITER_BLOCK } from "../../brett/stand";
import { TempoRegler } from "../../brett/TempoRegler";
import { chatFrage, istAnsatzRunde, istVorbereitung, uebungFrage, useAnsatz } from "../../brett/uebung";
import { gezeigtesBrett } from "../../buehne/zustand";
import { obersterDialog } from "../../design/Dialog";
import { gefuellt, Steckplatz } from "../../design/steckplatz";
import { SymbolBild } from "../../design/SymbolBild";
import { ladeDarstellung, speichereDarstellung, wendeDarstellungAn } from "../../einstellungen/darstellung";
import { hashFuer } from "../../einstellungen/seiten";
import { lies, schreib } from "../../einstellungen/speicher";
import { fordereFeedbackAn } from "../../feedback/anfrage";
import type { AnsichtId } from "../../layout/ansichten";
import { useNavigation } from "../../layout/navigation";
import { istTextfeld, istTutorTaste } from "../../layout/tastatur";
import { trenneWerkzeuge, TutorAntwort } from "../TutorAntwort";
import { notizWechsler } from "../../notizen/Schnellwechsler";
import { sprachAufnahme } from "../../sprache/aufnahme";
import { FeldDiktat } from "../../sprache/DiktatKnopf";
import { leiste } from "../../sprache/LeisteKnoepfe";
import { MeldungsPlatz } from "../../sprache/meldung";
import { stundeStart, type Stunde } from "../../steuerung/api";
import { BudgetLink } from "../gefuehrt/BudgetLink";
import { frageAusAuswahl, hoereTutorAnfragen, hoereVorlagen } from "../anfrage";
import { KOMMT_SPAETER, treffer, type Befehl } from "../befehle";
import { sitzungswahl } from "../sitzungswahl";
import { BlattBereich, BlattKnopf, useFreiStand } from "./BlattBereich";
import { ChatFrage } from "./ChatFrage";
import { useTutorBelegt, useTutorFensterOffen, useTutorStartOffen } from "./belegt";
import { Angebote } from "./FreiPanel";
import { Startkarte } from "./Startkarte";
import { offeneDatei, type StiftBild } from "./api";
import { freiSteuerung, type FreiZustand } from "./steuerung";
import "./hans-leiste.css";

/**
 * First sentence, up to `.`, `!` or `?` before whitespace or the end; the whole trimmed text otherwise.
 * A formula `$…$` counts as one word: a point in it ends nothing.
 */
export function ersterSatz(text: string): string {
  return text.trim().match(/^(?:\$[^$]*\$|\$|[.!?]+(?=\S)|[^$.!?])*[.!?]*/)![0];
}

/** The last sentence when it asks something, else null: a question at the end waits for him (N4). */
export function frageAmEnde(text: string): string | null {
  let rest = text.trim(), satz = "";
  while (rest) {
    satz = ersterSatz(rest);
    if (!satz) break;
    rest = rest.slice(satz.length).trim();
  }
  return satz.endsWith("?") ? satz : null;
}

/** A preparation holds its results and its asides (F1, finding 2; R6: „Ich lese noch die letzten Seiten …“ stood as his line after the lesson's): never in the bar. */
const ausVorbereitung = (frage: string) => istVorbereitung(frage) || frage.startsWith("Bereite eine Lektion vor");

/** The one line of what the tutor is doing; calm when nothing happens. */
export function statusZeile(z: FreiZustand, satz: string | null = null): string {
  if (!z.stand) return "Tutor lädt …";
  if (z.blatt?.art === "liest") return z.blatt.name ? `${z.blatt.name} wird gelesen …` : "Blatt wird gelesen …";
  // A failed or refused round must still be seen while a block plays; a mere hint must not hide the sentence.
  if (satz) {
    if (!z.hinweis && z.zeile) return z.zeile;
    // The verdict on his start and the ladder's „Weißt du jetzt …?“ stood only in the folded chat,
    // behind the sentence of the block (F1, finding 7); so did „Wie fängst du an?“ of the round that begins a part.
    const runde = z.frage === null ? z.stand.verlauf.at(-1) : undefined;
    if (!runde || !/`ansatz_bewerten`|wo du anfangen könntest|Wie fängst du an\?/.test(runde.frage)) return satz;
    const text = trenneWerkzeuge(runde.antwort).text;
    const urteil = istAnsatzRunde(runde.frage) ? ersterSatz(text) : "";
    return [urteil, satz, frageAmEnde(text)].filter((t, i, alle) => t && (t === satz || !satz.includes(t)) && alle.indexOf(t) === i).join(" ");
  }
  if (z.frage !== null) return z.live ? "Hans schreibt die Antwort …" : "Hans denkt nach …";
  if (z.zeile) return z.zeile;
  if (!z.stand.bereit) return z.stand.grund ?? "Der Tutor ist gerade nicht bereit.";
  const letzte = trenneWerkzeuge(z.stand.verlauf.filter((e) => !ausVorbereitung(e.frage)).at(-1)?.antwort ?? "").text;
  // The first sentence answers; the last is often a remark on what he did with his tools (finding 6),
  // unless it asks him something ("Soll ich mir das merken?", N4).
  const antwortSatz = ersterSatz(letzte);
  const frage = frageAmEnde(letzte);
  if (antwortSatz) return frage && frage !== antwortSatz ? `${antwortSatz} ${frage}` : antwortSatz;
  return z.stand.verbindung ? `Bereit, über ${z.stand.verbindung}.` : "Bereit.";
}

/** What the sign above the field says (entwuerfe/v0.7, "Tutor-Fenster und Leiste"), by the name of its state. */
export const SCHILD = {
  denkt: "denkt",
  schreibt: "schreibt",
  spricht: "spricht",
  hoert: "hört zu",
  nimmt_auf: "nimmt auf",
  angehalten: "angehalten",
  wartet: "wartet auf dich",
} as const;

/**
 * What the tutor does right now, for the sign (test point 39): he always sees whether the tutor
 * thinks, writes or waits. The voice (`chat.stimme`, 0.6.5) comes first; `null` while no tutor is ready.
 */
export function schildVon(z: FreiZustand, c: ChatStand): keyof typeof SCHILD | null {
  if (!z.stand?.bereit) return null;
  if (c.stimme === "nimmt_auf" || c.stimme === "spricht") return c.stimme;
  // A block that plays writes, also while its round still runs; a question in between holds it and he thinks.
  if (c.spielt && !c.angehalten) return "schreibt";
  if (z.frage !== null) return z.live ? "schreibt" : "denkt";
  if (z.blatt?.art === "liest") return "denkt";
  if (c.angehalten) return "angehalten";
  return c.stimme === "hoert" ? "hoert" : "wartet";
}

/** The line without a raw system text in brackets at its end; the tooltip keeps all of it. */
export function kurzeZeile(t: string): string {
  const i = t.indexOf(" (");
  return i > 0 && /\)\.?$/.test(t) ? t.slice(0, i) + (t.endsWith(".") ? "." : "") : t;
}

/** Marks a line cut off at two lines (test Z1b: it ended mid-sentence without a sign); scrolled to its end, the mark goes. */
export function mehrDa(n: HTMLElement | null): void {
  n?.toggleAttribute("data-mehr", n.scrollTop + n.clientHeight < n.scrollHeight - 1);
}

/** A line of the bar: `**bold**` set bold (N4: the stars stood raw beside a set formula), `$…$` as everywhere. */
export function Zeile({ text }: { text: string }) {
  return (
    <>
      {text.split(/\*\*(.+?)\*\*/).map((t, i) =>
        i % 2 ? (
          <strong key={i}>
            <Text text={t} />
          </strong>
        ) : (
          <Text key={i} text={t} />
        ),
      )}
    </>
  );
}

function platzhalter(ansicht: AnsichtId, bereit: boolean, ansatz: boolean): string {
  if (!bereit) return "/ für Befehle";
  // As in the design, also for his start: Hans' question says what; a longer text was cut at 1000 px (F5, point 5).
  if (ansatz || ansicht === "tutor") return "oder schreib hier …";
  if (ansicht === "notizen") return "Frag etwas zu deinen Notizen, oder / für Befehle";
  return "Frag etwas zu deinen Dateien, oder / für Befehle";
}

const STIFT_FRAGE = "Schau, was ich geschrieben habe.";
/** Persisted folded state of the tutor side column in "Dateien" (0.8.13, FB2). */
export const DATEIEN_TUTOR_ZU_KEY = "lern.dateienTutorZu";

/**
 * Hans' bar (UI-G-2, entwuerfe/gesamt), since 0.7 the tutor window (entwuerfe/v0.7, "Tutor-Fenster
 * und Leiste"): at the bottom of Tutor, Ablage and Notizen, always at the same spot. Above the field
 * a sign says what the tutor does; "Weiter" of the whiteboard stands where "Senden" is until he
 * types. Other pieces come in through its slots (`design/steckplatz.tsx`): `links` and `rechts` of
 * the field, `ueber` it, `inhalt` at the top and `zahnrad` in what the gear opens. It asks the one free tutor (`freiSteuerung`) with what is open, and its answer comes up as a
 * card above it; the whole talk stays on the page "Tutor". In a lesson the lesson's own bar is the
 * tutor and in a mock exam there is none, so the bar steps back for both.
 */
export function HansLeiste({ ansicht, fach, blatt }: { ansicht: AnsichtId; fach: string | null; blatt: string | null }) {
  const z = useSyncExternalStore(freiSteuerung.abonniere, freiSteuerung.zustand, freiSteuerung.zustand);
  const c = useSyncExternalStore(chat.abonniere, chat.zustand, chat.zustand);
  const neueStriche = useSyncExternalStore(abonniereStift, hatNeueStriche, hatNeueStriche);
  useFreiStand(freiSteuerung);
  const belegt = useTutorBelegt();
  const startOffen = useTutorStartOffen() && ansicht === "tutor";
  const fensterOffen = useTutorFensterOffen();
  const [stunde, setStunde] = useState<Stunde | null>(null);
  const { geheZu } = useNavigation();
  const [eingabe, setEingabe] = useState("");
  const [wahl, setWahl] = useState(0);
  const [hinweis, setHinweis] = useState<string | null>(null);
  const [karteAuf, setKarteAuf] = useState(false);
  const [gross, setGross] = useState(false);
  const [zahnradAuf, setZahnradAuf] = useState(false);
  const [spalteZu, setSpalteZu] = useState(() => lies(DATEIEN_TUTOR_ZU_KEY) === "1");
  const klappeSpalte = (zu: boolean) => {
    setSpalteZu(zu);
    schreib(DATEIEN_TUTOR_ZU_KEY, zu ? "1" : "0");
  };
  const dateienSpalteZu = ansicht === "dateien" && spalteZu;
  const [meldungsPlatz, setMeldungsPlatz] = useState<HTMLDivElement | null>(null);
  const zahnradId = useId();
  const feld = useRef<HTMLInputElement>(null);
  const wurzel = useRef<HTMLDivElement>(null);
  const verlaufListe = useRef<HTMLOListElement>(null);
  const antwortTimer = useRef<number | undefined>(undefined);
  const weiterTimer = useRef<number | undefined>(undefined);
  // What "Frage dazu" put into the field, and the ID that goes with it unseen (finding 6).
  const vorlage = useRef<{ text: string; kennung: string } | null>(null);
  const listeId = useId();
  // Read when sent: the step on the board moves without this bar rendering.
  const kontext = (stift: StiftBild | null) => ({ ansicht, fach, blatt, brett: gezeigtesBrett(), datei: offeneDatei(), stift });
  const stand = z.stand;
  const bereit = !!stand?.bereit;
  const laeuft = z.frage !== null;
  const liste = treffer(eingabe);
  const gewaehlt = liste.length ? Math.min(wahl, liste.length - 1) : -1;
  const verlauf = (stand?.verlauf ?? []).filter((e) => !ausVorbereitung(e.frage));
  const letzte = verlauf.at(-1) ?? null;
  // „Wie fängst du an?“ is open on the board in sight: the field takes his start (F1, finding 3).
  const brettDa = useSyncExternalStore(tutorBrett.abonniere, () => tutorBrett.zustand()?.brett ?? null);
  const ansatzBrett = useAnsatz(ansicht === "tutor" ? brettDa : null)?.offen ? brettDa : null;
  const hatKarte = laeuft || !!letzte || z.karten.length + z.vorhaben.length > 0 || !!z.blatt;
  const zeigeKarte = gross || (karteAuf && hatKarte);
  // On the whiteboard, unfolded is one talk (finding F5): the whole history with the sentence now at its end.
  const voll = gross || ansicht === "tutor";
  const imVerlauf = zeigeKarte && ansicht === "tutor";

  // A key or a budget set in another view shows when the bar comes back; a stale dictation error does not follow across views (0.8, F5, point 6).
  useEffect(() => {
    sprachAufnahme.vergissFehler();
    void freiSteuerung.lade();
  }, [ansicht]);

  // Read anew each time the tutor stands at its start, since learning elsewhere moves it on.
  useEffect(() => {
    if (!startOffen) return;
    let aktuell = true;
    // A convenience like "Heute": if it cannot be read, the tutor still works without the card.
    stundeStart(null).then(
      (s) => aktuell && setStunde(s),
      () => {},
    );
    return () => {
      aktuell = false;
    };
  }, [startOffen]);

  // Whatever started a sheet—or a question outside the Tutor page—its answer comes up;
  // on Tutor a running question shows its current sentence in the bar instead.
  useEffect(() => {
    if (z.blatt || (laeuft && ansicht !== "tutor")) setKarteAuf(true);
  }, [laeuft, z.blatt, ansicht]);

  // A check question on the whiteboard asks about the block above: the card folds so the window
  // leaves it in view (test Z1d, E1, E6: card and question reached over the block, at 800 × 600 over the top).
  const fragt = !!c.frage && ansicht === "tutor";
  useEffect(() => {
    if (fragt) setKarteAuf(false);
  }, [fragt]);

  useEffect(
    () => () => {
      window.clearTimeout(antwortTimer.current);
      window.clearTimeout(weiterTimer.current);
    },
    [],
  );

  // New text follows only if the reader stood at the end; reading back during a block must not jump.
  const amEnde = useRef(true);
  useLayoutEffect(() => {
    amEnde.current = true;
  }, [voll, zeigeKarte]);
  useLayoutEffect(() => {
    if (!voll || !verlaufListe.current || !amEnde.current) return;
    verlaufListe.current.scrollTop = verlaufListe.current.scrollHeight;
  }, [voll, zeigeKarte, stand?.verlauf.length, z.live, c.satz]);

  const ref = useRef({ kontext, belegt, bereit, zeigeKarte, dateienSpalteZu });
  ref.current = { kontext, belegt, bereit, zeigeKarte, dateienSpalteZu };
  function sendeFrei(text: string, kennung?: string) {
    if (ref.current.dateienSpalteZu) klappeSpalte(false);
    if (!freiSteuerung.laeuft() && ref.current.bereit) chat.setze({ angehalten: false });
    const stift = stiftVorbereiten();
    const k = ref.current.kontext(stift?.daten ?? null);
    return freiSteuerung.frage(text, kennung ? { ...k, bezug: kennung } : k).then((ok) => {
      if (ok && stift) merkeStricheGesendet(stift.brettId, stift.ids);
      if (ok && kennung) vorlage.current = null;
      if (!ok) setEingabe((jetzt) => jetzt || text);
      return ok;
    });
  }
  useEffect(() => {
    if (belegt) return;
    const ohneAnfragen = hoereTutorAnfragen((a) => {
      void sendeFrei(frageAusAuswahl(a.aktion, a.text));
    });
    const ohneVorlagen = hoereVorlagen((text, kennung) => {
      if (ref.current.dateienSpalteZu) klappeSpalte(false);
      vorlage.current = kennung ? { text, kennung } : null;
      flushSync(() => setEingabe(text));
      feld.current?.focus();
      // The question follows what was put in ("Frage dazu" on the board).
      feld.current?.setSelectionRange(text.length, text.length);
    });
    return () => {
      ohneAnfragen();
      ohneVorlagen();
    };
  }, [belegt]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented || ref.current.belegt) return;
      if (e.key === "Escape" && ref.current.zeigeKarte && !obersterDialog()) {
        e.preventDefault();
        setKarteAuf(false);
        setGross(false);
        feld.current?.focus();
        return;
      }
      if (istTutorTaste(e)) {
        e.preventDefault();
        if (ref.current.dateienSpalteZu) klappeSpalte(false);
        feld.current?.focus();
        return;
      }
      // "/" from anywhere but a text field opens the commands, as in the design.
      if (e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey && !istTextfeld(e.target) && !obersterDialog()) {
        e.preventDefault();
        flushSync(() => {
          setEingabe("/");
          setWahl(0);
        });
        feld.current?.focus();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // What floats in the bottom corner (notices, the feedback dialog) sits above the bar (layout.css).
  useLayoutEffect(() => {
    const el = wurzel.current?.querySelector(".hans-leiste");
    if (!el || dateienSpalteZu) return;
    const ds = document.documentElement;
    const setze = () => {
      const r = el.getBoundingClientRect();
      ds.style.setProperty("--leiste-unten", r.height > 0 ? `${Math.round(window.innerHeight - r.top)}px` : "0px");
    };
    setze();
    const beobachter = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(setze);
    beobachter?.observe(el);
    window.addEventListener("resize", setze);
    return () => {
      beobachter?.disconnect();
      window.removeEventListener("resize", setze);
      ds.style.removeProperty("--leiste-unten");
    };
  }, [belegt, dateienSpalteZu]);

  if (belegt) return null;

  function fuehreAus(b: Befehl) {
    setEingabe("");
    setWahl(0);
    const h = b.handlung;
    if (!h) {
      setHinweis(`${b.name} ${KOMMT_SPAETER}.`);
      return;
    }
    setHinweis(null);
    switch (h.art) {
      case "frage":
        setEingabe(h.text);
        return;
      case "ort":
        feld.current?.blur();
        geheZu(h.ansicht);
        return;
      case "feedback":
        fordereFeedbackAn(h.markieren ? { markieren: true } : {});
        return;
      case "einstellung":
        location.hash = hashFuer(h.seite);
        return;
      case "thema": {
        const d = { ...ladeDarstellung(), thema: h.thema };
        speichereDarstellung(d);
        wendeDarstellungAn(d);
        return;
      }
      case "notiz":
        notizWechsler.oeffne();
        return;
      case "blatt":
        wurzel.current?.querySelector<HTMLInputElement>('[data-testid="blatt-datei"]')?.click();
        return;
      case "neu":
        void freiSteuerung.leeren();
        return;
      case "sitzung":
        sitzungswahl.setze(h.modus ?? "alle");
        feld.current?.blur();
        geheZu("tutor");
        return;
    }
  }

  async function schicke() {
    if (gewaehlt >= 0) return fuehreAus(liste[gewaehlt]);
    const t = eingabe;
    // Nothing to send: Enter and the button are the whiteboard's "Weiter" (0.7, G3).
    if (!t.trim() && !neueStriche) return chat.zustand().weiter?.los();
    setEingabe("");
    window.clearTimeout(antwortTimer.current);
    setHinweis(null);
    // shortcut: a line ending in "?" is a question to the tutor, anything else his start; upgrade if he needs both at once.
    if (ansatzBrett && t.trim() && !t.trim().endsWith("?") && !freiSteuerung.laeuft()) {
      if (!(await uebungFrage(ansatzBrett, { satz: t.trim() }))) setEingabe((jetzt) => jetzt || t);
      return;
    }
    // Only while his question still begins with what was put in.
    const v = vorlage.current;
    await sendeFrei(t.trim() ? t : STIFT_FRAGE, v && t.startsWith(v.text.trimEnd()) ? v.kennung : undefined);
  }

  const zeile = hinweis ?? statusZeile(z, c.satz);
  const weiter = startOffen ? stunde?.weiter : null;
  const schild = schildVon(z, c);
  const weiterDran = gewaehlt < 0 && !eingabe.trim() && !neueStriche ? c.weiter : null;
  // A plain answer read aloud has no sentence of a board (Dateien, 0.8.13, L11): the voice counts too.
  const kannAnhalten = (laeuft && !!stand?.abbrechbar) || !!c.satz || c.angehalten || c.stimme === "spricht";
  // The tempo belongs to the whiteboard; elsewhere the gear shows only once a piece fills it.
  const hatZahnrad = ansicht === "tutor" || gefuellt("zahnrad");

  return (
    <div className={dateienSpalteZu ? "hans-unten hans-spalte-zu" : "hans-unten"} ref={wurzel}>
      {ansicht === "dateien" && (
        <button
          type="button"
          className="hans-spalte-knopf"
          data-testid="dateien-tutor-klappen"
          aria-label={spalteZu ? "Tutor ausklappen" : "Tutor einklappen"}
          title={spalteZu ? "Tutor ausklappen" : "Tutor einklappen"}
          aria-expanded={!spalteZu}
          onClick={() => klappeSpalte(!spalteZu)}
        >
          <SymbolBild name={spalteZu ? "ausklappen" : "einklappen"} />
        </button>
      )}
      {/* An answer that came up (a sheet given at the start) takes the place until it folds away. */}
      {/* An open tutor window needs the height; the card is back when it closes. */}
      {startOffen && stunde && !fensterOffen && !zeigeKarte && (
        <Startkarte
          stunde={stunde}
          onUeben={(t) => void sendeFrei(t)}
        />
      )}
      {zeigeKarte && (
        <section
          className={gross ? "hans-karte gross" : "hans-karte"}
          aria-label="Antwort des Tutors"
          data-testid="hans-karte"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              setKarteAuf(false);
              setGross(false);
              feld.current?.focus();
            }
          }}
        >
          <header className="hans-karte-kopf">
            <h2>Tutor</h2>
            <button
              type="button"
              aria-expanded={true}
              onClick={() => {
                setKarteAuf(false);
                setGross(false);
              }}
            >
              Einklappen
            </button>
          </header>
          <ol
            ref={verlaufListe}
            onScroll={(e) => {
              const l = e.currentTarget;
              amEnde.current = l.scrollHeight - l.scrollTop - l.clientHeight < 40;
            }}
            className="tutor-verlauf hans-karte-inhalt"
            aria-live="polite"
            aria-busy={laeuft}
          >
            {voll ? (
              <>
                {verlauf.map((e, i) => (
                  <li key={i}>
                    {/* "Weiter" sends the app's order; it is no question of his (test Z1b). */}
                    {e.frage !== WEITER_BLOCK && chatFrage(e.frage) && <p className="tutor-frage">{chatFrage(e.frage)}</p>}
                    <TutorAntwort text={e.antwort} />
                  </li>
                ))}
                {laeuft && (
                  <li>
                    {z.frage !== WEITER_BLOCK && z.frage && chatFrage(z.frage) && <p className="tutor-frage">{chatFrage(z.frage)}</p>}
                    {z.live ? <TutorAntwort text={z.live} /> : <p className="gedaempft">…</p>}
                  </li>
                )}
                {imVerlauf && c.satz && (
                  <li className="hans-verlauf-satz">
                    <p>
                      <Zeile text={c.satz} />
                    </p>
                  </li>
                )}
              </>
            ) : laeuft ? (
              <li>
                {z.frage && chatFrage(z.frage) && <p className="tutor-frage">{chatFrage(z.frage)}</p>}
                {z.live ? <TutorAntwort text={z.live} /> : <p className="gedaempft">…</p>}
              </li>
            ) : (
              letzte && (
                <li>
                  {chatFrage(letzte.frage) && <p className="tutor-frage">{chatFrage(letzte.frage)}</p>}
                  <TutorAntwort text={letzte.antwort} />
                </li>
              )
            )}
            <Angebote steuerung={freiSteuerung} />
          </ol>
          <BlattBereich steuerung={freiSteuerung} />
        </section>
      )}
      <section className={bereit ? "hans-leiste" : "hans-leiste grau"} aria-label="Tutor" data-testid="hans-leiste">
        <div className="hans-rechts">
          {/* Dictation and voice notices on top: the bar grows upwards, so no line or button under it moves (test 29. 11.). */}
          <div className="hans-meldung" ref={setMeldungsPlatz} />
          {c.frage && (
            <ChatFrage
              frage={c.frage}
              onBeantwortet={(antwortText, richtig, erklaerung) => {
                const meldung = `${richtig ? "Richtig." : "Falsch."}${erklaerung ? ` ${erklaerung}` : ""}`;
                window.clearTimeout(antwortTimer.current);
                window.clearTimeout(weiterTimer.current);
                setHinweis(meldung);
                antwortTimer.current = window.setTimeout(
                  () => setHinweis((jetzt) => (jetzt === meldung ? null : jetzt)),
                  4000,
                );
                // In a plan, a right check question advances automatically after the short feedback
                // via Weiter so the plan dots stay in sync (0.7, Z5-A). Other questions (K7 entry
                // questions) need his reply directly.
                const imPlan = c.frage!.form === "kontrollfrage" && planDran(c.frage!.brett) === "plan";
                if (!imPlan) {
                  void sendeFrei(`Meine Antwort auf die Frage: „${antwortText}“ (${richtig ? "richtig" : "falsch"}).`);
                } else if (richtig) {
                  weiterTimer.current = window.setTimeout(() => {
                    chat.zustand().weiter?.los();
                  }, 1200);
                }
              }}
              onFehler={(meldung) => {
                window.clearTimeout(antwortTimer.current);
                setHinweis(meldung);
              }}
            />
          )}
          <Steckplatz platz="inhalt" ansicht={ansicht} />
          <div className="hans-status">
            {schild && (
              <span className={`hans-schild z-${schild}`} data-testid="hans-schild">
                {SCHILD[schild]}
              </span>
            )}
            {/* Unfolded, what he says stands in the talk above; only a notice stays here. */}
            {(!imVerlauf || !!hinweis || !!z.zeile || !bereit) && (
              // A new arrow each render on purpose: the check runs again with every new line.
              <span className="hans-status-text" role="status" title={zeile} ref={(n) => mehrDa(n)} onScroll={(e) => mehrDa(e.currentTarget)}>
                <Zeile text={kurzeZeile(zeile)} />
              </span>
            )}
            {weiter && weiter.schritte > 0 && (
              <span
                className="hans-balken"
                role="img"
                aria-label={`${weiter.titel}: Schritt ${weiter.nummer} von ${weiter.schritte}`}
                title={`${weiter.titel}: Schritt ${weiter.nummer} von ${weiter.schritte}`}
              >
                <i style={{ width: `${(weiter.nummer / weiter.schritte) * 100}%` }} />
              </span>
            )}
            {stand && !bereit && (stand.budget && stand.budget.rest_usd <= 0 ? (
              <BudgetLink />
            ) : (
              <a className="gefuehrt-budget-knopf" href={hashFuer("verbindungen")}>
                Verbindungen
              </a>
            ))}
            {!karteAuf && hatKarte && (
              <button type="button" className="hans-antwort-zeigen" aria-expanded={false} onClick={() => setKarteAuf(true)}>
                Antwort zeigen
              </button>
            )}
            <Steckplatz platz="ueber" ansicht={ansicht} />
          </div>
          {/* How long he will think nobody knows: the bar runs, it does not fill. */}
          {schild === "denkt" && <span className="hans-denkt" role="progressbar" aria-label="Der Tutor denkt nach" />}
          <div className="hans-knoepfe">
            <Steckplatz platz="knoepfe" ansicht={ansicht} />
          </div>
          {zahnradAuf && hatZahnrad && (
            <div
              className="hans-zahnrad"
              id={zahnradId}
              role="group"
              aria-label="Einstellungen des Tutors"
              onKeyDown={(e) => {
                if (e.key !== "Escape") return;
                e.preventDefault();
                e.stopPropagation();
                setZahnradAuf(false);
              }}
            >
              {/* Model, thinking level, then tempo, as in the design. */}
              <Steckplatz platz="zahnrad" ansicht={ansicht} />
              {ansicht === "tutor" && <TempoRegler />}
            </div>
          )}
          {liste.length > 0 && (
            <ul className="hans-befehle" id={listeId} role="listbox" aria-label="Befehle">
              {liste.map((b, i) => (
                <li
                  key={b.name}
                  id={`${listeId}-${i}`}
                  role="option"
                  aria-selected={i === gewaehlt}
                  aria-disabled={!b.handlung || undefined}
                  // Keep the focus in the field: a mousedown would take it before the click.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => fuehreAus(b)}
                >
                  <b>{b.name}</b>
                  <span>{b.handlung ? b.text : `${b.text}, ${KOMMT_SPAETER}`}</span>
                </li>
              ))}
            </ul>
          )}
          <MeldungsPlatz value={meldungsPlatz}>
          <form
            className="hans-eingabe"
            onSubmit={(e) => {
              e.preventDefault();
              void schicke();
            }}
          >
            <FeldDiktat feld={feld} wert={eingabe} onWert={setEingabe} deaktiviert={!bereit} onFertig={() => feld.current?.form?.requestSubmit()} />
            <Steckplatz platz="links" ansicht={ansicht} />
            <div className="hans-feld">
              <BlattKnopf steuerung={freiSteuerung} aus={!bereit || freiSteuerung.laeuft()} />
              <input
                ref={feld}
                type="text"
                value={eingabe}
                role="combobox"
                aria-expanded={liste.length > 0}
                aria-controls={listeId}
                aria-activedescendant={gewaehlt >= 0 ? `${listeId}-${gewaehlt}` : undefined}
                aria-autocomplete="list"
                aria-label="Frage an den Tutor oder Befehl"
                aria-keyshortcuts="Alt+T"
                data-testid="frei-feld"
                data-entwurf=""
                autoComplete="off"
                placeholder={platzhalter(ansicht, bereit, !!ansatzBrett)}
                onChange={(e) => {
                  setEingabe(e.target.value);
                  setWahl(0);
                  setHinweis(null);
                  sprachAufnahme.vergissFehler();
                }}
                onKeyDown={(e) => {
                  if (liste.length > 0 && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
                    e.preventDefault();
                    setWahl((gewaehlt + (e.key === "ArrowDown" ? 1 : -1) + liste.length) % liste.length);
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    if (liste.length > 0) setEingabe("");
                    else if (zeigeKarte) {
                      setKarteAuf(false);
                      setGross(false);
                    } else e.currentTarget.blur();
                  }
                }}
              />
              <Steckplatz platz="feld" ansicht={ansicht} />
              <button
                type="submit"
                className="hans-senden primaer"
                data-tat={weiterDran ? "weiter" : "senden"}
                title={weiterDran?.titel}
                disabled={weiterDran ? !weiterDran.frei : gewaehlt < 0 && (!bereit || (!eingabe.trim() && !neueStriche))}
              >
                {weiterDran ? "Weiter" : "Senden"} <kbd>↵</kbd>
              </button>
            </div>
            <Steckplatz platz="rechts" ansicht={ansicht} />
            <button
              type="button"
              className="tutor-symbol"
              aria-label={c.angehalten ? "Weiter abspielen" : "Tutor anhalten"}
              title={c.angehalten ? "Weiter abspielen" : "Tutor anhalten"}
              aria-pressed={c.angehalten}
              // Always there, so nothing beside it moves when the tutor starts.
              disabled={!kannAnhalten}
              onClick={() => {
                // Only the voice to hold: it stops, and nothing stays paused that the next answer would meet.
                if (!c.angehalten && !c.satz && !laeuft) return leiste.schweige();
                freiSteuerung.gestoppt = c.angehalten ? null : freiSteuerung.runde();
                if (c.angehalten) chat.setze({ angehalten: false });
                else {
                  chat.setze({ angehalten: true });
                  if (laeuft) freiSteuerung.abbrechen();
                }
              }}
            >
              <SymbolBild name={c.angehalten ? "weiter" : "pause"} />
            </button>
            <button
              type="button"
              className="tutor-symbol"
              aria-label="Vergrößern: ganzer Verlauf"
              title="Vergrößern: ganzer Verlauf"
              aria-expanded={gross}
              onClick={() => {
                if (gross) setGross(false);
                else {
                  setGross(true);
                  if (hatKarte) setKarteAuf(true);
                }
              }}
            >
              <SymbolBild name="vergroessern" />
            </button>
            <Steckplatz platz="hinten" ansicht={ansicht} />
            {hatZahnrad && (
              <button
                type="button"
                className="tutor-symbol hans-zahnrad-knopf"
                aria-label="Einstellungen des Tutors"
                title="Einstellungen des Tutors"
                aria-expanded={zahnradAuf}
                aria-controls={zahnradId}
                onClick={() => setZahnradAuf(!zahnradAuf)}
              >
                <SymbolBild name="einstellungen" />
              </button>
            )}
          </form>
          </MeldungsPlatz>
        </div>
      </section>
    </div>
  );
}

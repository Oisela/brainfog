import { lazy, Suspense, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { Datei } from "../../../typen/Datei";
import type { VerweisZiel } from "../api";
import { istAnhangPfad, type BildLader } from "../bild/bild";
import { BildKontext } from "../bild/BildDialog";
import { obersterDialog } from "../design/Dialog";
import { fensterSchliesst, notizOeffnen, offenesSchreiben } from "../ansichten/notiz-offen";
import { notizSpeicher, type NotizSpeicher, type SpeicherZustand } from "../ansichten/notiz-speicher";
import { Markdown } from "../markdown/Markdown";
import { NameFeld } from "../notizen/NotizBaum";
import type { EditorGriff } from "../notizen/SeitenEditor";
import {
  a4StandardLesen,
  a4StandardSetzen,
  MD_ZOOM_MAX,
  MD_ZOOM_MIN,
  MD_ZOOM_SCHRITT,
  MD_ZOOM_STANDARD,
  mdZoomKlemmen,
  mdZoomLesen,
  mdZoomSetzen,
} from "../notizen/seitenLayout";
import { Zeichen } from "../notizen/Zeichen";
import { meldeOffeneDatei } from "../tutor/frei/api";
import { artWort } from "./ArtZeichen";
import { DATEIEN_GEAENDERT, type ExplorerApi } from "./api";
import { dateiEditApi, passtZuDatei, type DateiEditApi } from "./dateiEdit";
import { TutorEditLeiste } from "./TutorEditLeiste";
import type { UndoInfo as DateiEditUndoInfo } from "../../../typen/DateiEditUndoInfo";
import { CoachZeile } from "../schreiben/CoachZeile";
import { useSchreibRand } from "../schreiben/useSchreibRand";
import { vorschlagSteuerung } from "../notizen/editor/vorschlaege";
import { useRandkommentare } from "../notizen/Randkommentare";
import "../schreiben/schreiben.css";

const SeitenEditor = lazy(() => import("../notizen/SeitenEditor"));

const nameVon = (pfad: string) => pfad.slice(pfad.lastIndexOf("/") + 1);
const stammVon = (pfad: string) => nameVon(pfad).replace(/\.md$/i, "");

/** Turns the vault's files into link targets; duplicate names carry their relative path. */
export function dateiVerweisZiele(dateien: readonly Datei[]): VerweisZiel[] {
  const anzahl = new Map<string, number>();
  for (const d of dateien) {
    const k = stammVon(d.pfad).toLowerCase();
    anzahl.set(k, (anzahl.get(k) ?? 0) + 1);
  }
  return dateien.map((d) => {
    const titel = stammVon(d.pfad);
    const link = (anzahl.get(titel.toLowerCase()) ?? 0) > 1 ? d.pfad.replace(/\.md$/i, "") : titel;
    return { id: d.kennung, link, art: d.art ? artWort(d.art) : "", titel, aussage: null, fach: null, thema: null };
  });
}

const WORT: Record<SpeicherZustand, string> = {
  ruhe: "Gespeichert",
  gespeichert: "Gespeichert",
  ungespeichert: "Nicht gespeichert",
  speichert: "Speichert …",
  fehler: "Nicht gespeichert",
};

/** Loads an `anhang/…` image from the Datei-Vault by looking up its vault-relative path. */
export function bildLaderFuerVault(
  api: Pick<ExplorerApi, "lesen">,
  vault: string,
  dateien: readonly Datei[],
): BildLader {
  return async (pfad: string) => {
    if (!istAnhangPfad(pfad)) throw new Error(`Kein Anhang-Bild: ${pfad}`);
    const norm = pfad.toLowerCase();
    const gefunden =
      dateien.find((d) => d.da && d.pfad === pfad) ??
      dateien.find((d) => d.da && d.pfad.toLowerCase() === norm);
    if (!gefunden) throw new Error(`Bild nicht im Vault: ${pfad}`);
    return api.lesen(vault, gefunden.kennung);
  };
}

/**
 * A plain Markdown file of a Datei-Vault in the notes' editor. The text is saved as it stands:
 * a file without a header stays without one (`lern_core::dateien::text_schreiben`). A `[[link]]`
 * goes to `onLink`, which says whether it led anywhere; below the text the files that link here.
 * If the file changed outside the app, saving stops and asks which text stays; with nobody left
 * to answer (another file clicked, the window closing) the typed text goes into a copy beside it.
 * A click on the name above renames the file (`onUmbenennen` gets the name without `.md`).
 */
export function MdDatei({
  api,
  vault,
  datei,
  dateien = [],
  onLink,
  onOeffne,
  onUmbenennen,
  kopf,
  kachel,
  editApi = dateiEditApi,
}: {
  api: ExplorerApi;
  vault: string;
  datei: Datei;
  dateien?: readonly Datei[];
  onLink: (link: string) => Promise<boolean>;
  onOeffne?: (d: Datei) => void;
  onUmbenennen?: (name: string) => void;
  /** More at the bottom right, in the coach's line: "Lektion" and "Übung" in the Cortex (0.7, A5). */
  kopf?: ReactNode;
  kachel?: { bearbeitet: boolean; speichern: (vorher: string, text: string) => Promise<void>; coach?: boolean; bearbeite?: () => void };
  editApi?: DateiEditApi;
}) {
  const [text, setText] = useState<string | null>(null);
  const [inhalt, setInhalt] = useState("");
  const [lesen, setLesen] = useState(false);
  const [quelltext, setQuelltext] = useState(false);
  const [a4Standard, setA4Standard] = useState(a4StandardLesen);
  const [a4, setA4] = useState(a4Standard);
  const [zoom, setZoom] = useState(mdZoomLesen);
  const artikelRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const std = a4StandardLesen();
    setA4Standard(std);
    setA4(std);
    setZoom(mdZoomLesen());
  }, [datei.kennung]);
  function aendereZoom(neu: number) {
    const geklemmt = mdZoomKlemmen(neu);
    mdZoomSetzen(geklemmt);
    setZoom(geklemmt);
  }
  // Ctrl/Cmd+wheel zooms like in Word; plain wheel stays untouched so scrolling is never blocked (#2597).
  useEffect(() => {
    if (kachel) return;
    const el = artikelRef.current;
    if (!el) return;
    const beimRad = (e: WheelEvent) => {
      if ((!e.ctrlKey && !e.metaKey) || e.deltaY === 0) return;
      e.preventDefault();
      const schritt = e.deltaY < 0 ? MD_ZOOM_SCHRITT : -MD_ZOOM_SCHRITT;
      setZoom((alt) => {
        const neu = mdZoomKlemmen(alt + schritt);
        mdZoomSetzen(neu);
        return neu;
      });
    };
    el.addEventListener("wheel", beimRad, { passive: false });
    return () => el.removeEventListener("wheel", beimRad);
  }, [kachel]);
  const [fehler, setFehler] = useState<string | null>(null);
  const [zustand, setZustand] = useState<SpeicherZustand>("ruhe");
  const kachelRef = useRef(kachel);
  kachelRef.current = kachel;
  const speicher = useRef<NotizSpeicher | null>(null);
  const griff = useRef<EditorGriff | null>(null);
  const [hinweis, setHinweis] = useState<string | null>(null);
  const [zurueck, setZurueck] = useState<Datei[]>([]);
  const [benennt, setBenennt] = useState(false);
  /** The text another program wrote while own changes were open; the user decides. */
  const [konflikt, setKonflikt] = useState<string | null>(null);
  /** The text last read or written: the core refuses a write if the disk holds something else. */
  const bekannt = useRef("");
  // A rename keeps the ID and this component: the conflict copy must land beside the file's place of now.
  const pfad = useRef(datei.pfad);
  pfad.current = datei.pfad;
  const ziele = useMemo(() => dateiVerweisZiele(dateien), [dateien]);
  const titelVon = useMemo(() => {
    const m = new Map<string, string>();
    for (const z of ziele) {
      m.set(z.id.toUpperCase(), z.titel);
      m.set(z.link.toUpperCase(), z.titel);
    }
    return (ziel: string) => m.get(ziel.toUpperCase());
  }, [ziele]);
  const bildLader = useMemo(() => bildLaderFuerVault(api, vault, dateien), [api, vault, dateien]);
  // The writing coach in every Markdown file (8. 12.), the same as in "Schreiben" with „Auftrag“
  // and „Üben“ (NO10): the assignment hangs on the file's fixed ID, so renaming keeps it.
  const { coach, randTeil, zeile: randZeile } = useSchreibRand(
    { id: datei.kennung, dateiVault: vault, titel: stammVon(datei.pfad) },
    (i) => {
      const d = dateien.find((x) => x.kennung === i);
      return d && stammVon(d.pfad);
    },
  );
  const istKachel = Boolean(kachel);
  const kachelCoach = Boolean(kachel?.coach);
  const kachelNurLesen = Boolean(kachel && !kachel.bearbeitet && !kachel.bearbeite);
  const coachStufeRef = useRef(coach.zeile.stufe);
  coachStufeRef.current = coach.zeile.stufe;
  useEffect(() => {
    if (kachelCoach && coach.zeile.stufe === "aus") coach.zeile.onStufe("woerter");
  }, [kachelCoach]);
  useEffect(() => {
    if (!kachelNurLesen) return;
    if (coach.zeile.stufe === "schnell") coach.zeile.onStufe("woerter");
    else if (kachelCoach && coach.zeile.stufe !== "aus") coach.steuerung.setzeStufe(coach.zeile.stufe);
  }, [kachelNurLesen, coach.zeile.stufe, kachelCoach]);
  const kommentarSteuerung = useMemo(() => vorschlagSteuerung(), [datei.kennung]);
  // Hang comments on the file's fixed ID (like `useSchreibRand` above), so renaming keeps them.
  const kommentarZiel = datei.kennung;
  const kommentare = useRandkommentare({ notiz: kommentarZiel, steuerung: kommentarSteuerung });
  const alleErweiterungen = useMemo(
    () =>
      istKachel
        ? kachelCoach
          ? coach.erweiterungen
          : undefined
        : [kommentarSteuerung.erweiterung, ...coach.erweiterungen],
    [istKachel, kachelCoach, kommentarSteuerung, coach.erweiterungen],
  );
  useEffect(() => {
    if (kachelRef.current) return;
    meldeOffeneDatei(datei.kennung);
    return () => meldeOffeneDatei(null);
  }, [datei.kennung]);

  useEffect(() => {
    if (kachelRef.current) return;
    let lebt = true;
    // Links back are a help beside the text: if they cannot be read, the text still opens.
    api.rueckverweise(vault, datei.kennung).then(
      (d) => lebt && setZurueck(d),
      () => lebt && setZurueck([]),
    );
    return () => {
      lebt = false;
    };
  }, [api, vault, datei.kennung]);

  function folge(link: string) {
    setHinweis(null);
    onLink(link).then(
      (ok) => ok || setHinweis(`„${link}“ gibt es in diesem Vault nicht.`),
      (e) => setHinweis(String(e)),
    );
  }

  useEffect(() => {
    let lebt = true;
    let schliesse = () => {};
    const schluessel = `datei:${datei.kennung}`;
    offenesSchreiben(schluessel).then(() => api.textLesen(vault, datei.kennung)).then(
      (t) => {
        if (!lebt) return;
        bekannt.current = t;
        const schreibe = async (neu: string) => {
          try {
            const karte = kachelRef.current;
            if (karte) await karte.speichern(bekannt.current, neu);
            else await api.textSchreiben(vault, datei.kennung, bekannt.current, neu);
            bekannt.current = neu;
            return;
          } catch (e) {
            const aussen = await api.textLesen(vault, datei.kennung).catch(() => null);
            if (aussen === neu) {
              bekannt.current = neu;
              return;
            }
            // Unreadable or unchanged: not a change from outside, never create a bogus conflict copy.
            if (aussen === null || aussen === bekannt.current) throw e;
            if (lebt && !fensterSchliesst()) {
              setKonflikt(aussen);
              throw "Die Datei wurde außerhalb der App geändert.";
            }
            // Nobody is left to decide: the text goes into a file of its own instead of getting lost.
            const zeit = new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-");
            const kopie = await api.notizAnlegen(vault, pfad.current.replace(/(\.md)?$/i, ` (Konfliktkopie ${zeit}).md`));
            await api.textSchreiben(vault, kopie, "", neu);
            window.dispatchEvent(new Event(DATEIEN_GEAENDERT));
          }
        };
        speicher.current = notizSpeicher(schreibe, {
          anfang: t,
          onZustand: (z, f) => {
            if (!lebt) return;
            setZustand(z);
            setFehler(f ?? null);
          },
        });
        // Closing the window tears nothing down: registered, the last words are still written.
        schliesse = notizOeffnen(schluessel, speicher.current);
        setInhalt(t);
        setText(t);
      },
      (e) => lebt && setFehler(String(e)),
    );
    return () => {
      lebt = false;
      // Leaving the file must not lose what was typed during the pause.
      schliesse();
    };
  }, [api, vault, datei.kennung]);

  useEffect(() => {
    if (kachel?.bearbeitet === false) void speicher.current?.sofort();
  }, [kachel?.bearbeitet]);

  function eigeneFassung() {
    if (konflikt === null) return;
    bekannt.current = konflikt;
    setKonflikt(null);
    void speicher.current?.sofort();
  }

  useEffect(() => {
    if (!lesen) return;
    function onTaste(e: KeyboardEvent) {
      if (e.key !== "Escape" || e.defaultPrevented || obersterDialog()) return;
      e.preventDefault();
      setLesen(false);
    }
    window.addEventListener("keydown", onTaste);
    return () => window.removeEventListener("keydown", onTaste);
  }, [lesen]);

  /** Through the editor, so that Ctrl+Z brings the own text back. */
  function andereFassung() {
    if (konflikt === null) return;
    bekannt.current = konflikt;
    speicher.current?.uebernehmen(konflikt, true);
    setInhalt(konflikt);
    griff.current?.setzeText(konflikt);
    setKonflikt(null);
  }

  const [tutorUndo, setTutorUndo] = useState<DateiEditUndoInfo | null>(null);
  const [undoLaeuft, setUndoLaeuft] = useState(false);
  const [undoFehler, setUndoFehler] = useState<string | null>(null);

  useEffect(() => {
    if (kachelRef.current) return;
    let lebt = true;
    setTutorUndo(null);
    setUndoFehler(null);
    void editApi
      .offenerUndo({ dateiVault: vault, kennung: datei.kennung, pfad: datei.pfad })
      .then((info) => {
        if (lebt) setTutorUndo(info);
      })
      .catch(() => {});

    let stopp: (() => void) | null = null;
    void editApi.bei((ev) => {
      if (!lebt) return;
      if (ev.art === "oeffnen") return;
      if (!passtZuDatei(ev, vault, { kennung: datei.kennung, pfad: pfad.current })) return;
      if (ev.art === "bearbeitet") {
        setTutorUndo({
          token: ev.token,
          pfad: ev.pfad,
          datei_vault: ev.datei_vault,
          kennung: ev.kennung,
          zusammenfassung: ev.zusammenfassung,
          erstellt_am: ev.zeit,
          neu_angelegt: false,
        });
        setUndoFehler(null);
        void api
          .textLesen(vault, datei.kennung)
          .then((neu) => {
            if (!lebt) return;
            if (!speicher.current?.uebernehmen(neu)) {
              setKonflikt(neu);
              return;
            }
            bekannt.current = neu;
            setInhalt(neu);
            griff.current?.setzeText(neu);
            setKonflikt(null);
          })
          .catch(() => {});
      } else if (ev.art === "zurueckgesetzt") {
        setTutorUndo(null);
        setUndoFehler(null);
        if (!ev.geloescht) {
          void api
            .textLesen(vault, datei.kennung)
            .then((neu) => {
              if (!lebt) return;
              if (!speicher.current?.uebernehmen(neu)) {
                setKonflikt(neu);
                return;
              }
              bekannt.current = neu;
              setInhalt(neu);
              griff.current?.setzeText(neu);
              setKonflikt(null);
            })
            .catch(() => {});
        }
      }
    }).then((unlisten) => {
      if (lebt) stopp = unlisten;
      else unlisten();
    });

    return () => {
      lebt = false;
      stopp?.();
    };
  }, [api, editApi, vault, datei.kennung]);

  async function tutorEditRueckgaengig() {
    if (!tutorUndo || undoLaeuft) return;
    setUndoLaeuft(true);
    setUndoFehler(null);
    try {
      const erg = await editApi.undo(tutorUndo.token);
      if (typeof erg.inhalt === "string") {
        bekannt.current = erg.inhalt;
        speicher.current?.uebernehmen(erg.inhalt, true);
        setInhalt(erg.inhalt);
        griff.current?.setzeText(erg.inhalt);
        setKonflikt(null);
      }
      setTutorUndo(null);
      window.dispatchEvent(new Event(DATEIEN_GEAENDERT));
    } catch (e) {
      setUndoFehler(String(e));
    } finally {
      setUndoLaeuft(false);
    }
  }

  async function tutorEditBehalten() {
    if (!tutorUndo || undoLaeuft) return;
    const token = tutorUndo.token;
    setTutorUndo(null);
    setUndoFehler(null);
    await editApi.verwerfen(token).catch(() => {});
  }

  function schalteA4Standard() {
    const neu = !a4Standard;
    a4StandardSetzen(neu);
    setA4Standard(neu);
    if (neu) setA4(true);
  }

  const name = nameVon(datei.pfad);
  const stamm = name.replace(/\.md$/i, "");
  return (
    <article
      ref={artikelRef}
      className="explorer-md"
      aria-label={name}
      data-a4={!kachel && a4 ? "" : undefined}
      data-zoom={!kachel ? zoom : undefined}
      style={!kachel ? ({ "--md-zoom": String(zoom / 100) } as CSSProperties) : undefined}
    >
      {!kachel && (
        <header className="explorer-md-kopf">
          {benennt ? (
            <NameFeld
              bezeichnung="Name der Datei"
              anfang={stamm}
              onAbbruch={() => setBenennt(false)}
              onFertig={(n) => {
                setBenennt(false);
                if (n && n !== stamm) onUmbenennen?.(n);
              }}
            />
          ) : (
            <h2 className="explorer-md-name">
              <button type="button" title="Umbenennen" onClick={() => setBenennt(true)}>
                {stamm}
              </button>
            </h2>
          )}
          {text !== null && (
            <span className={zustand === "fehler" ? "klein fehler" : "klein gedaempft"} role="status">
              {WORT[zustand]}
            </span>
          )}
          {text !== null && (
            <span className="explorer-md-leiste">
              <span className="auswahl explorer-md-ansicht" role="group" aria-label="Ansicht">
                <button
                  type="button"
                  aria-pressed={!lesen && !quelltext}
                  data-testid="md-schreiben"
                  title="Notiz bearbeiten"
                  onClick={() => {
                    setLesen(false);
                    setQuelltext(false);
                  }}
                >
                  Schreiben
                </button>
                <button
                  type="button"
                  aria-pressed={lesen}
                  data-testid="md-lesen"
                  title="Leseansicht umschalten"
                  onClick={() => setLesen((l) => !l)}
                >
                  Lesen
                </button>
                <button
                  type="button"
                  aria-pressed={!lesen && quelltext}
                  data-testid="md-quelltext"
                  title="Markdown-Quelltext anzeigen"
                  onClick={() => {
                    if (lesen) {
                      setLesen(false);
                      setQuelltext(true);
                    } else {
                      setQuelltext((q) => !q);
                    }
                  }}
                >
                  Quelltext
                </button>
              </span>
              {kommentare.knoepfe}
              <span className="explorer-md-a4" role="group" aria-label="Seitenlayout">
                <button
                  type="button"
                  className="klein"
                  aria-pressed={a4}
                  data-testid="md-a4"
                  title="Text auf zentrierte A4-Seitenbreite umschalten"
                  onClick={() => setA4((v) => !v)}
                >
                  A4-Seite
                </button>
                {(a4 || a4Standard) && (
                  <button
                    type="button"
                    className="klein"
                    aria-pressed={a4Standard}
                    data-testid="md-a4-standard"
                    title="A4-Seitenlayout dauerhaft als Standard für Markdown-Dateien merken"
                    onClick={schalteA4Standard}
                  >
                    Als Standard
                  </button>
                )}
              </span>
              <span className="explorer-md-zoom" role="group" aria-label="Zoom">
                <button
                  type="button"
                  className="klein"
                  aria-label="Verkleinern"
                  title="Verkleinern"
                  data-testid="md-zoom-kleiner"
                  disabled={zoom <= MD_ZOOM_MIN}
                  onClick={() => aendereZoom(zoom - MD_ZOOM_SCHRITT)}
                >
                  −
                </button>
                <button
                  type="button"
                  className="klein explorer-md-zoom-wert"
                  aria-label="Zoom zurücksetzen auf 100 %"
                  title="Zoom zurücksetzen auf 100 %"
                  data-testid="md-zoom-reset"
                  onClick={() => aendereZoom(MD_ZOOM_STANDARD)}
                >
                  {zoom} %
                </button>
                <button
                  type="button"
                  className="klein"
                  aria-label="Vergrößern"
                  title="Vergrößern"
                  data-testid="md-zoom-groesser"
                  disabled={zoom >= MD_ZOOM_MAX}
                  onClick={() => aendereZoom(zoom + MD_ZOOM_SCHRITT)}
                >
                  +
                </button>
              </span>
            </span>
          )}
        </header>
      )}
      {!kachel && tutorUndo && (
        <TutorEditLeiste
          info={tutorUndo}
          laeuft={undoLaeuft}
          fehler={undoFehler}
          onRueckgaengig={() => void tutorEditRueckgaengig()}
          onBehalten={() => void tutorEditBehalten()}
        />
      )}
      {konflikt !== null ? (
        <div className="notiz-konflikt" role="alert" data-testid="md-konflikt">
          <p className="klein">
            Die Datei hat sich außerhalb der App geändert, etwa in Obsidian oder durch einen Sync. Es wurde nichts
            überschrieben.
          </p>
          <button onClick={eigeneFassung}>Meine Fassung behalten</button>
          <button onClick={andereFassung}>Andere Fassung laden</button>
        </div>
      ) : (
        fehler && (
          <p className="fehler" role="alert">
            {fehler}
          </p>
        )
      )}
      {hinweis && (
        <p className="klein fehler" role="status">
          {hinweis}
        </p>
      )}
      {text !== null && (
        <div className="kommentar-layout">
          <div className="kommentar-haupt">
            <div className="explorer-md-editor" hidden={lesen}>
              <Suspense fallback={null}>
                <SeitenEditor
                  anfang={text}
                  eigeneId={datei.kennung}
                  bereich={name}
                  ziele={() => ziele}
                  zieleStand={ziele}
                  onLink={folge}
                  bildLader={bildLader}
                  quelltext={quelltext}
                  onAendern={(t) => {
                    setInhalt(t);
                    speicher.current?.aendern(t);
                  }}
                  onSpeichern={() => void speicher.current?.sofort()}
                  bearbeitet={kachel?.bearbeitet}
                  griff={griff}
                  erweiterungen={alleErweiterungen}
                  onKommentieren={kachel ? undefined : kommentare.starteKommentar}
                />
              </Suspense>
            </div>
            {lesen && (
              <div className="explorer-md-lesen" data-testid="md-vorschau" role="region" aria-label="Lesen">
                {inhalt.trim() === "" ? (
                  <p className="klein gedaempft">Diese Datei ist noch leer.</p>
                ) : (
                  <BildKontext.Provider value={bildLader}>
                    <Markdown text={inhalt} onLink={(ziel) => void folge(ziel)} titelVon={titelVon} titelStand={ziele} />
                  </BildKontext.Provider>
                )}
              </div>
            )}
          </div>
          {!kachel && kommentare.spalte}
        </div>
      )}
      {!kachel && text !== null && (
        <div className="explorer-md-coach">
          {/* The Schreiben page's margin, here above the line so it stays in view on a long file. */}
          {randTeil}
          <CoachZeile {...coach.zeile} {...randZeile} onUeberdenken={() =>
              // Save first: the verdict belongs to the file as saved, else it counts as stale at once.
              void (speicher.current?.sofort() ?? Promise.resolve()).then(() => coach.steuerung.ueberdenke(datei.kennung))
            } />
          {/* "Lektion" and "Übung" of this file: at the bottom right, in the coach's line (8. 12.). */}
          {kopf && <span className="explorer-md-coach-rechts">{kopf}</span>}
        </div>
      )}
      {kachel?.coach && text !== null && (
        <div className="explorer-md-coach">
          <CoachZeile
            {...coach.zeile}
            nurLesen={kachelNurLesen}
            onWortStimmt={kachelNurLesen ? undefined : coach.zeile.onWortStimmt}
            onSpringe={
              kachelNurLesen
                ? undefined
                : () => {
                    void coach.steuerung.springe().then((ok) => {
                      if (!ok) return;
                      const k = kachelRef.current;
                      if (k?.bearbeitet) return;
                      if (k?.bearbeite) k.bearbeite();
                      else coach.steuerung.setzeStufe(coachStufeRef.current);
                    });
                  }
            }
          />
        </div>
      )}
      {!kachel && text !== null && (
        <section className="notiz-info-abschnitt explorer-md-zurueck" aria-label="Verlinkt von">
          <h2>Verlinkt von</h2>
          {zurueck.length === 0 ? (
            <p className="klein gedaempft">Keine Rückverweise</p>
          ) : (
            <ul className="notiz-info-links">
              {zurueck.map((d) => (
                <li key={d.kennung}>
                  <button type="button" className="notiz-info-link-knopf" data-testid="md-rueckverweis" onClick={() => onOeffne?.(d)}>
                    <Zeichen name="notiz" groesse={18} />
                    <span>{nameVon(d.pfad)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </article>
  );
}

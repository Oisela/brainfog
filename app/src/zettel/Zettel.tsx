import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { chat } from "../brett/chat";
import { KACHEL_ZEIGEN } from "../brett/geometrie";
import { kontext, planWeiter, usePlanStand } from "../brett/lektion";
import { tutorBrett } from "../brett/seite";
import { sendeAnTutor } from "../tutor/anfrage";
import { freiSteuerung } from "../tutor/frei/steuerung";
import {
  abgehakt,
  aktuelleFrage,
  fertig,
  fragenAntworten,
  useZettel,
  VORWISSEN_SATZ,
  zettelApi,
} from "./zettel.api";
import type { Plaetze } from "../design/steckplatz";
import type { ZettelEintrag } from "../../../typen/ZettelEintrag";
import type { ZettelStand } from "../../../typen/ZettelStand";
import "./zettel.css";

type ZettelFilterStatus = "alle" | "offen" | "erledigt";

const FILTER_OPTIONEN: readonly [ZettelFilterStatus, string][] = [
  ["alle", "Alle"],
  ["offen", "Offen"],
  ["erledigt", "Erledigt"],
];

function useZettelFilter(eintraege: readonly ZettelEintrag[], resetSchluessel: string) {
  const [status, setStatus] = useState<ZettelFilterStatus>("alle");
  const [suche, setSuche] = useState("");
  useEffect(() => {
    setStatus("alle");
    setSuche("");
  }, [resetSchluessel]);

  const q = suche.trim().toLowerCase();
  const suchTreffer = q
    ? eintraege.filter(
        (e) =>
          e.text.toLowerCase().includes(q) ||
          (e.hinweis?.toLowerCase().includes(q) ?? false),
      )
    : eintraege;
  const zaehler: Record<ZettelFilterStatus, number> = {
    alle: suchTreffer.length,
    offen: suchTreffer.filter((e) => !e.abgehakt).length,
    erledigt: suchTreffer.filter((e) => e.abgehakt).length,
  };
  const gefiltert =
    status === "offen"
      ? suchTreffer.filter((e) => !e.abgehakt)
      : status === "erledigt"
        ? suchTreffer.filter((e) => e.abgehakt)
        : suchTreffer;
  const aktiv = status !== "alle" || q.length > 0;
  const zuruecksetzen = () => {
    setStatus("alle");
    setSuche("");
  };
  return { status, setStatus, suche, setSuche, zaehler, gefiltert, aktiv, zuruecksetzen };
}

function ZettelFilterLeiste({
  status,
  setStatus,
  suche,
  setSuche,
  zaehler,
}: {
  status: ZettelFilterStatus;
  setStatus: (s: ZettelFilterStatus) => void;
  suche: string;
  setSuche: (s: string) => void;
  zaehler: Record<ZettelFilterStatus, number>;
}) {
  const sucheRef = useRef<HTMLInputElement>(null);
  return (
    <div className="zettel-filter" data-testid="zettel-filter">
      <div className="auswahl zettel-filter-wahl" role="group" aria-label="Einträge filtern">
        {FILTER_OPTIONEN.map(([wert, wort]) => (
          <button
            key={wert}
            type="button"
            aria-pressed={status === wert}
            data-testid={`zettel-filter-${wert}`}
            onClick={() => setStatus(wert)}
          >
            <span>{wort}</span>
            <span className="zettel-filter-zahl">{zaehler[wert]}</span>
          </button>
        ))}
      </div>
      <div className="zettel-suche-feld">
        <input
          ref={sucheRef}
          type="search"
          className="zettel-suche"
          data-testid="zettel-suche"
          aria-label="Zettel durchsuchen"
          placeholder="Suchen …"
          value={suche}
          onChange={(ev) => setSuche(ev.target.value)}
          onKeyDown={(ev) => {
            if (ev.key === "Escape" && suche) {
              ev.preventDefault();
              ev.stopPropagation();
              ev.nativeEvent.stopPropagation();
              setSuche("");
            }
          }}
        />
        {suche && (
          <button
            type="button"
            className="zettel-suche-leeren"
            data-testid="zettel-suche-leeren"
            aria-label="Suche leeren"
            onClick={() => {
              setSuche("");
              sucheRef.current?.focus();
            }}
          >
            ×
          </button>
        )}
      </div>
    </div>
  );
}

function ZettelLeer({
  status,
  suche,
  onZuruecksetzen,
}: {
  status: ZettelFilterStatus;
  suche: string;
  onZuruecksetzen: () => void;
}) {
  const q = suche.trim();
  const statusWort = FILTER_OPTIONEN.find(([w]) => w === status)?.[1] ?? "Alle";
  const meldung = q
    ? status === "alle"
      ? `Keine Treffer für „${q}“.`
      : `Keine Treffer für „${q}“ in ${statusWort}.`
    : `Keine Treffer für „${statusWort}“.`;
  return (
    <div className="zettel-leer" data-testid="zettel-leer" role="status">
      <p>{meldung}</p>
      <button
        type="button"
        className="zettel-filter-reset"
        data-testid="zettel-filter-reset"
        onClick={onZuruecksetzen}
      >
        Filter zurücksetzen
      </button>
    </div>
  );
}

/** Meanings, not tones (v0.8.md): prior knowledge blue, questions violet, all done green. */
function farbe(s: ZettelStand): CSSProperties {
  const f = fertig(s)
    ? "allein"
    : s.zettelart === "frage"
      ? "skript"
      : "aufgabe";
  return {
    "--c": `var(--farbe-${f})`,
    "--s": `var(--farbe-${f}-soft)`,
  } as CSSProperties;
}

/** Circle label plus what the tutor does with it (v0.8.md, I3; entwurf „Lektion: Vorwissen“). */
const WORT = {
  sitzt: "sitzt · überspringe ich",
  unsicher: "lange her oder mit Hilfe · frage ich kurz ab",
  neu: "neu · erkläre ich von Grund auf",
} as const;

function Zeichen({ s, e }: { s: ZettelStand; e: ZettelEintrag }) {
  if (s.zettelart === "frage")
    return (
      <span className={`zettel-haken${e.abgehakt ? " ja" : ""}`}>
        {e.abgehakt ? "✓" : ""}
      </span>
    );
  const st = e.abgehakt ? "sitzt" : (e.stand ?? "neu");
  return (
    <span className={`zettel-kreis ${st}`}>{st === "sitzt" ? "✓" : ""}</span>
  );
}

/**
 * The slip at the right edge (0.8, I1; entwurf v0.8 „Lektion: Vorwissen“, „Fragen-Zettel“): only
 * the state to tick off, never an explanation. Hans writes it; a tap on the sign changes an
 * entry (circle round, question ticked), a tap on the text goes to its tile on the board.
 * Collapsible to a slim tab at the edge so it never blocks the whiteboard (AB1).
 */
export function ZettelRand({ brett }: Plaetze["rand"]) {
  const s = useZettel(brett);
  const [eingeklappt, setEingeklappt] = useState(false);
  const filter = useZettelFilter(
    s?.eintraege ?? [],
    `${brett ?? ""}:${s?.zettelart ?? ""}`,
  );
  useEffect(() => {
    setEingeklappt(false);
  }, [brett, s?.zettelart]);
  if (!brett || !s?.offen) return null;
  const titel = s.zettelart === "frage" ? "Deine Fragen" : "Vorwissen";
  if (eingeklappt) {
    return (
      <button
        type="button"
        className="zettel-zu"
        style={farbe(s)}
        aria-expanded={false}
        aria-label={`Zettel ${titel} ausklappen`}
        title={`Zettel · ${titel} ausklappen`}
        data-testid="zettel-zu"
        onClick={() => setEingeklappt(false)}
      >
        <span>{titel}</span>
        <span className="zettel-zahl">
          {abgehakt(s)} / {s.eintraege.length}
        </span>
      </button>
    );
  }
  const aktuell = aktuelleFrage(s);
  const hinweis =
    s.zettelart === "frage"
      ? s.eintraege.some((e) => e.kachel)
        ? "Antippen springt zur Antwort auf dem Whiteboard."
        : s.eintraege.length > 0
          ? "Weitere Fragen einfach sagen oder tippen. Sonst unten auf „Das waren alle“."
          : "Stell deine Fragen per Mikrofon oder Chat. Wenn du fertig bist: „Das waren alle“."
      : "Du redest einfach. Hans schreibt mit. Antippen ändert einen Eintrag.";
  return (
    <aside
      className="zettel"
      style={farbe(s)}
      aria-label={`Zettel: ${titel}`}
      data-testid="zettel"
    >
      <h4>
        <span>Zettel · {titel}</span>
        <span className="zettel-kopf-rechts">
          <span className="zettel-zahl">
            {abgehakt(s)} / {s.eintraege.length}
          </span>
          <button
            type="button"
            className="zettel-klappen"
            aria-label="Zettel einklappen"
            aria-expanded={true}
            title="Zettel einklappen"
            onClick={() => setEingeklappt(true)}
          >
            ›
          </button>
        </span>
      </h4>
      {s.eintraege.length > 0 && (
        <ZettelFilterLeiste
          status={filter.status}
          setStatus={filter.setStatus}
          suche={filter.suche}
          setSuche={filter.setSuche}
          zaehler={filter.zaehler}
        />
      )}
      {s.eintraege.length > 0 && filter.gefiltert.length === 0 ? (
        <ZettelLeer
          status={filter.status}
          suche={filter.suche}
          onZuruecksetzen={filter.zuruecksetzen}
        />
      ) : (
        <ul>
          {filter.gefiltert.map((e) => {
            const dran = aktuell?.eintrag === e.eintrag;
            const wie =
              s.zettelart === "frage"
                ? e.abgehakt
                  ? "geklärt"
                  : "abhaken"
                : `${WORT[e.stand ?? "neu"]}, antippen zum Ändern`;
            return (
              <li
                key={e.eintrag}
                className={
                  dran
                    ? "zettel-aktuell"
                    : e.abgehakt
                      ? "abgehakt"
                      : undefined
                }
              >
                <button
                  type="button"
                  className="zettel-zeichen"
                  aria-label={`${e.text}: ${wie}`}
                  onClick={() =>
                    void zettelApi.tippen(brett, e.eintrag).catch(() => {})
                  }
                >
                  <Zeichen s={s} e={e} />
                </button>
                {e.kachel ? (
                  <button
                    type="button"
                    className="zettel-text verweis"
                    onClick={() =>
                      document.dispatchEvent(
                        new CustomEvent(KACHEL_ZEIGEN, { detail: e.kachel }),
                      )
                    }
                  >
                    {e.nummer != null && <b>{e.nummer} </b>}
                    {e.text}
                    {dran && <small>wird gerade besprochen</small>}
                  </button>
                ) : (
                  <span className="zettel-text">
                    {e.nummer != null && <b>{e.nummer} </b>}
                    {e.text}
                    {e.stand ? (
                      <small>
                        {e.hinweis
                          ? `${e.hinweis} · ${WORT[e.abgehakt ? "sitzt" : e.stand].split(" · ")[1]}`
                          : WORT[e.abgehakt ? "sitzt" : e.stand]}
                      </small>
                    ) : (
                      e.hinweis && <small>{e.hinweis}</small>
                    )}
                  </span>
                )}
              </li>
            );
          })}
          {!filter.aktiv && s.zettelart === "frage" && !fertig(s) && (
            <li className="zettel-naechste">nächste Frage …</li>
          )}
        </ul>
      )}
      <p className="zettel-hinweis">{hinweis}</p>
    </aside>
  );
}

/**
 * Right whiteboard drawer slot: renders only the question slip (`frage`).
 * Prior knowledge (`vorwissen`) lives compact & collapsible inside the Tutor column (`ZettelImTutor`).
 */
export function ZettelRandAmBrett({ brett }: Plaetze["rand"]) {
  const s = useZettel(brett);
  if (!brett || !s?.offen || s.zettelart === "vorwissen") return null;
  return <ZettelRand brett={brett} />;
}

const devDemoHoerer = new Set<() => void>();
let devDemoVorwissen: ZettelStand | null = null;

/** DEV-only preview hook so the Dashboard check item can display `ZettelImTutor` even without a running lesson. */
export const devZettelVorschau = {
  abonniere(fn: () => void): () => void {
    devDemoHoerer.add(fn);
    return () => {
      devDemoHoerer.delete(fn);
    };
  },
  stand(): ZettelStand | null {
    return devDemoVorwissen;
  },
  setze(neu: ZettelStand | null) {
    devDemoVorwissen = neu;
    for (const h of devDemoHoerer) h();
  },
  tippe(eintragId: string) {
    if (!devDemoVorwissen) return;
    const reihe: readonly ("neu" | "unsicher" | "sitzt")[] = ["neu", "unsicher", "sitzt"];
    devDemoVorwissen = {
      ...devDemoVorwissen,
      eintraege: devDemoVorwissen.eintraege.map((e) => {
        if (e.eintrag !== eintragId) return e;
        const akt = e.abgehakt ? "sitzt" : (e.stand ?? "neu");
        const naechst = reihe[(reihe.indexOf(akt) + 1) % reihe.length];
        return { ...e, stand: naechst, abgehakt: naechst === "sitzt" };
      }),
    };
    for (const h of devDemoHoerer) h();
  },
};

/**
 * Compact collapsible Vorwissen slip right at the top of the Tutor column (above the chat).
 * Can be folded to a slim 1-line bar at any time and disappears automatically once Vorwissen finishes.
 */
export function ZettelImTutor({ ansicht }: Plaetze["oben"]) {
  const brett = useSyncExternalStore(tutorBrett.abonniere, tutorBrett.zustand);
  const brettId = ansicht === "tutor" ? (brett?.brett ?? null) : null;
  const echtStand = useZettel(brettId);
  const demoStand = useSyncExternalStore(
    devZettelVorschau.abonniere,
    devZettelVorschau.stand,
    devZettelVorschau.stand,
  );
  const s = echtStand?.offen && echtStand.zettelart === "vorwissen" ? echtStand : import.meta.env.DEV ? demoStand : null;
  const istDemo = s === demoStand && s !== null;
  const [eingeklappt, setEingeklappt] = useState(false);
  const filter = useZettelFilter(
    s?.eintraege ?? [],
    `${brettId ?? ""}:${s?.zettelart ?? ""}:${istDemo}`,
  );

  useEffect(() => {
    setEingeklappt(false);
  }, [brettId, s?.zettelart, istDemo]);

  if (ansicht !== "tutor" || !s?.offen || s.zettelart !== "vorwissen") return null;

  return (
    <section
      className={`zettel-tutor${eingeklappt ? " zu" : ""}`}
      style={farbe(s)}
      aria-label="Vorwissen im Tutor"
      data-testid="zettel-tutor"
    >
      <button
        type="button"
        className="zettel-tutor-kopf"
        aria-expanded={!eingeklappt}
        onClick={() => setEingeklappt((v) => !v)}
      >
        <span className="zettel-tutor-titel">
          <span className="zettel-tutor-punkt" aria-hidden="true" />
          Vorwissen
        </span>
        <span className="zettel-tutor-meta">
          <span className="zettel-zahl">
            {abgehakt(s)} / {s.eintraege.length}
          </span>
          <span className="zettel-tutor-pfeil" aria-hidden="true">
            {eingeklappt ? "▸" : "▾"}
          </span>
        </span>
      </button>
      {!eingeklappt && (
        <div className="zettel-tutor-koerper">
          {s.eintraege.length > 0 && (
            <ZettelFilterLeiste
              status={filter.status}
              setStatus={filter.setStatus}
              suche={filter.suche}
              setSuche={filter.setSuche}
              zaehler={filter.zaehler}
            />
          )}
          {s.eintraege.length > 0 && filter.gefiltert.length === 0 ? (
            <ZettelLeer
              status={filter.status}
              suche={filter.suche}
              onZuruecksetzen={filter.zuruecksetzen}
            />
          ) : (
            <ul>
              {filter.gefiltert.map((e) => {
                const wie = `${WORT[e.stand ?? "neu"]}, antippen zum Ändern`;
                return (
                  <li key={e.eintrag} className={e.abgehakt ? "abgehakt" : undefined}>
                    <button
                      type="button"
                      className="zettel-zeichen"
                      aria-label={`${e.text}: ${wie}`}
                      onClick={() => {
                        if (istDemo) devZettelVorschau.tippe(e.eintrag);
                        else if (brettId) void zettelApi.tippen(brettId, e.eintrag).catch(() => {});
                      }}
                    >
                      <Zeichen s={s} e={e} />
                    </button>
                    <span className="zettel-text">
                      {e.text}
                      {e.stand && (
                        <small>
                          {e.hinweis
                            ? `${e.hinweis} · ${WORT[e.abgehakt ? "sitzt" : e.stand].split(" · ")[1]}`
                            : WORT[e.abgehakt ? "sitzt" : e.stand]}
                        </small>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="zettel-hinweis">Antippen ändert den Stand · zum Ausblenden oben einklappen.</p>
        </div>
      )}
    </section>
  );
}

/** Starts dictation; the text field only gets focus when the microphone is unavailable. */
function sagen() {
  const mik = document.querySelector<HTMLButtonElement>(
    '[data-testid="diktat-knopf"]',
  );
  if (mik && !mik.disabled) mik.click();
  else
    document
      .querySelector<HTMLInputElement>('[data-testid="frei-feld"]')
      ?.focus();
}

/**
 * Action buttons in the tutor window while a slip is open (0.8, I2/I3):
 * - Prior knowledge at the start of a lesson (never in „Frei“, never once a step started):
 *   „Sagen“, „Stimmt so“, „Überspringen ›“.
 * - Question slip: collecting („Frage sagen“, „Das waren alle“, „Doch klar ›“) or discussing
 *   („Klar, abhaken“, „Noch nicht“).
 */
export function ZettelKnoepfe({ ansicht }: Plaetze["knoepfe"]) {
  const brett = useSyncExternalStore(tutorBrett.abonniere, tutorBrett.zustand);
  const brettId = ansicht === "tutor" ? (brett?.brett ?? null) : null;
  const s = useZettel(brettId);
  const p = usePlanStand(brettId);
  const z = useSyncExternalStore(
    freiSteuerung.abonniere,
    freiSteuerung.zustand,
    freiSteuerung.zustand,
  );
  const nochNichtBegonnen = !!p?.schritte.every((x) => x.stand === "kommend");
  const vorwissenAktiv =
    !!brettId &&
    s?.zettelart === "vorwissen" &&
    s.offen &&
    p?.ablauf === "lektion" &&
    nochNichtBegonnen;
  useEffect(() => {
    if (
      (!vorwissenAktiv || z.frage !== null) &&
      chat.zustand().satz === VORWISSEN_SATZ
    ) {
      chat.setze({ satz: null });
    } else if (
      vorwissenAktiv &&
      z.frage === null &&
      (z.stand?.verlauf.length ?? 0) === 0 &&
      chat.zustand().satz === null
    ) {
      chat.setze({ satz: VORWISSEN_SATZ });
    }
  }, [vorwissenAktiv, z.frage, z.stand?.verlauf.length]);

  if (!brettId || !s?.offen) return null;
  if (s.zettelart === "vorwissen") {
    if (!vorwissenAktiv) return null;
    return (
      <>
        <button
          type="button"
          className="primaer"
          onClick={sagen}
        >
          Sagen
        </button>
        <button
          type="button"
          onClick={() => {
            chat.setze({ satz: null });
            void freiSteuerung.frage("Stimmt so.", kontext(brettId));
          }}
        >
          Stimmt so
        </button>
        <button
          type="button"
          className="hans-knopf-leise"
          onClick={() => {
            chat.setze({ satz: null });
            void zettelApi
              .ueberspringen(brettId)
              .then(() => planWeiter(brettId))
              .catch(() => {});
          }}
        >
          Überspringen ›
        </button>
      </>
    );
  }

  const aktuell = aktuelleFrage(s);
  if (aktuell) {
    const nr = aktuell.nummer ?? 1;
    const nochOffen = s.eintraege.filter(
      (e) => !e.abgehakt && e.eintrag !== aktuell.eintrag,
    ).length;
    return (
      <>
        <button
          type="button"
          className="primaer"
          onClick={async () => {
            // Written before the round builds its context, or the tutor ticks it off again.
            await zettelApi.tippen(brettId, aktuell.eintrag).catch(() => {});
            sendeAnTutor({
              aktion: "weiter",
              text:
                nochOffen > 0
                  ? `Frage ${nr} ist klar, abgehakt. Weiter mit der nächsten Frage.`
                  : `Frage ${nr} ist klar, alle Fragen abgehakt.`,
            });
          }}
        >
          Klar, abhaken
        </button>
        <button
          type="button"
          onClick={() =>
            sendeAnTutor({
              aktion: "weiter",
              text: `Frage ${nr} ist mir noch nicht klar.`,
            })
          }
        >
          Noch nicht
        </button>
      </>
    );
  }
  return (
    <>
      <button
        type="button"
        className="primaer"
        title="Frage einsprechen oder unten im Feld eintippen"
        onClick={sagen}
      >
        Frage sagen
      </button>
      {s.eintraege.length > 0 && (
        <button
          type="button"
          title="Alle gesammelten Fragen jetzt nacheinander besprechen"
          onClick={() =>
            sendeAnTutor({
              aktion: "weiter",
              text: "Das waren alle Fragen. Lass sie uns nacheinander durchgehen.",
            })
          }
        >
          Das waren alle
        </button>
      )}
      <button
        type="button"
        className="hans-knopf-leise"
        title="Fragen-Zettel schließen und direkt weiterlernen"
        onClick={() => void zettelApi.schliessen(brettId).catch(() => {})}
      >
        Doch klar ›
      </button>
    </>
  );
}

/**
 * Violet number badge and left accent bar on every answer tile of a question slip (0.8, I2;
 * entwurf/v0.8 „Fragen-Zettel“). Stays on the whiteboard after the slip closes.
 */
export function ZettelAntworten({ stand, kisten }: Plaetze["ebene"]) {
  const antworten = fragenAntworten(stand.id);
  if (!antworten.length) return null;
  return (
    <>
      {antworten.map((a) => {
        const k = kisten.get(a.kachel);
        if (!k) return null;
        return (
          <div
            key={a.kachel}
            className="zettel-antwort"
            style={{ left: k.x, top: k.y, height: k.h }}
            title={`Frage ${a.nummer}: ${a.text}`}
          >
            <span className="zettel-antwort-nr" aria-label={`Antwort zu Frage ${a.nummer}`}>
              {a.nummer}
            </span>
          </div>
        );
      })}
    </>
  );
}
/** The count in the top bar: „Vorwissen 1 von 3“, „Fragen 2 von 2 ✓“. */
export function ZettelMarke({ brett }: Plaetze["marke"]) {
  const s = useZettel(brett);
  if (!s || !s.eintraege.length || !(s.offen || fertig(s))) return null;
  const wort = s.zettelart === "frage" ? "Fragen" : "Vorwissen";
  return (
    <span className="plan-marke" style={farbe(s)} data-testid="zettel-marke">
      {wort} {abgehakt(s)} von {s.eintraege.length}
      {fertig(s) && " ✓"}
    </span>
  );
}

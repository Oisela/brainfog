import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { chat } from "../brett/chat";
import { KACHEL_ZEIGEN } from "../brett/geometrie";
import { kontext, planWeiter, usePlanStand } from "../brett/lektion";
import { tutorBrett } from "../brett/seite";
import { uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { sendeAnTutor } from "../tutor/anfrage";
import { freiSteuerung } from "../tutor/frei/steuerung";
import {
  abgehakt,
  aktuelleFrage,
  fertig,
  fragenAntworten,
  useZettel,
  VORWISSEN_SATZ,
  VORWISSEN_SATZ_EN,
  vorwissenSatz,
  zettelApi,
} from "./zettel.api";
import { FilterLeerZustand, FilterLeiste } from "../design/FilterLeiste";
import { enthaelt, normalisiere } from "../lernen/liste";
import type { Plaetze } from "../design/steckplatz";
import type { ZettelEintrag } from "../../../typen/ZettelEintrag";
import type { ZettelStand } from "../../../typen/ZettelStand";
import "./zettel.css";

type ZettelFilterStatus = "alle" | "offen" | "erledigt";

const VORWISSEN_FILTER_AB = 5;

function filterOptionenFuer(sprache: AppSprache): readonly [ZettelFilterStatus, string][] {
  return [
    ["alle", uebersetze(sprache, "Alle", "All")],
    ["offen", uebersetze(sprache, "Offen", "Open")],
    ["erledigt", uebersetze(sprache, "Erledigt", "Done")],
  ];
}

function useZettelFilter(eintraege: readonly ZettelEintrag[], resetSchluessel: string, sprache: AppSprache) {
  const [status, setStatus] = useState<ZettelFilterStatus>("alle");
  const [suche, setSuche] = useState("");
  const sucheRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setStatus("alle");
    setSuche("");
  }, [resetSchluessel]);

  const optionen = filterOptionenFuer(sprache);
  const q = normalisiere(suche.trim());
  const suchTreffer = q
    ? eintraege.filter(
        (e) =>
          enthaelt(normalisiere(e.text), q) ||
          enthaelt(normalisiere(e.hinweis ?? ""), q),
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
  // Props of `FilterLeiste` and `FilterLeerZustand`, the same on both slips.
  const leiste = {
    name: "zettel",
    optionen: optionen.map(([wert, label]) => ({ wert, label, anzahl: zaehler[wert] })),
    wahl: status,
    onWahl: setStatus,
    wahlLabel: uebersetze(sprache, "Einträge filtern", "Filter items"),
    suche,
    onSuche: setSuche,
    sucheLabel: uebersetze(sprache, "Zettel durchsuchen", "Search slip"),
    platzhalter: uebersetze(sprache, "Suchen …", "Search …"),
    sucheRef,
  };
  const leer = {
    name: "zettel",
    was: uebersetze(sprache, "Einträge", "items"),
    suche,
    filter: status === "alle" ? undefined : optionen.find(([w]) => w === status)?.[1],
    onZuruecksetzen: () => {
      setStatus("alle");
      setSuche("");
      // The button that was clicked disappears.
      sucheRef.current?.focus();
    },
  };
  return { gefiltert, aktiv, leiste, leer };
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
function wortFuer(sprache: AppSprache) {
  return sprache === "en"
    ? ({
        sitzt: "solid · I'll skip this",
        unsicher: "a while ago or with help · I'll do a quick check",
        neu: "new · I'll explain from scratch",
      } as const)
    : ({
        sitzt: "sitzt · überspringe ich",
        unsicher: "lange her oder mit Hilfe · frage ich kurz ab",
        neu: "neu · erkläre ich von Grund auf",
      } as const);
}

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
  const [sprache] = useAppSprache();
  const s = useZettel(brett);
  const [eingeklappt, setEingeklappt] = useState(false);
  const filter = useZettelFilter(
    s?.eintraege ?? [],
    `${brett ?? ""}:${s?.zettelart ?? ""}`,
    sprache,
  );
  useEffect(() => {
    setEingeklappt(false);
  }, [brett, s?.zettelart]);
  if (!brett || !s?.offen) return null;
  const wort = wortFuer(sprache);
  const titel =
    s.zettelart === "frage"
      ? uebersetze(sprache, "Deine Fragen", "Your questions")
      : uebersetze(sprache, "Vorwissen", "Prior knowledge");
  const zettelWort = uebersetze(sprache, "Zettel", "Slip");
  if (eingeklappt) {
    return (
      <button
        type="button"
        className="zettel-zu"
        style={farbe(s)}
        aria-expanded={false}
        aria-label={uebersetze(sprache, `Zettel ${titel} ausklappen`, `Expand ${titel} slip`)}
        title={uebersetze(sprache, `Zettel · ${titel} ausklappen`, `Expand ${titel} slip`)}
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
  const zeigeFilter =
    s.zettelart === "vorwissen"
      ? s.eintraege.length >= VORWISSEN_FILTER_AB
      : s.eintraege.length > 0;
  const sichtbar = zeigeFilter ? filter.gefiltert : s.eintraege;
  const hinweis =
    s.zettelart === "frage"
      ? s.eintraege.some((e) => e.kachel)
        ? uebersetze(
            sprache,
            "Antippen springt zur Antwort auf dem Whiteboard.",
            "Tap to jump to the answer on the whiteboard.",
          )
        : s.eintraege.length > 0
          ? uebersetze(
              sprache,
              "Weitere Fragen einfach sagen oder tippen. Sonst unten auf „Das waren alle“.",
              "Just say or type more questions. Otherwise click “That's all” below.",
            )
          : uebersetze(
              sprache,
              "Stell deine Fragen per Mikrofon oder Chat. Wenn du fertig bist: „Das waren alle“.",
              "Ask your questions via microphone or chat. When you're done: “That's all”.",
            )
      : uebersetze(
          sprache,
          "Tippe an, was du schon kannst — dann starten wir.",
          "Tap what you already know — then we'll start.",
        );
  return (
    <aside
      className="zettel"
      style={farbe(s)}
      aria-label={`${zettelWort}: ${titel}`}
      data-testid="zettel"
    >
      <h4>
        <span>
          {zettelWort} · {titel}
        </span>
        <span className="zettel-kopf-rechts">
          <span className="zettel-zahl">
            {abgehakt(s)} / {s.eintraege.length}
          </span>
          <button
            type="button"
            className="zettel-klappen"
            aria-label={uebersetze(sprache, "Zettel einklappen", "Collapse slip")}
            aria-expanded={true}
            title={uebersetze(sprache, "Zettel einklappen", "Collapse slip")}
            onClick={() => setEingeklappt(true)}
          >
            ›
          </button>
        </span>
      </h4>
      {zeigeFilter && <FilterLeiste {...filter.leiste} />}
      {zeigeFilter && filter.gefiltert.length === 0 ? (
        <FilterLeerZustand {...filter.leer} />
      ) : (
        <ul>
          {sichtbar.map((e) => {
            const dran = aktuell?.eintrag === e.eintrag;
            const wie =
              s.zettelart === "frage"
                ? e.abgehakt
                  ? uebersetze(sprache, "geklärt", "resolved")
                  : uebersetze(sprache, "abhaken", "check off")
                : uebersetze(
                    sprache,
                    `${wort[e.stand ?? "neu"]}, antippen zum Ändern`,
                    `${wort[e.stand ?? "neu"]}, tap to change`,
                  );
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
                    {dran && <small>{uebersetze(sprache, "wird gerade besprochen", "currently being discussed")}</small>}
                  </button>
                ) : (
                  <span className="zettel-text">
                    {e.nummer != null && <b>{e.nummer} </b>}
                    {e.text}
                    {e.stand ? (
                      <small>
                        {e.hinweis
                          ? `${e.hinweis} · ${wort[e.abgehakt ? "sitzt" : e.stand].split(" · ")[1]}`
                          : wort[e.abgehakt ? "sitzt" : e.stand]}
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
            <li className="zettel-naechste">{uebersetze(sprache, "nächste Frage …", "next question …")}</li>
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
  const [sprache] = useAppSprache();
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
    sprache,
  );

  useEffect(() => {
    setEingeklappt(false);
  }, [brettId, s?.zettelart, istDemo]);

  if (ansicht !== "tutor" || !s?.offen || s.zettelart !== "vorwissen") return null;

  const wort = wortFuer(sprache);
  const zeigeFilter = s.eintraege.length >= VORWISSEN_FILTER_AB;
  const sichtbar = zeigeFilter ? filter.gefiltert : s.eintraege;

  return (
    <section
      className={`zettel-tutor${eingeklappt ? " zu" : ""}`}
      style={farbe(s)}
      aria-label={uebersetze(sprache, "Vorwissen im Tutor", "Prior knowledge in Tutor")}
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
          {uebersetze(sprache, "Vorwissen", "Prior knowledge")}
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
          <p className="zettel-hinweis">
            {uebersetze(
              sprache,
              "Tippe an, was du schon kannst — dann starten wir.",
              "Tap what you already know — then we'll start.",
            )}
          </p>
          {zeigeFilter && <FilterLeiste {...filter.leiste} />}
          {zeigeFilter && filter.gefiltert.length === 0 ? (
            <FilterLeerZustand {...filter.leer} />
          ) : (
            <ul>
              {sichtbar.map((e) => {
                const wie = uebersetze(
                  sprache,
                  `${wort[e.stand ?? "neu"]}, antippen zum Ändern`,
                  `${wort[e.stand ?? "neu"]}, tap to change`,
                );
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
                            ? `${e.hinweis} · ${wort[e.abgehakt ? "sitzt" : e.stand].split(" · ")[1]}`
                            : wort[e.abgehakt ? "sitzt" : e.stand]}
                        </small>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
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
 *   one clear primary button („Stimmt so · Loslegen“) + quiet „Überspringen“.
 * - Question slip: collecting („Frage sagen“, „Das waren alle“, „Doch klar ›“) or discussing
 *   („Klar, abhaken“, „Noch nicht“).
 */
export function ZettelKnoepfe({ ansicht }: Plaetze["knoepfe"]) {
  const [sprache] = useAppSprache();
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
    chat.setze({ vorwissenOffen: vorwissenAktiv });
    return () => chat.setze({ vorwissenOffen: false });
  }, [vorwissenAktiv]);
  useEffect(() => {
    const aktuellerSatz = chat.zustand().satz;
    const istVorwissenSatz = aktuellerSatz === VORWISSEN_SATZ || aktuellerSatz === VORWISSEN_SATZ_EN;
    if ((!vorwissenAktiv || z.frage !== null) && istVorwissenSatz) {
      chat.setze({ satz: null });
    } else if (
      vorwissenAktiv &&
      z.frage === null &&
      (z.stand?.verlauf.length ?? 0) === 0 &&
      (aktuellerSatz === null || istVorwissenSatz)
    ) {
      chat.setze({ satz: vorwissenSatz(sprache) });
    }
  }, [vorwissenAktiv, z.frage, z.stand?.verlauf.length, sprache]);

  if (!brettId || !s?.offen) return null;
  if (s.zettelart === "vorwissen") {
    if (!vorwissenAktiv) return null;
    return (
      <>
        <button
          type="button"
          className="primaer"
          onClick={() => {
            chat.setze({ satz: null, vorwissenOffen: false });
            void freiSteuerung.frage(
              uebersetze(sprache, "Stimmt so.", "Looks right."),
              kontext(brettId),
            );
          }}
        >
          {uebersetze(sprache, "Stimmt so · Loslegen", "Looks right · Start")}
        </button>
        <button
          type="button"
          className="hans-knopf-leise"
          onClick={() => {
            chat.setze({ satz: null, vorwissenOffen: false });
            void zettelApi
              .ueberspringen(brettId)
              .then(() => planWeiter(brettId))
              .catch(() => {});
          }}
        >
          {uebersetze(sprache, "Überspringen", "Skip")}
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
                  ? uebersetze(
                      sprache,
                      `Frage ${nr} ist klar, abgehakt. Weiter mit der nächsten Frage.`,
                      `Question ${nr} is clear, checked off. On to the next question.`,
                    )
                  : uebersetze(
                      sprache,
                      `Frage ${nr} ist klar, alle Fragen abgehakt.`,
                      `Question ${nr} is clear, all questions checked off.`,
                    ),
            });
          }}
        >
          {uebersetze(sprache, "Klar, abhaken", "Got it, check off")}
        </button>
        <button
          type="button"
          onClick={() =>
            sendeAnTutor({
              aktion: "weiter",
              text: uebersetze(
                sprache,
                `Frage ${nr} ist mir noch nicht klar.`,
                `Question ${nr} is still not clear to me.`,
              ),
            })
          }
        >
          {uebersetze(sprache, "Noch nicht", "Not yet")}
        </button>
      </>
    );
  }
  return (
    <>
      <button
        type="button"
        className="primaer"
        title={uebersetze(
          sprache,
          "Frage einsprechen oder unten im Feld eintippen",
          "Speak your question or type it in the field below",
        )}
        onClick={sagen}
      >
        {uebersetze(sprache, "Frage sagen", "Ask question")}
      </button>
      {s.eintraege.length > 0 && (
        <button
          type="button"
          title={uebersetze(
            sprache,
            "Alle gesammelten Fragen jetzt nacheinander besprechen",
            "Go through all collected questions one by one now",
          )}
          onClick={() =>
            sendeAnTutor({
              aktion: "weiter",
              text: uebersetze(
                sprache,
                "Das waren alle Fragen. Lass sie uns nacheinander durchgehen.",
                "Those were all my questions. Let's go through them one by one.",
              ),
            })
          }
        >
          {uebersetze(sprache, "Das waren alle", "That's all")}
        </button>
      )}
      <button
        type="button"
        className="hans-knopf-leise"
        title={uebersetze(
          sprache,
          "Fragen-Zettel schließen und direkt weiterlernen",
          "Close question slip and keep learning",
        )}
        onClick={() => void zettelApi.schliessen(brettId).catch(() => {})}
      >
        {uebersetze(sprache, "Doch klar ›", "All clear ›")}
      </button>
    </>
  );
}

/**
 * Violet number badge and left accent bar on every answer tile of a question slip (0.8, I2;
 * entwurf/v0.8 „Fragen-Zettel“). Stays on the whiteboard after the slip closes.
 */
export function ZettelAntworten({ stand, kisten }: Plaetze["ebene"]) {
  const [sprache] = useAppSprache();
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
            title={uebersetze(sprache, `Frage ${a.nummer}: ${a.text}`, `Question ${a.nummer}: ${a.text}`)}
          >
            <span
              className="zettel-antwort-nr"
              aria-label={uebersetze(sprache, `Antwort zu Frage ${a.nummer}`, `Answer to question ${a.nummer}`)}
            >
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
  const [sprache] = useAppSprache();
  const s = useZettel(brett);
  if (!s || !s.eintraege.length || !(s.offen || fertig(s))) return null;
  const wort =
    s.zettelart === "frage"
      ? uebersetze(sprache, "Fragen", "Questions")
      : uebersetze(sprache, "Vorwissen", "Prior knowledge");
  return (
    <span className="plan-marke" style={farbe(s)} data-testid="zettel-marke">
      {uebersetze(
        sprache,
        `${wort} ${abgehakt(s)} von ${s.eintraege.length}`,
        `${wort} ${abgehakt(s)} of ${s.eintraege.length}`,
      )}
      {fertig(s) && " ✓"}
    </span>
  );
}

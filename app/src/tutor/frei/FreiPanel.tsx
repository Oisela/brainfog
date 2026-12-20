import { Fragment, useEffect, useRef, useSyncExternalStore } from "react";
import { Formeltext } from "../../markdown/Formeltext";
import { ModellZeile } from "../ModellZeile";
import { TutorAntwort } from "../TutorAntwort";
import { DiagnoseFeedback } from "../DiagnoseFeedback";
import { ErwartungsHinweis } from "../AbschlussCheck";
import { freieNachrichtId } from "../didaktikFeedback";
import { useZielOeffnen, zielKnopf, zielName } from "../../steuerung/ziel";
import { legeVor } from "../anfrage";
import type { KlickKarte, Vorhaben } from "./api";
import { BlattBereich, useFreiStand } from "./BlattBereich";
import type { FreiSteuerung } from "./steuerung";
import { istVerdeckteRunde } from "./verdeckt";
import "../tutor.css";
import "./frei.css";

/** What the tutor recommends, as a button. The core checked the target and set the level. */
export function KarteZeile({ karte }: { karte: KlickKarte }) {
  const { oeffne, fehler } = useZielOeffnen();
  const name = zielName(karte.ziel);
  return (
    <li className="klick-karte" data-testid="klick-karte">
      <span className="klick-karte-text">
        {name && (
          <span>
            <Formeltext text={name} />
          </span>
        )}
        {karte.warum && <span className="klein gedaempft">{karte.warum}</span>}
      </span>
      <button className="primaer" onClick={() => void oeffne(karte.ziel, karte.stufe)}>
        {zielKnopf(karte.ziel)}
        {karte.stufe && <span className="modus-zeichen"> {karte.stufe}</span>}
      </button>
      {fehler && (
        <span className="fehler klein" role="alert">
          {fehler}
        </span>
      )}
    </li>
  );
}

/** A write the tutor proposed: nothing has happened yet, the click decides. */
function VorhabenZeile({ v, onJa, onNein }: { v: Vorhaben; onJa: () => void; onNein: () => void }) {
  return (
    <li className="klick-karte" data-testid="vorhaben">
      <span className="klick-karte-text">
        <span>{v.titel}</span>
        <span className="klein gedaempft">{v.vorschau}</span>
      </span>
      <span className="zeile-knoepfe">
        <button className="primaer" onClick={onJa}>
          In den Eingang
        </button>
        <button onClick={onNein}>Verwerfen</button>
      </span>
    </li>
  );
}

const VORSCHLAEGE = [
  "Welche Tastenkürzel gibt es?",
  "Wie funktioniert das Wiederholen?",
  "Wie reiche ich ein Übungsblatt ein?",
];

/** The talk with the free tutor on its page; asked is in Hans' bar below (`HansLeiste`). */
export function FreiPanel({ steuerung }: { steuerung: FreiSteuerung }) {
  const z = useSyncExternalStore(steuerung.abonniere, steuerung.zustand, steuerung.zustand);
  useFreiStand(steuerung);
  const stand = z.stand;
  const bereit = !!stand?.bereit;
  const laeuft = z.frage !== null;
  const gespraech = useRef<HTMLOListElement>(null);
  const sichtbar = (stand?.verlauf ?? []).map((a, i) => ({ a, i })).filter(({ a }) => !istVerdeckteRunde(a.frage));
  const hatWas = !!stand && sichtbar.length + (laeuft ? 1 : 0) + z.karten.length + z.vorhaben.length > 0;

  // The newest answer stays in view, cards included.
  useEffect(() => {
    const ol = gespraech.current;
    if (ol) ol.scrollTop = ol.scrollHeight;
  }, [sichtbar.length, z.frage, z.live, z.karten.length, z.vorhaben.length]);

  return (
    <section className={`${bereit ? "tutor" : "tutor grau"} tutor-seite`} aria-label="Tutor frei fragen">
      {!stand && <p className="gedaempft">Tutor lädt …</p>}
      {stand && <ErwartungsHinweis />}
      {stand && !hatWas && (
        <div className="tutor-start-info" data-testid="tutor-start-info">
          <p className="gedaempft klein">
            Frag frei zum Lernstoff oder zur Bedienung der App (Tastenkürzel, Ansichten, Abläufe).
          </p>
          <div className="tutor-vorschlaege">
            {VORSCHLAEGE.map((v) => (
              <button
                key={v}
                type="button"
                className="tutor-vorschlag-chip"
                disabled={!bereit || laeuft}
                onClick={() => legeVor(v)}
              >
                {v}
              </button>
            ))}
          </div>
        </div>
      )}
      {stand && hatWas && (
        <ol className="tutor-verlauf" ref={gespraech}>
          {sichtbar.map(({ a, i }, idx) => {
            const nachrichtId = freieNachrichtId(stand.chat_id, i);
            return (
              <Fragment key={nachrichtId ?? i}>
                <li>
                  <p className="tutor-frage">{a.frage}</p>
                  <TutorAntwort text={a.antwort} />
                  {nachrichtId && (
                    <DiagnoseFeedback
                      key={nachrichtId}
                      nachrichtId={nachrichtId}
                      nachrichtText={a.antwort}
                      phase="frei"
                      modus="frei"
                    />
                  )}
                </li>
                {/* MA2: every answer names its model, also after a restart; the newest one from this run if the log has none yet. */}
                <ModellZeile meldung={stand.meldungen?.[i] ?? (idx === sichtbar.length - 1 && i === stand.verlauf.length - 1 ? z.meldung : null)} />
              </Fragment>
            );
          })}
          {laeuft && (
            <li aria-live="polite" aria-busy="true">
              <p className="tutor-frage">{z.frage}</p>
              {z.live ? <TutorAntwort text={z.live} /> : <p className="gedaempft">…</p>}
            </li>
          )}
          <Angebote steuerung={steuerung} />
        </ol>
      )}
      <BlattBereich steuerung={steuerung} />
      {stand?.verbindung && (
        <p className="gedaempft klein tutor-verbindung" data-testid="frei-verbindung">
          {stand.verbindung}
        </p>
      )}
    </section>
  );
}

/** Cards and proposals of the last answer, as items of a talk; on the page and on Hans' card. */
export function Angebote({ steuerung }: { steuerung: FreiSteuerung }) {
  const z = useSyncExternalStore(steuerung.abonniere, steuerung.zustand, steuerung.zustand);
  return (
    <>
      {z.karten.length > 0 && (
        <li>
          <ul className="klick-karten">
            {z.karten.map((k, i) => (
              <KarteZeile key={i} karte={k} />
            ))}
          </ul>
        </li>
      )}
      {z.vorhaben.length > 0 && (
        <li>
          <ul className="klick-karten">
            {z.vorhaben.map((v) => (
              <VorhabenZeile
                key={v.id}
                v={v}
                onJa={() => void steuerung.vorhabenAusfuehren(v.id)}
                onNein={() => void steuerung.vorhabenVerwerfen(v.id)}
              />
            ))}
          </ul>
        </li>
      )}
    </>
  );
}

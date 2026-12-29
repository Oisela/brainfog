import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { FachZeile } from "../api";
import { todoBisText } from "../ansichten/heute-karten";
import { Haken, Skizze } from "../design/Tinte";
import { tauriTagApi, type CheckinVorschau, type TagApi, type WocheStand } from "./api";
import { zahl } from "./PlanTutor";
import { Blatt, PunktText, restText, umschalten, Wahl, WocheBalken, fachVon } from "./teile";

const SCHRITTE = ["Überblick", "Heute wählen", "Dein Tag"] as const;

/**
 * Morning check-in (0.8.20, S1): full-page calm start to lower mental load.
 * Step 0: reassurance ("alles im Plan" or calm catch-up shift), week & deadlines, yesterday's note.
 * Step 1: pick today's items (chosen always on top, grouped by Cortex, actions at the top).
 * Step 2: clear first-step anchor ("Als Erstes") + calm day plan + "Tag starten".
 */
export function Checkin({
  datum,
  faecher,
  onFertig,
  onUeberspringen,
  api = tauriTagApi,
}: {
  datum: string;
  faecher: readonly FachZeile[];
  onFertig: () => void;
  onUeberspringen?: () => void;
  api?: TagApi;
}) {
  const [vorschau, setVorschau] = useState<CheckinVorschau | null>(null);
  const [woche, setWoche] = useState<WocheStand | null>(null);
  const [gewaehlt, setGewaehlt] = useState<string[]>([]);
  const [schritt, setSchritt] = useState(0);
  const [speichert, setSpeichert] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [versuch, setVersuch] = useState(0);
  const aktivRef = useRef(true);

  useEffect(() => {
    aktivRef.current = true;
    return () => {
      aktivRef.current = false;
    };
  }, []);

  useEffect(() => {
    let aktuell = true;
    setFehler(null);
    api.checkinVorschau().then(
      (v) => {
        if (!aktuell) return;
        setVorschau(v);
        setGewaehlt(v.vorgewaehlt.filter((id) => v.auswahl.some((p) => p.id === id)));
        setFehler(null);
      },
      (e) => aktuell && setFehler(String(e)),
    );
    // Without a plan the week simply stays out.
    api.woche().then(
      (w) => aktuell && setWoche(w),
      () => {},
    );
    return () => {
      aktuell = false;
    };
  }, [api, datum, versuch]);

  // Sort today's chosen points by Cortex so Step 2 matches Step 1's calm grouping.
  const tag = useMemo(() => {
    if (!vorschau) return [];
    const gewaehltSet = new Set(gewaehlt);
    return vorschau.auswahl
      .filter((p) => gewaehltSet.has(p.id))
      .sort((a, b) => {
        const ra = fachVon(faecher, a.fach)?.rang ?? 999;
        const rb = fachVon(faecher, b.fach)?.rang ?? 999;
        return ra - rb;
      });
  }, [vorschau, gewaehlt, faecher]);

  const fristen = useMemo(() => (vorschau ? vorschau.fristen.filter((f) => f.tage >= 0).slice(0, 4) : []), [vorschau]);
  const offeneFaecher = useMemo(() => woche?.faecher.filter((f) => f.offen_lerntage > 0) ?? [], [woche]);

  async function los() {
    if (speichert) return;
    setSpeichert(true);
    setFehler(null);
    try {
      await api.checkinAbschliessen(gewaehlt);
      if (!aktivRef.current) return;
      onFertig();
    } catch (e) {
      if (!aktivRef.current) return;
      setFehler(String(e));
      setSpeichert(false);
    }
  }

  const fehlerZeile = fehler && (
    <p className="klein fehler" role="alert">
      {fehler}
    </p>
  );
  if (!vorschau) {
    const fehlerAktionen = fehler ? (
      <>
        {onUeberspringen && (
          <button type="button" onClick={onUeberspringen}>
            Überspringen
          </button>
        )}
        <button type="button" className="primaer" onClick={() => setVersuch((n) => n + 1)}>
          Erneut versuchen
        </button>
      </>
    ) : undefined;
    return (
      <div className="tag-seite" data-testid="checkin">
        <Blatt schritt={0} von={3} schritte={SCHRITTE} aktionen={fehlerAktionen}>
          {fehlerZeile ?? <p className="gedaempft">Dein Tag wird vorbereitet …</p>}
        </Blatt>
      </div>
    );
  }

  const erster = tag[0] ?? null;
  const ersterFach = erster ? fachVon(faecher, erster.fach) : null;

  const aktionen =
    schritt === 0 ? (
      <button type="button" className="primaer" onClick={() => setSchritt(1)}>
        Weiter
      </button>
    ) : schritt === 1 ? (
      <>
        <button type="button" onClick={() => setSchritt(0)}>
          Zurück
        </button>
        <button type="button" className="primaer" onClick={() => setSchritt(2)}>
          Passt so
        </button>
      </>
    ) : (
      <>
        <button type="button" disabled={speichert} onClick={() => setSchritt(1)}>
          Zurück
        </button>
        <button type="button" disabled={speichert} onClick={() => void los()}>
          Tag starten
        </button>
      </>
    );

  return (
    <div className="tag-seite" data-testid="checkin">
      <Blatt
        schritt={schritt}
        von={3}
        schritte={SCHRITTE}
        aktionen={aktionen}
        onSchritt={(i) => !speichert && setSchritt(i)}
      >
        {schritt === 0 && (
          <div className="tag-fluss">
            <div className="tag-spalte">
              <div className="tag-kopf">
                <div>
                  <p className="klein gedaempft">{datum}</p>
                  <h1>
                    Guten <em className="titelwort">Morgen</em>
                    <span className="titelpunkt">.</span>
                  </h1>
                </div>
                <Skizze name="sonne" />
              </div>

              {/* Calm overview of what is still open this week, or reassurance when everything is done. */}
              {offeneFaecher.length > 0 ? (
                <div className="tag-plancheck">
                  <div className="tag-plancheck-kopf">
                    <span className="tag-status-punkt" aria-hidden="true" />
                    <strong>Noch offen diese Woche</strong>
                  </div>
                  <p className="klein gedaempft">
                    Diese Fächer haben diese Woche noch offene Lerntage – im nächsten Schritt wählst du aus, was heute dran ist.
                  </p>
                  <ul className="tag-schieben-liste">
                    {offeneFaecher.map((f) => {
                      const info = fachVon(faecher, f.fach);
                      return (
                        <li key={f.fach}>
                          <b className="tag-fach" style={info ? ({ color: info.farbe } as CSSProperties) : undefined}>
                            {info?.name ?? "Fach"}
                          </b>
                          <span className="klein gedaempft">{restText(f.offen_lerntage)}</span>
                          <span className="tag-pfeil" aria-hidden="true">→</span>
                          <span className="klein">diese Woche eingeplant</span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ) : (
                <div className="tag-ruhe-banner">
                  <Haken zieht />
                  <div>
                    <strong>Alles im Plan.</strong>
                    <p className="klein gedaempft">Für heute ist vorgesorgt – du musst nichts im Kopf behalten.</p>
                  </div>
                </div>
              )}

              {vorschau.notiz && (
                <div className="tag-notiz tag-notiz-karte" data-testid="checkin-notiz">
                  <span className="klein gedaempft">Gestern vorgemerkt</span>
                  <p>„{vorschau.notiz}“</p>
                </div>
              )}
            </div>

            <div className="tag-spalte">
              <div className="tag-karte">
                <div className="tag-karte-kopf">
                  <h2>Diese Woche</h2>
                  {woche && <span className="klein gedaempft">{zahl(woche.verfuegbar_lerntage)} {woche.verfuegbar_lerntage === 1 ? "Lerntag" : "Lerntage"}</span>}
                </div>
                {woche && woche.faecher.length > 0 ? (
                  <WocheBalken woche={woche} faecher={faecher} />
                ) : (
                  <p className="klein gedaempft">Für diese Woche ist noch nichts geplant.</p>
                )}
              </div>

              {fristen.length > 0 && (
                <div className="tag-karte tag-notiz">
                  <h2>Fristen im Blick</h2>
                  <ul className="tag-fristen-liste">
                    {fristen.map((f, i) => {
                      const fach = fachVon(faecher, f.fach);
                      return (
                        <li key={f.id ?? `${f.tag}-${i}`}>
                          <span className="tag-frist-datum">{todoBisText(f.tag)}</span>
                          <span>
                            {fach && (
                              <b className="tag-fach" style={{ color: fach.farbe } as CSSProperties}>
                                {fach.name}
                              </b>
                            )}
                            {f.titel}
                            {f.gesamt ? ` · ${f.fertig ?? 0} von ${f.gesamt} Aufgaben fertig` : ""}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </div>
          </div>
        )}

        {schritt === 1 && (
          <div className="tag-fluss">
            <div className="tag-kopf-kompakt">
              <h1>
                Was gehst du <em className="titelwort">heute</em> an?
              </h1>
              <p className="klein gedaempft">
                {vorschau.vorgewaehlt.length > 0
                  ? "Das hast du gestern geplant. Passt das, oder willst du tauschen?"
                  : "Wähl aus dieser Woche, was du heute angehst."}
              </p>
            </div>
            {vorschau.auswahl.length > 0 ? (
              <Wahl
                auswahl={vorschau.auswahl}
                gewaehlt={gewaehlt}
                faecher={faecher}
                onWechsel={(id) => setGewaehlt((g) => umschalten(g, id))}
              />
            ) : (
              <p className="gedaempft">Diese Woche ist nichts offen.</p>
            )}
          </div>
        )}

        {schritt === 2 && (
          <div className="tag-fluss">
            <div className="tag-spalte">
              <div className="tag-kopf">
                <div>
                  <p className="klein gedaempft">Alles im Plan · Alles andere wartet bis morgen</p>
                  <h1>
                    Dein <em className="titelwort">Tag</em>
                    <span className="titelpunkt">.</span>
                  </h1>
                </div>
                <Skizze name="heft" />
              </div>

              {erster ? (
                <div
                  className="tag-fokus-karte"
                  style={ersterFach ? ({ "--cortex": ersterFach.farbe } as CSSProperties) : undefined}
                >
                  <span className="tag-fokus-marke">Vorschlag für den Start</span>
                  <div className="tag-fokus-titel">
                    <PunktText punkt={erster} faecher={faecher} />
                  </div>
                  <p className="klein gedaempft">
                    Du kannst hier starten – oder einfach bei einem anderen Punkt.
                  </p>
                </div>
              ) : (
                <div className="tag-leer-karte">
                  <strong>Kein fester Plan für heute.</strong>
                  <p className="klein gedaempft">
                    Du kannst einfach frei starten – oder kurz 1–2 Punkte aus dieser Woche wählen, damit der Kopf frei bleibt.
                  </p>
                  {vorschau.auswahl.length > 0 && (
                    <button type="button" onClick={() => setSchritt(1)}>
                      Punkte für heute wählen
                    </button>
                  )}
                </div>
              )}

              <div className="tag-start-anker">
                <button type="button" className="primaer tag-los-knopf" disabled={speichert} onClick={() => void los()}>
                  Tag starten
                </button>
                <span className="klein gedaempft">Du kannst den Plan jederzeit anpassen.</span>
              </div>
            </div>

            {tag.length > 0 && (
              <div className="tag-spalte">
                <div className="tag-karte">
                  <div className="tag-karte-kopf">
                    <h2>Vorschlag für heute</h2>
                    <span className="klein gedaempft">
                      {tag.length} {tag.length === 1 ? "Punkt" : "Punkte"}
                    </span>
                  </div>
                  <ol className="tag-liste tag-reihum" data-testid="checkin-tag">
                    {tag.map((p, i) => {
                      const f = fachVon(faecher, p.fach);
                      return (
                        <li
                          key={p.id}
                          className={i === 0 ? "tag-erster" : undefined}
                          style={{ "--i": Math.min(i, 8), ...(f ? { "--cortex": f.farbe } : {}) } as CSSProperties}
                        >
                          <span className="tag-nr">{i + 1}</span>
                          <PunktText punkt={p} faecher={faecher} />
                        </li>
                      );
                    })}
                  </ol>
                </div>
              </div>
            )}
          </div>
        )}
        {fehlerZeile}
      </Blatt>
    </div>
  );
}

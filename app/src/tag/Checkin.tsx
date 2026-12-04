import { useEffect, useState, type CSSProperties } from "react";
import type { FachZeile } from "../api";
import { todoBisText } from "../ansichten/heute-karten";
import { Skizze } from "../design/Tinte";
import { tauriTagApi, type CheckinVorschau, type TagApi, type WocheStand } from "./api";
import { Blatt, PunktText, umschalten, Wahl, WocheBalken, fachVon } from "./teile";

/**
 * Morning check-in (0.8.20, S1; Entwurf "Check-in"): this week, deadlines and yesterday's note; then
 * what to take on today, pre-ticked with what yesterday's check-out planned; then "Dein Tag" and "Los".
 * Comes once per learning day; Home decides that from `checkin_faellig`.
 */
export function Checkin({
  datum,
  faecher,
  onFertig,
  api = tauriTagApi,
}: {
  datum: string;
  faecher: readonly FachZeile[];
  onFertig: () => void;
  api?: TagApi;
}) {
  const [vorschau, setVorschau] = useState<CheckinVorschau | null>(null);
  const [woche, setWoche] = useState<WocheStand | null>(null);
  const [gewaehlt, setGewaehlt] = useState<string[]>([]);
  const [schritt, setSchritt] = useState(0);
  const [speichert, setSpeichert] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  useEffect(() => {
    let aktuell = true;
    api.checkinVorschau().then(
      (v) => {
        if (!aktuell) return;
        setVorschau(v);
        setGewaehlt(v.vorgewaehlt.filter((id) => v.auswahl.some((p) => p.id === id)));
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
  }, [api]);

  async function los() {
    if (speichert) return;
    setSpeichert(true);
    setFehler(null);
    try {
      await api.checkinAbschliessen(gewaehlt);
      onFertig();
    } catch (e) {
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
    return (
      <div className="tag-seite" data-testid="checkin">
        {fehlerZeile ?? <p className="gedaempft">Dein Tag wird vorbereitet …</p>}
      </div>
    );
  }

  const tag = vorschau.auswahl.filter((p) => gewaehlt.includes(p.id));
  const fristen = vorschau.fristen.filter((f) => f.tage >= 0).slice(0, 3);

  return (
    <div className="tag-seite" data-testid="checkin">
      <Blatt schritt={schritt} von={3}>
        {schritt === 0 && (
          <>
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
            {woche && woche.faecher.length > 0 ? (
              <>
                <p className="klein gedaempft">Das ist diese Woche geplant.</p>
                <WocheBalken woche={woche} faecher={faecher} />
              </>
            ) : (
              <p className="klein gedaempft">Für diese Woche ist noch nichts geplant.</p>
            )}
            {fristen.length > 0 && (
              <div className="tag-notiz">
                <span className="klein gedaempft">Fristen</span>
                <ul>
                  {fristen.map((f, i) => {
                    const fach = fachVon(faecher, f.fach);
                    return (
                      <li key={f.id ?? `${f.tag}-${i}`}>
                        <b>{todoBisText(f.tag)}</b>{" "}
                        {fach && (
                          <b className="tag-fach" style={{ color: fach.farbe } as CSSProperties}>
                            {fach.name}
                          </b>
                        )}
                        {f.titel}
                        {f.gesamt ? ` · ${f.fertig ?? 0} von ${f.gesamt} Aufgaben fertig` : ""}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
            {vorschau.notiz && (
              <div className="tag-notiz" data-testid="checkin-notiz">
                <span className="klein gedaempft">Gestern vorgemerkt</span>
                <p>„{vorschau.notiz}“</p>
              </div>
            )}
            <div className="tag-fuss">
              <span />
              <button type="button" className="primaer" onClick={() => setSchritt(1)}>
                Weiter
              </button>
            </div>
          </>
        )}
        {schritt === 1 && (
          <>
            <h1>
              Was gehst du <em className="titelwort">heute</em> an?
            </h1>
            <p className="klein gedaempft">
              {vorschau.vorgewaehlt.length > 0
                ? "Das hast du gestern geplant. Passt das, oder willst du tauschen?"
                : "Wähl aus dieser Woche, was du heute angehst."}
            </p>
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
            <div className="tag-fuss">
              <button type="button" onClick={() => setSchritt(0)}>
                Zurück
              </button>
              <button type="button" className="primaer" onClick={() => setSchritt(2)}>
                Passt so
              </button>
            </div>
          </>
        )}
        {schritt === 2 && (
          <>
            <h1>
              Dein <em className="titelwort">Tag</em>
              <span className="titelpunkt">.</span>
            </h1>
            {tag.length > 0 ? (
              <ol className="tag-liste tag-reihum" data-testid="checkin-tag">
                {tag.map((p, i) => (
                  <li key={p.id} style={{ "--i": i } as CSSProperties}>
                    <span className="tag-nr">{i + 1}</span>
                    <PunktText punkt={p} faecher={faecher} />
                  </li>
                ))}
              </ol>
            ) : (
              <p className="gedaempft">Heute nichts gewählt.</p>
            )}
            <div className="tag-fuss">
              <button type="button" disabled={speichert} onClick={() => setSchritt(1)}>
                Zurück
              </button>
              <button type="button" className="primaer" disabled={speichert} onClick={() => void los()}>
                Los
              </button>
            </div>
          </>
        )}
        {fehlerZeile}
      </Blatt>
    </div>
  );
}

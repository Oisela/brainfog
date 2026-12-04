import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { FachZeile } from "../api";
import { dazugekommenEintraege } from "../ansichten/heute-karten";
import { Haken, Skizze } from "../design/Tinte";
import { FeldDiktat } from "../sprache/DiktatKnopf";
import { tauriTagApi, type CheckoutVorschau, type TagApi, type WocheStand } from "./api";
import { Blatt, PunktText, umschalten, Wahl, WocheBalken } from "./teile";

/**
 * Evening check-out "Schluss für heute" (0.8.20, S1; Entwurf "Check-out"): only what was done, ticks
 * coming one after another and the week's bar growing; then an optional note for tomorrow's check-in;
 * then tomorrow, pre-ticked with the core's suggestion. Saving puts Home to rest (`ruhe`).
 */
export function Checkout({
  datum,
  faecher,
  onFertig,
  onAbbrechen,
  api = tauriTagApi,
}: {
  datum: string;
  faecher: readonly FachZeile[];
  onFertig: () => void;
  onAbbrechen: () => void;
  api?: TagApi;
}) {
  const [vorschau, setVorschau] = useState<CheckoutVorschau | null>(null);
  const [woche, setWoche] = useState<WocheStand | null>(null);
  const [gewaehlt, setGewaehlt] = useState<string[]>([]);
  const [notiz, setNotiz] = useState("");
  const [schritt, setSchritt] = useState(0);
  const [speichert, setSpeichert] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const feld = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let aktuell = true;
    api.checkoutVorschau().then(
      (v) => {
        if (!aktuell) return;
        setVorschau(v);
        setGewaehlt(v.morgen_vorschlag.filter((id) => v.morgen_auswahl.some((p) => p.id === id)));
      },
      (e) => aktuell && setFehler(String(e)),
    );
    api.woche().then(
      (w) => aktuell && setWoche(w),
      () => {},
    );
    return () => {
      aktuell = false;
    };
  }, [api]);

  async function fertig() {
    if (speichert) return;
    setSpeichert(true);
    setFehler(null);
    try {
      await api.checkoutAbschliessen(notiz.trim() || null, gewaehlt);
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
      <div className="tag-seite" data-testid="checkout">
        {fehlerZeile ?? <p className="gedaempft">Dein Tag wird zusammengezählt …</p>}
      </div>
    );
  }

  const geschafft = [
    ...vorschau.geschafft.map((p) => ({ key: p.id, inhalt: <PunktText punkt={p} faecher={faecher} /> })),
    ...dazugekommenEintraege(vorschau.dazugekommen).map((e) => ({ key: e.text, inhalt: `${e.anzahl} ${e.text}` })),
  ];

  return (
    <div className="tag-seite" data-testid="checkout">
      <Blatt schritt={schritt} von={4}>
        {schritt === 0 && (
          <>
            <p className="klein gedaempft">{datum}, abends</p>
            <h1>
              Schau, was du <em className="titelwort">geschafft</em> hast<span className="titelpunkt">.</span>
            </h1>
            {geschafft.length > 0 ? (
              <ul className="tag-geschafft tag-reihum" data-testid="checkout-geschafft">
                {geschafft.map((g, i) => (
                  <li key={g.key} style={{ "--i": i } as CSSProperties}>
                    <Haken zieht />
                    {g.inhalt}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="gedaempft">Heute war ruhig. Morgen geht es in Ruhe weiter.</p>
            )}
            {woche && woche.faecher.length > 0 && <WocheBalken woche={woche} faecher={faecher} />}
            <div className="tag-fuss">
              <button type="button" onClick={onAbbrechen}>
                Zurück
              </button>
              <button type="button" className="primaer" onClick={() => setSchritt(1)}>
                Weiter
              </button>
            </div>
          </>
        )}
        {schritt === 1 && (
          <>
            <h1>
              Willst du dir etwas <em className="titelwort">vormerken</em>?
            </h1>
            <p className="klein gedaempft">Steht morgen früh im Check-in. Du kannst es auch leer lassen.</p>
            <div className="tag-eingabe">
              <input
                ref={feld}
                type="text"
                data-testid="checkout-notiz"
                aria-label="Für morgen vormerken"
                placeholder="Tippen oder diktieren …"
                value={notiz}
                onChange={(e) => setNotiz(e.target.value)}
              />
              <FeldDiktat feld={feld} wert={notiz} onWert={setNotiz} />
            </div>
            <div className="tag-fuss">
              <button type="button" onClick={() => setSchritt(0)}>
                Zurück
              </button>
              <button type="button" className="primaer" onClick={() => setSchritt(2)}>
                Weiter
              </button>
            </div>
          </>
        )}
        {schritt === 2 && (
          <>
            <h1>
              <em className="titelwort">Morgen</em>
              <span className="titelpunkt">.</span>
            </h1>
            {vorschau.morgen_auswahl.length > 0 ? (
              <>
                <p className="klein gedaempft">Was nimmst du dir vor?</p>
                <Wahl
                  auswahl={vorschau.morgen_auswahl}
                  gewaehlt={gewaehlt}
                  faecher={faecher}
                  onWechsel={(id) => setGewaehlt((g) => umschalten(g, id))}
                />
              </>
            ) : (
              <p className="gedaempft">Für morgen ist nichts offen.</p>
            )}
            <div className="tag-fuss">
              <button type="button" disabled={speichert} onClick={() => setSchritt(1)}>
                Zurück
              </button>
              <button type="button" className="primaer" disabled={speichert} onClick={() => void fertig()}>
                Fertig, bis morgen
              </button>
            </div>
          </>
        )}
        {fehlerZeile}
      </Blatt>
    </div>
  );
}

/** After the check-out until the next learning day: the page goes dark and still. */
export function BisMorgen() {
  return (
    <div className="tag-seite" data-testid="bis-morgen">
      <Blatt schritt={3} von={4} nacht>
        <div className="tag-ruhe">
          <Skizze name="mond" />
          <h1>
            Bis <em className="titelwort">morgen</em>
            <span className="titelpunkt">.</span>
          </h1>
          <p className="randnotiz">morgen ist geplant</p>
          <p className="klein gedaempft">Bis dahin zeigt die App nichts Fälliges mehr.</p>
        </div>
      </Blatt>
    </div>
  );
}

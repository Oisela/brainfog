import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { SymbolBild } from "../design/SymbolBild";
import { seiteFuerTaste } from "../einstellungen/seiten";
import { setzeKontext } from "../feedback/kontext";
import { SeiteBau } from "./SeiteBau";
import { SeiteEinblick } from "./SeiteEinblick";
import { SeiteFeatures } from "./SeiteFeatures";
import { SeiteFeedback } from "./SeiteFeedback";
import { SeiteIdeen } from "./SeiteIdeen";
import { SeiteNeuerungen } from "./SeiteNeuerungen";
import { BAU_SEITEN, bauSeiteAusHash, gemerkteBauSeite, merkeBauSeite, vergissBauHash, type BauSeiteId } from "./seiten";
import "../ansichten/einstellungen.css";
import "./bau.css";

function Inhalt({ seite }: { seite: BauSeiteId }) {
  if (seite === "neuerungen") return <SeiteNeuerungen />;
  if (seite === "ideen") return <SeiteIdeen />;
  if (seite === "feedback") return <SeiteFeedback />;
  if (seite === "einblick") return <SeiteEinblick />;
  if (seite === "features") return <SeiteFeatures />;
  return <SeiteBau />;
}

/** The workshop place "Bau": all about building the platform, apart from learning. */
export function Bau() {
  const [seite, setSeite] = useState<BauSeiteId>(gemerkteBauSeite);
  const knoepfe = useRef(new Map<BauSeiteId, HTMLButtonElement>());
  const aktuell = BAU_SEITEN.find((s) => s.id === seite) ?? BAU_SEITEN[0];

  useEffect(() => {
    merkeBauSeite(seite);
    // A feedback written here says which page it was about.
    setzeKontext({ ansicht: `bau/${seite}` });
  }, [seite]);
  useEffect(() => vergissBauHash, []);
  // A link that sets `#bau/<seite>` while Bau is open switches the page.
  useEffect(() => {
    function onHash() {
      const ziel = bauSeiteAusHash(location.hash);
      if (ziel) setSeite(ziel);
    }
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    const ziel = seiteFuerTaste(seite, e.key, BAU_SEITEN);
    if (!ziel) return;
    e.preventDefault();
    setSeite(ziel);
    knoepfe.current.get(ziel)?.focus();
  }

  return (
    <section className="ansicht einstellungen">
      <div className="einstellungen-raster">
        <aside className="einstellungen-index" aria-label="Seiten im Bau">
          <h1 className="einstellungen-titel">Bau</h1>
          <div role="tablist" aria-orientation="vertical" aria-label="Bau" onKeyDown={onKey}>
            {BAU_SEITEN.map((s) => (
              <button
                key={s.id}
                ref={(el) => {
                  if (el) knoepfe.current.set(s.id, el);
                  else knoepfe.current.delete(s.id);
                }}
                type="button"
                role="tab"
                id={`bau-tab-${s.id}`}
                aria-selected={s.id === seite}
                aria-controls="bau-seite"
                tabIndex={s.id === seite ? 0 : -1}
                data-testid={`bau-${s.id}`}
                onClick={() => setSeite(s.id)}
              >
                <span className={`einstellungen-symbol-huelle symbol-${s.id}`} aria-hidden="true">
                  <SymbolBild name={s.symbol} groesse={18} />
                </span>
                {s.titel}
              </button>
            ))}
          </div>
          <p className="klein gedaempft">Hier geht es um das Bauen der Plattform, nicht ums Lernen.</p>
        </aside>
        <div className="einstellungen-inhalt" role="tabpanel" id="bau-seite" aria-labelledby={`bau-tab-${seite}`} data-seite={seite}>
          <header className="einstellungen-seite-kopf">
            <h2>{aktuell.titel}</h2>
            <p className="einstellungen-untertitel">{aktuell.kurz}</p>
          </header>
          <div className="einstellungen-spalten">
            <Inhalt seite={seite} />
          </div>
        </div>
      </div>
    </section>
  );
}

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { SymbolBild } from "../design/SymbolBild";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { suchmaschineName, suchUrl, useSuchmaschine } from "../einstellungen/suchmaschine";
import { istImeKomposition } from "../layout/tastatur";
import { filtereLinks, klassifiziereWebEingabe, type VorhandenerLink } from "./webSuche";

const RAND = 8;

interface WebEingabeProps {
  links: readonly VorhandenerLink[];
  posLinks: number;
  posOben: number;
  startText?: string;
  onWaehleUrl: (url: string) => void;
  onSuche: (url: string) => void;
  onAbbrechen: () => void;
}

/** Popover input for adding a whiteboard web tile: accepts URLs, suggests existing links, or searches with the configured engine. */
export function WebEingabe({ links, posLinks, posOben, startText = "", onWaehleUrl, onSuche, onAbbrechen }: WebEingabeProps) {
  const [sprache] = useAppSprache();
  const huelle = useRef<HTMLDivElement>(null);
  const feld = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(startText);
  const [fehler, setFehler] = useState<string | null>(null);
  const [aktiv, setAktiv] = useState(-1);
  const [ort, setOrt] = useState({ links: posLinks, oben: posOben });
  const [maschine] = useSuchmaschine();

  useLayoutEffect(() => {
    const el = huelle.current;
    const p = el?.offsetParent as HTMLElement | null;
    if (!el || !p || !p.clientWidth || !p.clientHeight) {
      setOrt({ links: posLinks, oben: posOben });
      return;
    }
    const maxL = Math.max(RAND, p.clientWidth - el.offsetWidth - RAND);
    const maxO = Math.max(RAND, p.clientHeight - el.offsetHeight - RAND);
    setOrt({
      links: Math.max(RAND, Math.min(posLinks, maxL)),
      oben: Math.max(RAND, Math.min(posOben, maxO)),
    });
  }, [posLinks, posOben, text, fehler, links.length]);

  useEffect(() => {
    const daneben = (e: PointerEvent) => {
      if (!huelle.current?.contains(e.target as Node)) onAbbrechen();
    };
    document.addEventListener("pointerdown", daneben, true);
    return () => document.removeEventListener("pointerdown", daneben, true);
  }, [onAbbrechen]);

  const art = klassifiziereWebEingabe(text, sprache);
  const passend = art.art === "fehler" ? [] : filtereLinks(links, text);
  const sucheName = suchmaschineName(maschine);
  const sucheBegriff = art.art === "suche" ? art.begriff : art.art === "url" && !/:\/\//.test(text.trim()) ? text.trim() : null;
  const sucheZiel = sucheBegriff ? suchUrl(sucheBegriff, maschine) : null;
  const gesamtOptionen = passend.length + (sucheZiel ? 1 : 0);

  const bestaetige = (roh = text) => {
    if (aktiv >= 0 && aktiv < passend.length) {
      onWaehleUrl(passend[aktiv].url);
      return;
    }
    if (sucheZiel && aktiv === passend.length) {
      onSuche(sucheZiel);
      return;
    }
    const zielArt = roh === text ? art : klassifiziereWebEingabe(roh, sprache);
    if (zielArt.art === "url") {
      onWaehleUrl(zielArt.url);
    } else if (zielArt.art === "suche") {
      onSuche(suchUrl(zielArt.begriff, maschine));
    } else if (zielArt.art === "fehler") {
      setFehler(zielArt.meldung);
      feld.current?.focus();
    } else {
      onAbbrechen();
    }
  };

  const taste = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    e.stopPropagation();
    if (istImeKomposition(e)) return;
    if (e.key === "Escape") {
      e.preventDefault();
      onAbbrechen();
    } else if (e.key === "ArrowDown" && gesamtOptionen > 0) {
      e.preventDefault();
      setAktiv((i) => (i + 1) % gesamtOptionen);
    } else if (e.key === "ArrowUp" && gesamtOptionen > 0) {
      e.preventDefault();
      setAktiv((i) => (i <= 0 ? gesamtOptionen - 1 : i - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      bestaetige(e.currentTarget.value);
    }
  };

  const halt = (e: { stopPropagation: () => void }) => e.stopPropagation();

  return (
    <div
      ref={huelle}
      className="brett-web-eingabe"
      style={{ left: ort.links, top: ort.oben }}
      onPointerDown={halt}
      onClick={halt}
      onDoubleClick={halt}
      onWheel={halt}
    >
      <input
        ref={feld}
        type="text"
        className="brett-web-feld"
        aria-label={uebersetze(sprache, "Webseite / Link (URL)", "Web page / Link (URL)")}
        aria-invalid={fehler !== null}
        placeholder={uebersetze(sprache, "URL oder Suchbegriff …", "URL or search term …")}
        autoFocus
        value={text}
        onChange={(e) => {
          setText(e.currentTarget.value);
          setFehler(null);
          setAktiv(-1);
        }}
        onKeyDown={taste}
      />
      {fehler && (
        <p role="alert" className="brett-web-eingabe-fehler">
          {fehler}
        </p>
      )}
      {(passend.length > 0 || sucheZiel) && (
        <div role="listbox" aria-label={uebersetze(sprache, "Link-Vorschläge und Websuche", "Link suggestions and web search")} className="brett-web-vorschlaege">
          {passend.length > 0 && (
            <>
              <div className="brett-web-gruppe" aria-hidden="true">
                {uebersetze(sprache, "Vorhandene Links", "Existing links")}
              </div>
              {passend.map((l, i) => (
                <button
                  key={l.url}
                  type="button"
                  role="option"
                  aria-selected={aktiv === i}
                  className={`flaechen-menue-zeile brett-web-vorschlag${aktiv === i ? " aktiv" : ""}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onWaehleUrl(l.url)}
                >
                  <SymbolBild name="verbindung" groesse={16} />
                  <span className="brett-web-vorschlag-titel">{l.titel}</span>
                  <span className="brett-web-vorschlag-domain">{l.domain}</span>
                </button>
              ))}
            </>
          )}
          {sucheZiel && sucheBegriff && (
            <>
              {passend.length > 0 && <div role="separator" className="flaechen-menue-trenner" />}
              <button
                type="button"
                role="option"
                aria-selected={aktiv === passend.length}
                className={`flaechen-menue-zeile brett-web-vorschlag brett-web-suche-zeile${aktiv === passend.length ? " aktiv" : ""}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onSuche(sucheZiel)}
              >
                <SymbolBild name="oeffnen" groesse={16} />
                <span className="brett-web-vorschlag-titel">
                  {uebersetze(sprache, `Mit ${sucheName} suchen: „${sucheBegriff}“`, `Search with ${sucheName}: “${sucheBegriff}”`)}
                </span>
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

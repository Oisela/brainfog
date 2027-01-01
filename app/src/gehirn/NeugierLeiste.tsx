import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { GehirnAnsicht } from "../../../typen/GehirnAnsicht";
import type { GehirnKnoten } from "../../../typen/GehirnKnoten";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { ortVon } from "./darstellung";
import { sucheKnoten, verwandteNachbarn } from "./neugier";

export interface NeugierLeisteProps {
  daten: GehirnAnsicht;
  alle: ReadonlyMap<string, GehirnKnoten>;
  auswahl: string | null;
  verlauf: readonly string[];
  onWaehle: (id: string) => void;
  onUeberraschMich: () => void;
}

/**
 * Compact "Jump in & Curiosity" bar: instant node search, deterministic surprise-me jump,
 * 1-click neighbor chips for the selected node, and a short trail of recently visited nodes.
 */
export function NeugierLeiste({ daten, alle, auswahl, verlauf, onWaehle, onUeberraschMich }: NeugierLeisteProps) {
  const [sprache] = useAppSprache();
  const [suchtext, setSuchtext] = useState("");
  const [offen, setOffen] = useState(false);
  const [aktivIndex, setAktivIndex] = useState(0);
  const listeId = useId();
  const sucheWrap = useRef<HTMLDivElement>(null);

  const treffer = useMemo(
    () => sucheKnoten(daten.knoten, suchtext, 6, daten.faecher),
    [daten.knoten, daten.faecher, suchtext],
  );
  const nachbarn = useMemo(
    () => (auswahl ? verwandteNachbarn(auswahl, alle, daten.kanten, 6) : []),
    [auswahl, alle, daten.kanten],
  );
  const verlaufKnoten = useMemo(
    () => verlauf.map((id) => alle.get(id)).filter((k): k is GehirnKnoten => Boolean(k)),
    [verlauf, alle],
  );

  useEffect(() => {
    if (!offen) return;
    const zu = (e: PointerEvent) => {
      if (!sucheWrap.current?.contains(e.target as Node)) setOffen(false);
    };
    document.addEventListener("pointerdown", zu, true);
    return () => document.removeEventListener("pointerdown", zu, true);
  }, [offen]);

  function waehleTreffer(k: GehirnKnoten) {
    setSuchtext("");
    setOffen(false);
    setAktivIndex(0);
    onWaehle(k.id);
  }

  function onSucheTaste(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
    if (e.key === "ArrowDown" && treffer.length > 0) {
      e.preventDefault();
      setOffen(true);
      setAktivIndex((i) => (i + 1) % treffer.length);
    } else if (e.key === "ArrowUp" && treffer.length > 0) {
      e.preventDefault();
      setOffen(true);
      setAktivIndex((i) => (i - 1 + treffer.length) % treffer.length);
    } else if (e.key === "Enter" && treffer.length > 0) {
      e.preventDefault();
      waehleTreffer(treffer[Math.min(aktivIndex, treffer.length - 1)]);
    } else if (e.key === "Escape" && (offen || suchtext)) {
      e.preventDefault();
      e.stopPropagation();
      setOffen(false);
      setSuchtext("");
      setAktivIndex(0);
    }
  }

  const zeigeTreffer = offen && suchtext.trim().length > 0;
  const hatZweiteZeile = nachbarn.length > 0 || verlaufKnoten.length > 0;
  const suchPlatzhalter = uebersetze(sprache, "Reinspringen…", "Jump in…");

  return (
    <div
      className="gehirn-neugier"
      role="region"
      aria-label={uebersetze(sprache, "Reinspringen und Neugier", "Jump in and curiosity")}
      data-testid="gehirn-neugier"
    >
      <div className="gehirn-neugier-zeile">
        <div className="gehirn-neugier-suche" ref={sucheWrap}>
          <input
            type="search"
            className="gehirn-neugier-eingabe"
            value={suchtext}
            placeholder={suchPlatzhalter}
            aria-label={suchPlatzhalter}
            aria-expanded={zeigeTreffer}
            aria-controls={zeigeTreffer ? listeId : undefined}
            aria-autocomplete="list"
            data-testid="neugier-suche"
            onChange={(e) => {
              const v = e.target.value;
              setSuchtext(v);
              setOffen(v.trim().length > 0);
              setAktivIndex(0);
            }}
            onFocus={() => {
              if (suchtext.trim().length > 0) setOffen(true);
            }}
            onKeyDown={onSucheTaste}
          />
          {zeigeTreffer && (
            <div className="gehirn-neugier-treffer" id={listeId} role="listbox" data-testid="neugier-treffer">
              {treffer.length === 0 ? (
                <p className="gehirn-neugier-leer klein gedaempft">
                  {uebersetze(sprache, "Kein passender Knoten", "No matching node")}
                </p>
              ) : (
                treffer.map((k, idx) => {
                  const ort = ortVon(k, daten);
                  const aktiv = idx === Math.min(aktivIndex, treffer.length - 1);
                  return (
                    <button
                      key={k.id}
                      type="button"
                      role="option"
                      aria-selected={aktiv}
                      className={`gehirn-neugier-treffer-zeile${aktiv ? " aktiv" : ""}`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => waehleTreffer(k)}
                    >
                      <span className="gehirn-neugier-treffer-titel">{k.titel}</span>
                      {ort && <span className="gehirn-neugier-treffer-ort klein gedaempft">{ort}</span>}
                    </button>
                  );
                })
              )}
            </div>
          )}
        </div>

        <button
          type="button"
          className="gehirn-neugier-knopf"
          data-testid="neugier-ueberrasch"
          disabled={daten.knoten.length <= 1 && auswahl !== null}
          onClick={onUeberraschMich}
        >
          {uebersetze(sprache, "Überrasch mich", "Surprise me")}
        </button>
      </div>

      {hatZweiteZeile && (
        <div className="gehirn-neugier-kontext">
          {nachbarn.length > 0 && (
            <div className="gehirn-neugier-gruppe" data-testid="neugier-nachbarn">
              <span className="gehirn-neugier-etikett klein gedaempft">
                {uebersetze(sprache, "Weiterhüpfen", "Jump next")}
              </span>
              <div className="gehirn-neugier-chips">
                {nachbarn.map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    className="gehirn-neugier-chip"
                    aria-label={n.titel}
                    onClick={() => onWaehle(n.id)}
                  >
                    {n.titel}
                  </button>
                ))}
              </div>
            </div>
          )}

          {verlaufKnoten.length > 0 && (
            <nav
              className="gehirn-neugier-gruppe"
              aria-label={uebersetze(sprache, "Spur", "Trail")}
              data-testid="neugier-spur"
            >
              <span className="gehirn-neugier-etikett klein gedaempft">
                {uebersetze(sprache, "Spur", "Trail")}
              </span>
              <ol className="gehirn-neugier-spur">
                {verlaufKnoten.map((v, idx) => (
                  <li key={v.id}>
                    {idx > 0 && (
                      <span className="gehirn-neugier-trenner gedaempft" aria-hidden="true">
                        /
                      </span>
                    )}
                    <button
                      type="button"
                      className="verweis gehirn-neugier-spur-knopf"
                      aria-current={v.id === auswahl ? "location" : undefined}
                      aria-label={v.titel}
                      onClick={() => onWaehle(v.id)}
                    >
                      {v.titel}
                    </button>
                  </li>
                ))}
              </ol>
            </nav>
          )}
        </div>
      )}
    </div>
  );
}

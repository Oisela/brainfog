import { useEffect, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { SymbolBild } from "../../design/SymbolBild";
import { KontextMenue } from "../../explorer/KontextMenue";
import { Markdown } from "../../markdown/Markdown";
import { einstiegZusammenfassung, kachelPopup, leseEinstiegStand } from "./KachelPopup";
import type { BrettPopup } from "../../../../typen/BrettPopup";
import "./standard.css";

/**
 * Standard tile chrome (docs/konzepte/kachel-standard.md): kind · title on the left,
 * optional "Zurück auf Anfang", reload · big · ⋯ on the right. Max width capped by CSS (2 matrix cells).
 */
export function KachelRahmen({
  id,
  art,
  titel,
  style,
  children,
  fuss,
  laedt,
  zurueck,
  onNeu,
  onGross,
  onFrag,
  onLoeschen,
  testId,
}: {
  id?: string;
  art: string;
  titel: string;
  style?: CSSProperties;
  children: ReactNode;
  fuss?: ReactNode;
  laedt?: boolean;
  zurueck?: () => void;
  onNeu?: () => void;
  onGross?: () => void;
  onFrag?: () => void;
  onLoeschen?: () => void;
  testId?: string;
}) {
  const [menue, setMenue] = useState<{ x: number; y: number } | null>(null);
  const hatMenue = Boolean(onFrag || onLoeschen);
  useEffect(() => {
    if (!menue) return;
    const zu = () => setMenue(null);
    document.addEventListener("pointerdown", zu);
    return () => document.removeEventListener("pointerdown", zu);
  }, [menue]);

  return (
    <div
      className={id ? "brett-el kachel-std" : "kachel-std"}
      data-id={id}
      data-testid={testId}
      style={style}
      aria-busy={laedt || undefined}
      onPointerDown={id ? (e) => e.stopPropagation() : undefined}
    >
      <div className="kachel-std-kopf">
        <span className="kachel-std-titel">
          {art} · {titel}
        </span>
        {zurueck && (
          <button type="button" className="kachel-std-anfang" onClick={zurueck}>
            Zurück auf Anfang
          </button>
        )}
        {onNeu && (
          <button type="button" title="Neu laden" aria-label="Neu laden" onClick={onNeu}>
            <SymbolBild name="wiederholen" />
          </button>
        )}
        {onGross && (
          <button type="button" title="Groß" aria-label="Groß" onClick={onGross}>
            <SymbolBild name="vergroessern" />
          </button>
        )}
        {hatMenue && (
          <button
            type="button"
            title="Mehr"
            aria-label="Mehr"
            aria-haspopup="menu"
            onClick={(e) => setMenue({ x: e.clientX, y: e.clientY })}
          >
            ⋯
          </button>
        )}
      </div>
      <div className="kachel-std-inhalt">{children}</div>
      {fuss && <div className="kachel-std-fuss">{fuss}</div>}
      {laedt && <div className="kachel-std-schleier">Wird geladen …</div>}
      {menue && hatMenue && (
        <KontextMenue
          x={menue.x}
          y={menue.y}
          ariaLabel={`Menü für ${titel}`}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {onFrag && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenue(null);
                onFrag();
              }}
            >
              <SymbolBild name="tutor" /> Frag den Tutor hierzu
            </button>
          )}
          {onFrag && onLoeschen && <hr />}
          {onLoeschen && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenue(null);
                onLoeschen();
              }}
            >
              <SymbolBild name="papierkorb" /> Löschen
            </button>
          )}
        </KontextMenue>
      )}
    </div>
  );
}

/** Real-world application tile (`art: "anwendung"`, 0.9, WBB1). */
export function AnwendungKachel({
  el,
  style,
}: {
  el: { id: string; titel?: string; text: string };
  style: CSSProperties;
}) {
  return (
    <KachelRahmen id={el.id} art="Anwendung" titel={el.titel ?? "Praxisbezug"} style={style} testId="kachel-anwendung">
      <Markdown text={el.text} />
    </KachelRahmen>
  );
}

/** Compact tile copy left behind by a closed Einstieg / Abschluss pop-up (`art: "kopie"`, 0.9, WBB1). */
export function KopieKachel({
  el,
  brett = null,
  style,
}: {
  el: { id: string; popup: BrettPopup; titel?: string };
  brett?: string | null;
  style: CSSProperties;
}) {
  const istEinstieg = el.popup === "einstieg";
  const titel = el.titel ?? (istEinstieg ? "Einstieg · Kurz-Check" : "Abschluss · Gehirn-Update");
  const einstiegText = useSyncExternalStore(
    kachelPopup.abonniere,
    () => kachelPopup.ergebnis(brett),
    () => kachelPopup.ergebnis(brett),
  );

  useEffect(() => {
    if (!istEinstieg || !brett) return;
    let weg = false;
    leseEinstiegStand(brett).then(
      (s) => {
        if (weg) return;
        kachelPopup.merkeEinstieg(
          brett,
          s ? einstiegZusammenfassung(s) : "Kein Einstieg-Kurz-Check für dieses Whiteboard.",
        );
      },
      () => {},
    );
    return () => void (weg = true);
  }, [istEinstieg, brett]);

  const knopfText = istEinstieg ? "Kurz-Check öffnen" : "Auswahl öffnen";
  return (
    <KachelRahmen
      id={el.id}
      art="Kopie"
      titel={titel}
      style={style}
      testId={`kachel-kopie-${el.popup}`}
      fuss={
        <button
          type="button"
          className="primaer"
          title={knopfText}
          aria-label={knopfText}
          onClick={() => kachelPopup.oeffne(el.popup)}
        >
          {knopfText}
        </button>
      }
    >
      <p className="gedaempft klein">
        {istEinstieg ? einstiegText : "Entscheide, was du auswendig lernst, nur verstehst oder weglässt."}
      </p>
    </KachelRahmen>
  );
}

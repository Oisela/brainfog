import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { SymbolBild } from "../../design/SymbolBild";
import { uebersetze, useAppSprache } from "../../einstellungen/appSprache";
import { KontextMenue } from "../../explorer/KontextMenue";
import { Markdown } from "../../markdown/Markdown";
import { useVerlauf } from "../api";
import { einstiegAusVerlauf, einstiegZusammenfassung, kachelPopup } from "./KachelPopup";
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
  const [sprache] = useAppSprache();
  const [menue, setMenue] = useState<{ x: number; y: number } | null>(null);
  const hatMenue = Boolean(onFrag || onLoeschen);
  useEffect(() => {
    if (!menue) return;
    const zu = () => setMenue(null);
    document.addEventListener("pointerdown", zu);
    return () => document.removeEventListener("pointerdown", zu);
  }, [menue]);

  const neuLabel = uebersetze(sprache, "Neu laden", "Reload");
  const grossLabel = uebersetze(sprache, "Groß", "Expand");
  const mehrLabel = uebersetze(sprache, "Mehr", "More");

  return (
    <div
      className={id ? "brett-el kachel-std" : "kachel-std"}
      data-id={id}
      data-testid={testId}
      style={style}
      aria-busy={laedt || undefined}
      onPointerDown={
        id
          ? (e) => {
              if ((e.target as Element).closest('button, input, textarea, select, a, [role="button"]')) e.stopPropagation();
            }
          : undefined
      }
    >
      <div className="kachel-std-kopf">
        <span className="kachel-std-titel">
          {art} · {titel}
        </span>
        {zurueck && (
          <button
            type="button"
            className="kachel-std-anfang"
            title={uebersetze(sprache, "Kachel auf den Anfangszustand zurücksetzen", "Reset tile to its initial state")}
            onClick={zurueck}
          >
            {uebersetze(sprache, "Zurück auf Anfang", "Reset")}
          </button>
        )}
        {onNeu && (
          <button type="button" title={neuLabel} aria-label={neuLabel} onClick={onNeu}>
            <SymbolBild name="wiederholen" />
          </button>
        )}
        {onGross && (
          <button type="button" title={grossLabel} aria-label={grossLabel} onClick={onGross}>
            <SymbolBild name="vergroessern" />
          </button>
        )}
        {hatMenue && (
          <button
            type="button"
            title={mehrLabel}
            aria-label={mehrLabel}
            aria-haspopup="menu"
            onClick={(e) => setMenue({ x: e.clientX, y: e.clientY })}
          >
            ⋯
          </button>
        )}
      </div>
      <div className="kachel-std-inhalt">{children}</div>
      {fuss && <div className="kachel-std-fuss">{fuss}</div>}
      {laedt && <div className="kachel-std-schleier">{uebersetze(sprache, "Wird geladen …", "Loading …")}</div>}
      {menue && hatMenue && (
        <KontextMenue
          x={menue.x}
          y={menue.y}
          ariaLabel={uebersetze(sprache, `Menü für ${titel}`, `Menu for ${titel}`)}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {onFrag && (
            <button
              type="button"
              role="menuitem"
              title={uebersetze(sprache, "Eine Frage zu dieser Kachel an den Tutor stellen", "Ask the tutor a question about this tile")}
              onClick={() => {
                setMenue(null);
                onFrag();
              }}
            >
              <SymbolBild name="tutor" /> {uebersetze(sprache, "Frag den Tutor hierzu", "Ask the tutor about this")}
            </button>
          )}
          {onFrag && onLoeschen && <hr />}
          {onLoeschen && (
            <button
              type="button"
              role="menuitem"
              title={uebersetze(sprache, "Diese Kachel vom Whiteboard entfernen", "Remove this tile from the whiteboard")}
              onClick={() => {
                setMenue(null);
                onLoeschen();
              }}
            >
              <SymbolBild name="papierkorb" /> {uebersetze(sprache, "Löschen", "Delete")}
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
  const [sprache] = useAppSprache();
  return (
    <KachelRahmen
      id={el.id}
      art={uebersetze(sprache, "Anwendung", "Application")}
      titel={el.titel ?? uebersetze(sprache, "Praxisbezug", "Real-world example")}
      style={style}
      testId="kachel-anwendung"
    >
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
  const [sprache] = useAppSprache();
  const istEinstieg = el.popup === "einstieg";
  const titel =
    el.titel ??
    (istEinstieg
      ? uebersetze(sprache, "Einstieg · Kurz-Check", "Warm-up · Quick check")
      : uebersetze(sprache, "Abschluss · Gehirn-Update", "Wrap-up · Brain update"));
  const verlauf = useVerlauf(istEinstieg ? brett : null);
  const einstiegStand = istEinstieg && brett ? einstiegAusVerlauf(verlauf) : null;
  const einstiegText = !brett
    ? uebersetze(sprache, "Klick auf „Kurz-Check öffnen“, um den Einstieg zu öffnen.", 'Click "Open quick check" to open the warm-up.')
    : einstiegStand
      ? einstiegZusammenfassung(einstiegStand, sprache)
      : uebersetze(sprache, "Kein Einstieg-Kurz-Check für dieses Whiteboard.", "No warm-up quick check for this whiteboard.");

  const knopfText = istEinstieg
    ? uebersetze(sprache, "Kurz-Check öffnen", "Open quick check")
    : uebersetze(sprache, "Auswahl öffnen", "Open selection");
  return (
    <KachelRahmen
      id={el.id}
      art={uebersetze(sprache, "Kopie", "Copy")}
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
        {istEinstieg
          ? einstiegText
          : uebersetze(
              sprache,
              "Entscheide, was du auswendig lernst, nur verstehst oder weglässt.",
              "Choose what to memorize, only understand, or skip.",
            )}
      </p>
    </KachelRahmen>
  );
}

import { useRef, useState, type PointerEvent } from "react";
import type { BildVerdeckung } from "../../../typen/BildVerdeckung";
import type { VerdeckFeld } from "../../../typen/VerdeckFeld";
import { useBildUrl } from "../bild/Abbildung";
import { dateiname, istAnhangPfad } from "../bild/bild";
import { bildKlasse } from "../bild/BildDialog";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { naechsteFeldId, normiereRechteck } from "./bildVerdeckung";

interface Props {
  wert: BildVerdeckung | null;
  onAendern: (neu: BildVerdeckung | null) => void;
}

interface Zug {
  startX: number;
  startY: number;
  endeX: number;
  endeY: number;
}

/**
 * Draws and edits normalized 0..1 rectangle masks on a vault image (`anhang/...`).
 * Masks can be created by pointer drag or deleted via keyboard/click; every field edits its
 * `loesung` and optional `hinweis`.
 */
export function BildVerdeckungEditor({ wert, onAendern }: Props) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const flaeche = useRef<HTMLDivElement>(null);
  const [zug, setZug] = useState<Zug | null>(null);

  if (wert === null) {
    return (
      <div className="karte-feld">
        <span className="etikett">{t("Bild verdecken", "Image occlusion")}</span>
        <div>
          <button
            type="button"
            onClick={() => onAendern({ bild_pfad: "anhang/", felder: [] })}
          >
            {t("Bild verdecken hinzufügen", "Add image occlusion")}
          </button>
        </div>
      </div>
    );
  }

  return <AktiverEditor wert={wert} onAendern={onAendern} flaeche={flaeche} zug={zug} setZug={setZug} />;
}

function AktiverEditor({
  wert,
  onAendern,
  flaeche,
  zug,
  setZug,
}: {
  wert: BildVerdeckung;
  onAendern: (neu: BildVerdeckung | null) => void;
  flaeche: React.RefObject<HTMLDivElement | null>;
  zug: Zug | null;
  setZug: (z: Zug | null) => void;
}) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const pfad = wert.bild_pfad.trim();
  const gueltig = istAnhangPfad(pfad);
  const lage = useBildUrl(gueltig ? pfad : "");

  function punkt(e: PointerEvent<HTMLDivElement>): { x: number; y: number } | null {
    const r = flaeche.current?.getBoundingClientRect();
    if (!r || r.width <= 0 || r.height <= 0) return null;
    return {
      x: (e.clientX - r.left) / r.width,
      y: (e.clientY - r.top) / r.height,
    };
  }

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button")) return;
    const p = punkt(e);
    if (!p) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // Synthetic or unsupported pointer events may reject capture; drag still works inside the image.
    }
    setZug({ startX: p.x, startY: p.y, endeX: p.x, endeY: p.y });
  }

  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    if (!zug) return;
    const p = punkt(e);
    if (!p) return;
    setZug({ ...zug, endeX: p.x, endeY: p.y });
  }

  function onPointerUp(e: PointerEvent<HTMLDivElement>) {
    if (!zug) return;
    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture?.(e.pointerId);
      }
    } catch {
      // Ignore release errors on already-ended pointers.
    }
    const p = punkt(e);
    const endeX = p ? p.x : zug.endeX;
    const endeY = p ? p.y : zug.endeY;
    setZug(null);
    const rechteck = normiereRechteck(zug.startX, zug.startY, endeX, endeY);
    if (!rechteck) return;
    const neu: VerdeckFeld = {
      id: naechsteFeldId(wert.felder),
      ...rechteck,
      loesung: "",
    };
    onAendern({ ...wert, felder: [...wert.felder, neu] });
  }

  function onPointerCancel(e: PointerEvent<HTMLDivElement>) {
    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture?.(e.pointerId);
      }
    } catch {
      // Ignore release errors on cancelled pointers.
    }
    setZug(null);
  }

  function feldAendern(id: string, teil: Partial<VerdeckFeld>) {
    onAendern({
      ...wert,
      felder: wert.felder.map((f) => (f.id === id ? { ...f, ...teil } : f)),
    });
  }

  function feldLoeschen(id: string) {
    onAendern({
      ...wert,
      felder: wert.felder.filter((f) => f.id !== id),
    });
  }

  const vorschau = zug ? normiereRechteck(zug.startX, zug.startY, zug.endeX, zug.endeY) : null;

  return (
    <div className="karte-feld bild-verdeckung-editor" data-testid="bild-verdeckung-editor">
      <div className="bild-verdeckung-editor-kopf">
        <span className="etikett">{t("Bild verdecken", "Image occlusion")}</span>
        <button type="button" className="verweis klein" onClick={() => onAendern(null)}>
          {t("Entfernen", "Remove")}
        </button>
      </div>

      <input
        type="text"
        aria-label={t("Bildpfad im Vault", "Image path in vault")}
        placeholder="anhang/optik/linse.png"
        value={wert.bild_pfad}
        onChange={(e) => onAendern({ ...wert, bild_pfad: e.target.value })}
      />

      {!gueltig ? (
        <p className="gedaempft klein">
          {t(
            "Pfad unter anhang/ mit Bildendung (png, jpg, webp, svg) angeben.",
            "Enter a path under anhang/ with an image extension (png, jpg, webp, svg).",
          )}
        </p>
      ) : lage.art === "da" ? (
        <>
          <p className="gedaempft klein">
            {t("Auf dem Bild ziehen, um eine neue Maske aufzuziehen.", "Drag on the image to draw a new mask.")}
          </p>
          <div
            ref={flaeche}
            className="bild-verdeckung-flaeche ist-editor"
            data-testid="bild-verdeckung-editor-flaeche"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerCancel}
          >
            <img
              className={`bild-verdeckung-bild ${bildKlasse(pfad)}`}
              src={lage.url}
              alt={t(`Vorschau: ${dateiname(pfad)}`, `Preview: ${dateiname(pfad)}`)}
              draggable={false}
            />
            {wert.felder.map((f, i) => (
              <div
                key={f.id}
                className="bild-verdeckung-maske maske-editor"
                data-testid={`editor-maske-${f.id}`}
                style={{
                  left: `${f.x * 100}%`,
                  top: `${f.y * 100}%`,
                  width: `${f.breite * 100}%`,
                  height: `${f.hoehe * 100}%`,
                }}
              >
                <span className="bild-verdeckung-zeichen" aria-hidden="true">
                  {i + 1}
                </span>
                <button
                  type="button"
                  className="bild-verdeckung-loeschen"
                  aria-label={t(`Maske ${f.id} löschen`, `Delete mask ${f.id}`)}
                  onClick={() => feldLoeschen(f.id)}
                >
                  ×
                </button>
              </div>
            ))}
            {vorschau && (
              <div
                className="bild-verdeckung-maske maske-vorschau"
                data-testid="maske-vorschau"
                style={{
                  left: `${vorschau.x * 100}%`,
                  top: `${vorschau.y * 100}%`,
                  width: `${vorschau.breite * 100}%`,
                  height: `${vorschau.hoehe * 100}%`,
                }}
              />
            )}
          </div>
        </>
      ) : lage.art === "laedt" ? (
        <div className="abbildung-platz gedaempft">{t("Bild lädt …", "Loading image …")}</div>
      ) : (
        <div className="abbildung-platz abbildung-fehlt gedaempft">
          {t("Bild fehlt:", "Missing image:")} <code>{dateiname(pfad)}</code>
        </div>
      )}

      {wert.felder.length > 0 && (
        <ul className="bild-verdeckung-feldliste">
          {wert.felder.map((f, i) => (
            <li key={f.id}>
              <span className="bild-verdeckung-nr">{i + 1}</span>
              <input
                type="text"
                aria-label={t(`Lösung für Feld ${i + 1}`, `Solution for field ${i + 1}`)}
                placeholder={t("Lösung", "Solution")}
                value={f.loesung}
                onChange={(e) => feldAendern(f.id, { loesung: e.target.value })}
              />
              <input
                type="text"
                aria-label={t(`Hinweis für Feld ${i + 1}`, `Hint for field ${i + 1}`)}
                placeholder={t("Hinweis (optional)", "Hint (optional)")}
                value={f.hinweis ?? ""}
                onChange={(e) => {
                  const text = e.target.value;
                  feldAendern(f.id, text ? { hinweis: text } : { hinweis: undefined });
                }}
              />
              <button
                type="button"
                className="verweis klein"
                aria-label={t(`Feld ${i + 1} löschen`, `Delete field ${i + 1}`)}
                onClick={() => feldLoeschen(f.id)}
              >
                {t("Löschen", "Delete")}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

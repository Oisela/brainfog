import { useLayoutEffect } from "react";
import type { UndoInfo as DateiEditUndoInfo } from "../../../typen/DateiEditUndoInfo";
import { zeigtImEditor } from "./dateiEdit";

/**
 * 1-click undo bar shown directly in the editor after the tutor edited a file (#2738), or in the
 * tutor window (`imFenster`) while no editor shows it (#2821).
 */
export function TutorEditLeiste({
  info,
  laeuft = false,
  fehler = null,
  imFenster = false,
  onRueckgaengig,
  onBehalten,
}: {
  info: Pick<DateiEditUndoInfo, "token" | "zusammenfassung" | "neu_angelegt">;
  laeuft?: boolean;
  fehler?: string | null;
  imFenster?: boolean;
  onRueckgaengig: () => void;
  onBehalten: () => void;
}) {
  // Before paint, so both bars never flash up together.
  useLayoutEffect(() => (imFenster ? undefined : zeigtImEditor(info.token)), [imFenster, info.token]);
  return (
    <div className="tutor-edit-leiste" role="status" aria-live="polite" data-testid="tutor-edit-leiste">
      <div className="tutor-edit-leiste-text">
        <strong className="tutor-edit-leiste-titel">Vom Tutor bearbeitet</strong>
        {info.zusammenfassung && (
          <span className="tutor-edit-leiste-beschreibung">{info.zusammenfassung}</span>
        )}
        {fehler && (
          <span className="tutor-edit-leiste-fehler" role="alert">
            {fehler}
          </span>
        )}
      </div>
      <div className="tutor-edit-leiste-aktionen">
        <button
          type="button"
          className="klein tutor-edit-leiste-undo"
          data-testid="tutor-edit-undo"
          disabled={laeuft}
          title={
            info.neu_angelegt
              ? "Neu angelegte Datei wieder entfernen"
              : "Änderung des Tutors mit 1 Klick rückgängig machen"
          }
          aria-label="Änderung des Tutors rückgängig machen"
          onClick={onRueckgaengig}
        >
          {laeuft ? "Stelle wieder her …" : "Rückgängig"}
        </button>
        <button
          type="button"
          className="klein tutor-edit-leiste-behalten"
          data-testid="tutor-edit-behalten"
          disabled={laeuft}
          title="Änderung des Tutors behalten und Hinweis schließen"
          aria-label="Änderung des Tutors behalten"
          onClick={onBehalten}
        >
          Behalten
        </button>
      </div>
    </div>
  );
}

import type { JetztSchritt } from "../api";
import { Formeltext } from "../markdown/Formeltext";
import type { SteuerZiel } from "../steuerung/api";
import { useZielOeffnen, zielKnopf, zielName } from "../steuerung/ziel";

/**
 * What is next in this subject, in one line. The core picks it from the logs and gives one reason;
 * every other way through the subject stays free. Targets within the subject stay in the view.
 */
export function JetztZeile({
  schritt,
  onImFach,
}: {
  schritt: JetztSchritt | null;
  onImFach: (ziel: Extract<SteuerZiel, { art: "blatt" | "probe" }>) => void;
}) {
  const { oeffne, fehler } = useZielOeffnen();
  if (!schritt) return null;
  const { ziel, grund } = schritt;
  return (
    <div className="jetzt-zeile" data-testid="jetzt">
      <button
        className="primaer"
        data-testid="jetzt-knopf"
        onClick={() => (ziel.art === "blatt" || ziel.art === "probe" ? onImFach(ziel) : void oeffne(ziel))}
      >
        {zielKnopf(ziel)}
      </button>
      <span className="jetzt-text">
        {zielName(ziel) && (
          <span className="jetzt-name">
            <Formeltext text={zielName(ziel) ?? ""} />
          </span>
        )}
        {grund && <span className="klein gedaempft">{grund}</span>}
      </span>
      {fehler && (
        <span className="fehler klein" role="alert">
          {fehler}
        </span>
      )}
    </div>
  );
}

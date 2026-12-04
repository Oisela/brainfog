import { useEffect, useState } from "react";
import { kiProbeErzeugen, kiProbeStand, type KiProbeStand } from "../api";
import { kostenText, parseLimit, punkteText } from "./pruefungen-darstellung";

/**
 * The button that spends money, so it asks first: the mix and the cost are on the table before
 * anything goes out. Without a key the button is not there at all; the shell never hands the key
 * to this view, it only answers whether the call can happen.
 */
export function KiProbeErzeugen({
  fachId,
  version,
  onFertig,
}: {
  fachId: string;
  version: number;
  onFertig: () => void;
}) {
  const [stand, setStand] = useState<KiProbeStand | null>(null);
  const [offen, setOffen] = useState(false);
  const [dauer, setDauer] = useState("");
  const [laeuft, setLaeuft] = useState(false);
  const [meldung, setMeldung] = useState<string | null>(null);
  const [fertig, setFertig] = useState<string | null>(null);

  useEffect(() => {
    let lebt = true;
    kiProbeStand(fachId, parseLimit(dauer) ?? undefined).then(
      (s) => lebt && setStand(s),
      () => lebt && setStand(null),
    );
    return () => {
      lebt = false;
    };
  }, [fachId, version, dauer, fertig]);

  if (!stand?.key_da || !stand.plan) return null;

  async function erzeugen() {
    setLaeuft(true);
    setMeldung(null);
    setFertig(null);
    try {
      const e = await kiProbeErzeugen(fachId, parseLimit(dauer) ?? undefined);
      setOffen(false);
      setFertig(`${e.titel} ist da. Sie bleibt ungeprüft, bis du sie bestätigst.`);
      onFertig();
    } catch (e) {
      setMeldung(String(e));
    } finally {
      setLaeuft(false);
    }
  }

  if (!stand.bereit) return <p className="gedaempft klein">{stand.grund}</p>;

  return (
    <div className="stapel">
      {fertig && <p className="gedaempft klein">{fertig}</p>}
      {!offen ? (
        <button className="mit-symbol" onClick={() => setOffen(true)}>
          Probeprüfung erzeugen
        </button>
      ) : (
        <div className="ki-kasten stapel">
          <p className="klein">
            {stand.plan.dauer_min} Minuten, {punkteText(stand.plan.max)}, gemischt aus deinen Altprüfungen und Übungen:
          </p>
          <ul className="ki-plan">
            {stand.plan.themen.map((t) => (
              <li key={t.thema}>
                <span>{t.titel}</span>
                <span className="gedaempft klein">
                  {punkteText(t.punkte)} · {t.grund}
                </span>
              </li>
            ))}
          </ul>
          <label className="limit">
            <span>Dauer in Minuten</span>
            <input
              inputMode="numeric"
              size={5}
              value={dauer}
              placeholder={String(stand.plan.dauer_min)}
              onChange={(e) => setDauer(e.target.value)}
            />
          </label>
          <p className="klein">Kostet {stand.kosten_usd !== null && kostenText(stand.kosten_usd)} von deinem KI-Budget.</p>
          <div className="ki-aktionen">
            <button className="primaer" disabled={laeuft} onClick={() => void erzeugen()}>
              {laeuft ? "Wird geschrieben, das dauert ein bis zwei Minuten" : "Jetzt erzeugen"}
            </button>
            <button disabled={laeuft} onClick={() => setOffen(false)}>
              Abbrechen
            </button>
          </div>
        </div>
      )}
      {meldung && <p className="fehler">{meldung}</p>}
    </div>
  );
}

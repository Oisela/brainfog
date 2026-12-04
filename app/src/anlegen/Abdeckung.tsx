import { useEffect, useState } from "react";
import { abdeckung, type Abdeckung as Daten } from "./api";
import "./anlegen.css";

function Liste({ titel, zeilen }: { titel: string; zeilen: readonly string[] }) {
  return (
    <div className="bestand-spalte">
      <span className="etikett">{titel}</span>
      {zeilen.length > 0 ? (
        <ul className="liste-schlicht">
          {zeilen.map((z, i) => (
            <li key={i}>{z}</li>
          ))}
        </ul>
      ) : (
        <p className="gedaempft klein">Nichts.</p>
      )}
    </div>
  );
}

const themen = (t: readonly { titel: string }[]) =>
  t.length > 0 ? ` (${t.map((x) => x.titel).join(", ")})` : " (ohne Thema)";

/** What the script and past exams ask that no learning path covers, and the paths that stand alone. */
export function Abdeckung({
  fachId,
  lies = abdeckung,
}: {
  fachId: string;
  lies?: (fachId: string) => Promise<Daten>;
}) {
  const [a, setA] = useState<Daten | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);

  useEffect(() => {
    let aktuell = true;
    lies(fachId).then(
      (d) => aktuell && setA(d),
      (e) => aktuell && setFehler(String(e)),
    );
    return () => {
      aktuell = false;
    };
  }, [lies, fachId]);

  if (fehler) return <p className="fehler klein">{fehler}</p>;
  if (!a) return <p className="gedaempft klein">Die Abdeckung wird gerechnet …</p>;
  if (a.abschnitte.length === 0 && a.teilaufgaben.length === 0) {
    return <p className="gedaempft klein">Ohne Leseplan und Altprüfung gibt es nichts zu vergleichen.</p>;
  }
  const abschnitte = a.abschnitte.filter((x) => x.lernpfade.length === 0);
  const pruefTeile = a.teilaufgaben.filter((x) => !x.uebung);
  const uebungTeile = a.teilaufgaben.filter((x) => x.uebung);
  const pruefOffen = pruefTeile.filter((x) => x.lernpfade.length === 0);
  const uebungOffen = uebungTeile.filter((x) => x.lernpfade.length === 0);
  const fehlt = [
    ...abschnitte.map((x) => `Skript ${x.nr}: ${x.titel}${themen(x.themen)}`),
    ...a.teilaufgaben
      .filter((x) => x.lernpfade.length === 0)
      .map(
        (x) =>
          `${x.uebung ? "Übung: " : ""}${x.pruefung_titel}, ${x.nr}${x.titel ? `: ${x.titel}` : ""}${themen(x.themen)}`,
      ),
  ];
  return (
    <div className="bestand" data-testid="abdeckung">
      <p className="klein">
        {a.abschnitte.length > 0 &&
          `Skript: ${a.abschnitte.length - abschnitte.length} von ${a.abschnitte.length} Abschnitten abgedeckt. `}
        {pruefTeile.length > 0 &&
          `Altprüfungen: ${pruefTeile.length - pruefOffen.length} von ${pruefTeile.length} Teilaufgaben abgedeckt. `}
        {uebungTeile.length > 0 &&
          `Übungen: ${uebungTeile.length - uebungOffen.length} von ${uebungTeile.length} Teilaufgaben abgedeckt.`}
      </p>
      <div className="bestand-spalten">
        <Liste titel="Fehlt in den Lernpfaden" zeilen={fehlt} />
        <Liste titel="Nur in Lernpfaden" zeilen={a.nur_lernpfad.map((l) => l.titel)} />
      </div>
    </div>
  );
}

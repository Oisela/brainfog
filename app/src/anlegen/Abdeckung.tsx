import { useEffect, useState } from "react";
import { uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { abdeckung, type Abdeckung as Daten } from "./api";
import "./anlegen.css";

function Liste({ titel, zeilen, leerText }: { titel: string; zeilen: readonly string[]; leerText: string }) {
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
        <p className="gedaempft klein">{leerText}</p>
      )}
    </div>
  );
}

const themen = (t: readonly { titel: string }[], sprache: AppSprache) =>
  t.length > 0
    ? ` (${t.map((x) => x.titel).join(", ")})`
    : uebersetze(sprache, " (ohne Thema)", " (no topic)");

/** What the script and past exams ask that no learning path covers, and the paths that stand alone. */
export function Abdeckung({
  fachId,
  lies = abdeckung,
}: {
  fachId: string;
  lies?: (fachId: string) => Promise<Daten>;
}) {
  const [sprache] = useAppSprache();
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
  if (!a) {
    return (
      <p className="gedaempft klein">
        {uebersetze(sprache, "Die Abdeckung wird gerechnet …", "Calculating coverage …")}
      </p>
    );
  }
  if (a.abschnitte.length === 0 && a.teilaufgaben.length === 0) {
    return (
      <p className="gedaempft klein">
        {uebersetze(
          sprache,
          "Ohne Leseplan und Altprüfung gibt es nichts zu vergleichen.",
          "Without a reading plan or past exam there is nothing to compare.",
        )}
      </p>
    );
  }
  const abschnitte = a.abschnitte.filter((x) => x.lernpfade.length === 0);
  const pruefTeile = a.teilaufgaben.filter((x) => !x.uebung);
  const uebungTeile = a.teilaufgaben.filter((x) => x.uebung);
  const pruefOffen = pruefTeile.filter((x) => x.lernpfade.length === 0);
  const uebungOffen = uebungTeile.filter((x) => x.lernpfade.length === 0);
  const fehlt = [
    ...abschnitte.map(
      (x) =>
        `${uebersetze(sprache, "Skript", "Script")} ${x.nr}: ${x.titel}${themen(x.themen, sprache)}`,
    ),
    ...a.teilaufgaben
      .filter((x) => x.lernpfade.length === 0)
      .map(
        (x) =>
          `${x.uebung ? uebersetze(sprache, "Übung: ", "Exercise: ") : ""}${x.pruefung_titel}, ${x.nr}${x.titel ? `: ${x.titel}` : ""}${themen(x.themen, sprache)}`,
      ),
  ];
  const leerText = uebersetze(sprache, "Nichts.", "None.");
  return (
    <div className="bestand" data-testid="abdeckung">
      <p className="klein">
        {a.abschnitte.length > 0 &&
          uebersetze(
            sprache,
            `Skript: ${a.abschnitte.length - abschnitte.length} von ${a.abschnitte.length} Abschnitten abgedeckt. `,
            `Script: ${a.abschnitte.length - abschnitte.length} of ${a.abschnitte.length} sections covered. `,
          )}
        {pruefTeile.length > 0 &&
          uebersetze(
            sprache,
            `Altprüfungen: ${pruefTeile.length - pruefOffen.length} von ${pruefTeile.length} Teilaufgaben abgedeckt. `,
            `Past exams: ${pruefTeile.length - pruefOffen.length} of ${pruefTeile.length} subtasks covered. `,
          )}
        {uebungTeile.length > 0 &&
          uebersetze(
            sprache,
            `Übungen: ${uebungTeile.length - uebungOffen.length} von ${uebungTeile.length} Teilaufgaben abgedeckt.`,
            `Exercises: ${uebungTeile.length - uebungOffen.length} of ${uebungTeile.length} subtasks covered.`,
          )}
      </p>
      <div className="bestand-spalten">
        <Liste
          titel={uebersetze(sprache, "Fehlt in den Lernpfaden", "Missing from learning paths")}
          zeilen={fehlt}
          leerText={leerText}
        />
        <Liste
          titel={uebersetze(sprache, "Nur in Lernpfaden", "Only in learning paths")}
          zeilen={a.nur_lernpfad.map((l) => l.titel)}
          leerText={leerText}
        />
      </div>
    </div>
  );
}

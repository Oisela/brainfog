import { useEffect, useState } from "react";
import { abgabenNah, type AbgabeNah } from "../api";
import { useNavigation } from "../layout/navigation";
import { Formeltext } from "../markdown/Formeltext";
import { useVault } from "../vault";
import { fristWort } from "./blatt-darstellung";

/** A deadline in the next three days, as a calm line on "Heute". Nothing without one. */
export function AbgabeZeile() {
  const { vault } = useVault();
  const { oeffneFach } = useNavigation();
  const [abgaben, setAbgaben] = useState<AbgabeNah[]>([]);

  useEffect(() => {
    let aktuell = true;
    // A convenience: if it cannot be read, "Heute" still works.
    abgabenNah().then(
      (a) => aktuell && setAbgaben(a),
      () => {},
    );
    return () => {
      aktuell = false;
    };
  }, [vault.root]);

  return (
    <>
      {abgaben.map((a) => (
        <p key={a.blatt} className="ueben-zeile klein" data-testid="abgabe-zeile">
          <button className="verweis" onClick={() => oeffneFach({ fach: a.fach, reiter: "aufgaben", blatt: a.blatt })}>
            Abgabe {fristWort(a.frist.tage)} · <Formeltext text={a.titel} />
          </button>
          <span className="gedaempft">
            {" "}
            {a.fach_titel}, {a.offen} offen
          </span>
        </p>
      ))}
    </>
  );
}

import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import type { KartenKette } from "../../../typen/KartenKette";
import type { KettenSchritt } from "../../../typen/KettenSchritt";
import type { ThemaZeile } from "../api";
import { Schalter } from "../design/Schalter";
import { Markdown } from "../markdown/Markdown";
import { themaNummer } from "./faecher-darstellung";

export const PRUEFUNGSMIX_SCHALTER_TEXT = "Prüfungsmix ohne Themenhinweis";
const STANDARD_LEITFRAGE = "Welche Methode und warum?";

type ThemaKurz = Pick<ThemaZeile, "id" | "titel" | "kapitel" | "kapitel_titel" | "nr">;
type LadenFn = (fach: string, ausgang: string | null) => Promise<KartenKette>;

type Lage =
  | { art: "laedt" }
  | { art: "fehler"; text: string }
  | { art: "bereit"; kette: KartenKette };

const standardLaden: LadenFn = (fach, ausgang) =>
  invoke<KartenKette>("steuerung_pruefungsmix", { fach, ausgang });

function themaAnzeige(schritt: KettenSchritt, themen: readonly ThemaKurz[]): string | null {
  const id =
    schritt.art === "formel"
      ? schritt.karte.thema
      : schritt.art === "ansatz"
        ? schritt.aufgabe.thema
        : schritt.variante.thema;
  if (!id) return null;
  const t = themen.find((x) => x.id === id);
  if (!t) return null;
  const kapitel = t.kapitel !== null ? (t.kapitel_titel ?? `Kapitel ${t.kapitel}`) : null;
  const nrTitel = `${themaNummer(t)} ${t.titel}`.trim();
  return kapitel && kapitel !== t.titel ? `${kapitel} · ${nrTitel}` : nrTitel;
}

export function PruefungsmixSchalter({
  an,
  onWechsel,
}: {
  an: boolean;
  onWechsel: (an: boolean) => void;
}) {
  return (
    <Schalter an={an} onWechsel={onWechsel}>
      {PRUEFUNGSMIX_SCHALTER_TEXT}
    </Schalter>
  );
}

/** Active exam-mix round: hides topic and chapter names until the learner reveals the answer. */
export function PruefungsmixAnsicht({
  fachId,
  themen = [],
  laden = standardLaden,
  primaer = false,
}: {
  fachId: string | null;
  themen?: readonly ThemaKurz[];
  laden?: LadenFn;
  /** Set true only when this view owns the page's sole primary action (D20). */
  primaer?: boolean;
}) {
  const [lage, setLage] = useState<Lage>({ art: "laedt" });
  const [zeigeLaedt, setZeigeLaedt] = useState(false);
  const [index, setIndex] = useState(0);
  const [aufgedeckt, setAufgedeckt] = useState(false);
  const [fertig, setFertig] = useState(false);

  useEffect(() => {
    setIndex(0);
    setAufgedeckt(false);
    setFertig(false);
    if (!fachId) return;
    let aktiv = true;
    setLage({ art: "laedt" });
    setZeigeLaedt(false);
    const timer = setTimeout(() => {
      if (aktiv) setZeigeLaedt(true);
    }, 200);
    laden(fachId, null).then(
      (kette) => {
        if (!aktiv) return;
        clearTimeout(timer);
        setLage({ art: "bereit", kette });
      },
      (e) => {
        if (!aktiv) return;
        clearTimeout(timer);
        setLage({ art: "fehler", text: String(e) });
      },
    );
    return () => {
      aktiv = false;
      clearTimeout(timer);
    };
  }, [fachId, laden]);

  if (!fachId) {
    return (
      <p className="klein gedaempft" data-testid="pruefungsmix-fach-fehlt">
        Wähle oben zuerst ein Fach für den Prüfungsmix.
      </p>
    );
  }
  if (lage.art === "laedt") {
    return zeigeLaedt ? <p className="klein gedaempft">Prüfungsmix wird zusammengestellt …</p> : null;
  }
  if (lage.art === "fehler") {
    return (
      <p className="klein fehler" role="alert">
        Der Prüfungsmix konnte nicht geladen werden: {lage.text}
      </p>
    );
  }

  const { kette } = lage;
  if (kette.schritte.length === 0) {
    return (
      <p className="klein gedaempft" data-testid="pruefungsmix-leer">
        Keine verwechselbaren Themen mit gelerntem Stand gefunden. Lerne zuerst mindestens zwei
        verwechselbare Themen einzeln.
      </p>
    );
  }

  const knopfKlasse = primaer ? "primaer" : undefined;

  if (fertig) {
    return (
      <section className="karte stapel" aria-label="Prüfungsmix">
        <p className="etikett">Runde fertig</p>
        <p className="klein gedaempft">
          Du hast alle {kette.schritte.length} gemischten Schritte aufgedeckt.
        </p>
        <div className="zeile">
          <button
            type="button"
            className={knopfKlasse}
            onClick={() => {
              setIndex(0);
              setAufgedeckt(false);
              setFertig(false);
            }}
          >
            Nochmal
          </button>
        </div>
      </section>
    );
  }

  const schritt = kette.schritte[index] ?? kette.schritte[0];
  const themaText = themaAnzeige(schritt, themen);
  const leitfrage = kette.leitfrage ?? STANDARD_LEITFRAGE;
  const letzter = index + 1 >= kette.schritte.length;

  return (
    <section className="karte stapel" aria-label="Prüfungsmix" data-testid="pruefungsmix-karte">
      <p className="klein gedaempft">
        Schritt {index + 1} von {kette.schritte.length}
      </p>
      {!aufgedeckt && (
        <p className="etikett" data-testid="pruefungsmix-leitfrage">
          {leitfrage}
        </p>
      )}
      {schritt.art === "formel" && (
        <>
          <Markdown text={schritt.karte.frage} />
          {schritt.karte.luecke && <Markdown text={schritt.karte.luecke} />}
        </>
      )}
      {schritt.art === "ansatz" && (
        <>
          <p>{schritt.aufgabe.titel}</p>
          {schritt.aufgabe.text && <Markdown text={schritt.aufgabe.text} />}
        </>
      )}
      {schritt.art === "variante" && <Markdown text={schritt.variante.frage} />}

      {!aufgedeckt ? (
        <div className="zeile">
          <button type="button" className={knopfKlasse} onClick={() => setAufgedeckt(true)}>
            Antwort zeigen
          </button>
        </div>
      ) : (
        <div className="stapel" data-testid="pruefungsmix-antwort">
          {themaText && (
            <p className="klein gedaempft" data-testid="pruefungsmix-thema">
              Thema: {themaText}
            </p>
          )}
          {schritt.art === "formel" && (
            <>
              <Markdown text={schritt.karte.antwort} />
              {schritt.karte.gueltig_wenn && (
                <p className="klein gedaempft">Gilt, wenn: {schritt.karte.gueltig_wenn}</p>
              )}
              {schritt.karte.grenzfaelle.length > 0 && (
                <Markdown text={schritt.karte.grenzfaelle.map((g) => `- ${g}`).join("\n")} />
              )}
              {schritt.karte.fallen.length > 0 && (
                <Markdown text={schritt.karte.fallen.map((f) => `- ${f}`).join("\n")} />
              )}
            </>
          )}
          {schritt.art === "ansatz" && (
            <p className="klein gedaempft">
              {schritt.aufgabe.ganz
                ? "Alte Aufgabe ganz durchrechnen."
                : "Nur den Ansatz der alten Aufgabe formulieren."}
            </p>
          )}
          {schritt.art === "variante" && (
            <>
              <Markdown text={schritt.variante.ansatz} />
              {schritt.variante.loesung && <Markdown text={schritt.variante.loesung} />}
            </>
          )}
          <div className="zeile">
            <button
              type="button"
              className={knopfKlasse}
              onClick={() => {
                if (letzter) {
                  setFertig(true);
                } else {
                  setIndex((i) => i + 1);
                  setAufgedeckt(false);
                }
              }}
            >
              {letzter ? "Runde beenden" : "Nächster Schritt"}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

/** Combined switch and active exam-mix view for subject practice (`Aufgaben`). */
export function Pruefungsmix({
  fachId,
  themen = [],
  laden = standardLaden,
  primaer = false,
}: {
  fachId: string | null;
  themen?: readonly ThemaKurz[];
  laden?: LadenFn;
  primaer?: boolean;
}) {
  const [an, setAn] = useState(false);
  return (
    <div className="stapel" data-testid="pruefungsmix">
      <PruefungsmixSchalter an={an} onWechsel={setAn} />
      {an && <PruefungsmixAnsicht fachId={fachId} themen={themen} laden={laden} primaer={primaer} />}
    </div>
  );
}

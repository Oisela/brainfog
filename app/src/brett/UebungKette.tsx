import { useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Text } from "./karten";
import { Markdown } from "../markdown/Markdown";
import { KettenZeichen } from "./KettenZeichen";
import { aenderungLabel, aktuellerSchritt, ketteStore, schrittId, useKette } from "./uebung-kette";
import type { Plaetze } from "../design/steckplatz";
import { fokussiereTutorFeld } from "../tutor/anfrage";
import { freiSteuerung } from "../tutor/frei/steuerung";
import type { KettenSchritt } from "../../../typen/KettenSchritt";
import "./uebung-kette.css";

const SCHRITT_FARBE: Record<KettenSchritt["art"], [string, string]> = {
  formel: ["--farbe-formel", "--farbe-formel-soft"],
  ansatz: ["--farbe-aufgabe", "--farbe-aufgabe-soft"],
  variante: ["--farbe-skript", "--farbe-skript-soft"],
};

/**
 * The card-chain round on the whiteboard (0.8.5, A2; entwurf/v0.8/ablaeufe "Karten-Kette",
 * test points 4, 6, 7): three signs top right; the tutor asks each step and judges it, judged
 * formulas and the start stay on the left while the variant comes on the right; thumbs down
 * deletes a bad card.
 */
export function UebungKette() {
  const lauf = useKette();
  if (!lauf) return null;

  const { kette, beurteilt, hinweis, fehler, arbeitet } = lauf;
  const schritt = aktuellerSchritt(lauf);
  const erledigt = (s: KettenSchritt) => schrittId(s) in beurteilt;
  const links = kette.schritte.filter((s) => s.art !== "variante" && erledigt(s));
  // The old task stands left below the formula, as in the design: he needs its text to say how he starts.
  const aufgabe = schritt?.art === "ansatz" ? schritt.aufgabe : null;

  const schlecht = (id: string) => (
    <button
      type="button"
      className="kette-schlecht"
      disabled={arbeitet}
      title="Diese Karte ist schlecht und soll nicht wiederkommen"
      onClick={() => void ketteStore.daumenRunter(id)}
    >
      Karte ist schlecht
    </button>
  );
  const verdeckt = (
    <article className="kette-kachel">
      <span className="kette-etikett">Lösung</span>
      <div className="kette-verdeckt">Verdeckt, bis du deinen Ansatz gesagt hast</div>
    </article>
  );

  const inhalt = (
    <section className="kette-ansicht" aria-label={`Karten-Kette: ${kette.titel}`} data-testid="uebung-kette">
      <header className="kette-kopf">
        <span className="plan-ort">
          <span className="plan-titel">Runde</span>
          <span className="plan-cortex">{kette.titel}</span>
        </span>
        <div className="plan-schritte" aria-label="Schritte">
          {kette.schritte.map((s, i) => {
            const [c, soft] = SCHRITT_FARBE[s.art];
            const stand = s === schritt ? "aktuell" : erledigt(s) || lauf.uebersprungen.includes(schrittId(s)) ? "besucht" : "kommend";
            return (
              <span key={i} className={`plan-schritt ${stand}`} style={{ "--c": `var(${c})`, "--s": `var(${soft})` } as React.CSSProperties}>
                {stand === "besucht" ? "✓" : i + 1}
              </span>
            );
          })}
        </div>
        <div className="kette-kopf-rechts">
          <KettenZeichen stand={kette.stand} />
          <button type="button" className="kette-schliessen" onClick={() => ketteStore.schliesse()}>
            Beenden
          </button>
        </div>
      </header>

      <div className="kette-rumpf">
        {hinweis && (
          <p className="kette-hinweis" role="status">
            {hinweis}
          </p>
        )}
        {fehler && (
          <p className="fehler" role="alert">
            {fehler}
          </p>
        )}

        <div className="kette-spalten">
          {(links.length > 0 || aufgabe) && (
            <aside className="kette-links" aria-label="Bleibt stehen" data-testid="kette-links">
              {links.map((s) =>
                s.art === "formel" ? (
                  <article key={s.karte.id} className="kette-kachel kette-formel">
                    <span className="kette-etikett">Σ · Formel ✓</span>
                    <div className="kette-text">
                      <Text text={s.karte.antwort} />
                    </div>
                    {s.karte.quelle && <span className="kette-quelle">{s.karte.quelle}</span>}
                  </article>
                ) : s.art === "ansatz" ? (
                  <article key={s.aufgabe.aufgabe} className="kette-kachel kette-ansatz">
                    <span className="kette-etikett">➤ · Ansatz ✓</span>
                    <p className="kette-aufgabe-titel">{s.aufgabe.titel}</p>
                    {beurteilt[s.aufgabe.aufgabe] && <p className="kette-text">{beurteilt[s.aufgabe.aufgabe]}</p>}
                  </article>
                ) : null,
              )}
              {aufgabe && (
                <article className="kette-kachel kette-ansatz" data-testid="kette-aufgabe">
                  <span className="kette-etikett">➤ · Alte Aufgabe</span>
                  <p className="kette-aufgabe-titel">{aufgabe.titel}</p>
                  {aufgabe.text ? (
                    // Markdown as in the mock exam: the task has paragraphs and bold part letters.
                    <div className="kette-text">
                      <Markdown text={aufgabe.text} />
                    </div>
                  ) : (
                    <p className="kette-quelle">Der Text steht auf dem Blatt.</p>
                  )}
                </article>
              )}
            </aside>
          )}

          <div className="kette-rechts">
            {schritt?.art === "formel" && (
              <article className="kette-kachel kette-formel">
                <span className="kette-etikett">Σ · Formel-Karte</span>
                <div className="kette-frage">
                  <Text text={schritt.karte.frage} />
                  {schritt.karte.luecke && <Text text={schritt.karte.luecke} />}
                </div>
                <div className="kette-verdeckt">verdeckt</div>
              </article>
            )}

            {aufgabe && verdeckt}

            {schritt?.art === "variante" && (
              <>
                <article className="kette-kachel kette-variante">
                  <div className="kette-variante-kopf">
                    <span className="kette-etikett">⟳ · Variante: {aenderungLabel(schritt.variante.aenderung)}</span>
                    {schritt.leichter && <span className="kette-welle-chip">erst etwas Leichteres</span>}
                  </div>
                  <div className="kette-frage">
                    <Text text={schritt.variante.frage} />
                  </div>
                  <div className="kette-aktionen">{schlecht(schritt.variante.id)}</div>
                </article>
                {verdeckt}
              </>
            )}

            {!schritt && (
              <article className="kette-kachel kette-fertig">
                <span className="kette-etikett">Runde geschafft</span>
                <p>Alle fälligen Schritte dieser Runde sind erledigt.</p>
                <div className="kette-aktionen">
                  <button type="button" className="primaer" onClick={() => ketteStore.schliesse()}>
                    Fertig
                  </button>
                </div>
              </article>
            )}
          </div>
        </div>
      </div>
    </section>
  );

  // Inside the Tutor page, portal into `.tutor-whiteboard`: placed by the board's own measures
  // (`--wb-kopf-h`, `--leiste-unten`) instead of inside `.wb-kopf`'s small box (uebung-kette.css).
  const ziel = typeof document !== "undefined" ? document.querySelector(".tutor-whiteboard") : null;
  return ziel ? createPortal(inhalt, ziel) : inhalt;
}

/**
 * The tutor window's buttons during a round, as in the design: „🎙 Sagen“ (a start: „🎙 Ansatz sagen“)
 * puts him in the one field of the tutor window, „Weiß nicht“, a quiet „Überspringen ›“.
 */
export function UebungKetteKnoepfe({ ansicht }: Plaetze["knoepfe"]) {
  const lauf = useKette();
  const laeuft = useSyncExternalStore(freiSteuerung.abonniere, () => freiSteuerung.laeuft());
  const schritt = aktuellerSchritt(lauf);
  if (ansicht !== "tutor" || !lauf || !schritt) return null;
  const aus = laeuft || lauf.arbeitet;
  return (
    <>
      <button
        type="button"
        className="primaer"
        disabled={aus}
        onClick={(e) => {
          fokussiereTutorFeld({
            wurzel: e.currentTarget.closest(".hans-leiste"),
            hinweis: "Sprich oder schreib deinen Ansatz …",
          });
        }}
      >
        {schritt.art === "formel" ? "🎙 Sagen" : "🎙 Ansatz sagen"}
      </button>
      <button type="button" disabled={aus} onClick={() => void ketteStore.weissNicht()}>
        Weiß nicht
      </button>
      <button type="button" className="hans-knopf-leise" disabled={aus} onClick={() => void ketteStore.ueberspringen()}>
        Überspringen ›
      </button>
    </>
  );
}

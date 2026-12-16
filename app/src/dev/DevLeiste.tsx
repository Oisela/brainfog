import { useEffect, useState } from "react";
import { legeKachelArtenBrett } from "./spiel/kachel-arten";
import { lektionFenster } from "../brett/lektion";
import { hashFuer } from "../einstellungen/seiten";
import { explorerApi } from "../explorer/api";
import { oeffneInDateien } from "../explorer/oeffnen";
import { hansKachelBus } from "../tutor/frei/hansKachelBus";
import { DevFixStatus } from "./DevFixStatus";
import { DevPfade } from "./DevPfade";
import { DevRekorder } from "./DevRekorder";
import "./dev-leiste.css";

const gehe = (ort: string) =>
  (
    document.querySelector<HTMLButtonElement>(`:is(.reiter-ort, .kopf-orte button)[data-ort="${ort}"]`) ??
    document.querySelector<HTMLButtonElement>(`:is(.reiter-ort, .kopf-orte button)[aria-label="${ort}"]`)
  )?.click();

/**
 * Opens a real PDF from the active Datei-Vault inside Brainfog's real `Explorer` (`PdfFenster`)
 * and opens the real `HansKachelBuehne` directly in the top half of Brainfog's real Tutor column.
 */
export async function oeffneEchtesPdfMitKachel(kachelIndex = 1): Promise<void> {
  gehe("dateien");
  hansKachelBus.oeffne(kachelIndex, { kontext: "dateien" });
  try {
    const vaults = (await explorerApi.vaults()).filter((v) => v.pfad);
    for (const v of vaults) {
      const baum = await explorerApi.baum(v.id);
      const optikPdf = baum.dateien.find((d) => d.pfad.toLowerCase().endsWith("blatt-optik.pdf"));
      const irgendeinPdf = optikPdf ?? baum.dateien.find((d) => d.pfad.toLowerCase().endsWith(".pdf"));
      if (irgendeinPdf) {
        oeffneInDateien(v.id, irgendeinPdf.kennung);
        return;
      }
    }
  } catch {
    // Ignore when running outside Tauri / without vault backend.
  }
}

const oeffneAdminAb = () => {
  window.sessionStorage.setItem("brainfog.werkstatt.startTab", "ab");
  window.location.hash = hashFuer("werkstatt");
  window.dispatchEvent(new CustomEvent("brainfog:werkstatt-tab", { detail: "ab" }));
};

const KACHEL_RAHMEN_KEY = "dev.kachelRahmen";

/**
 * DEV-only quick-start, saved workflows (`DevPfade`), Design-Vergleich, and session-recorder controls
 * inside the right-side Test-Vault sidebar.
 */
export function DevLeiste() {
  const [kachelRahmen, setKachelRahmen] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(KACHEL_RAHMEN_KEY) !== "aus";
    } catch {
      return true;
    }
  });

  useEffect(() => {
    if (!import.meta.env.DEV || import.meta.env.MODE === "test") return;
    const html = document.documentElement;
    if (kachelRahmen) html.setAttribute("data-dev-kachel-rahmen", "an");
    else html.removeAttribute("data-dev-kachel-rahmen");
    try {
      window.localStorage.setItem(KACHEL_RAHMEN_KEY, kachelRahmen ? "an" : "aus");
    } catch {
      // Ignore storage errors.
    }
    return () => {
      html.removeAttribute("data-dev-kachel-rahmen");
    };
  }, [kachelRahmen]);

  if (!import.meta.env.DEV || import.meta.env.MODE === "test") return null;
  return (
    <div className="dev-leiste" role="group" aria-label="Entwickler-Schnellstart" data-feedback-ui="">
      <DevFixStatus />
      {/* What is current (16. 12.) first and marked; the rest folded away under "Älter". */}
      <div className="dev-gruppe dev-neu">
        <h4>NEU 16.12.</h4>
        <button type="button" className="varianten-knopf" onClick={() => (gehe("tutor"), void legeKachelArtenBrett().catch((e) => console.warn("Kachel-Arten:", e)))}>
          ▶ Kachel-Arten
        </button>
        <button type="button" className="varianten-knopf" onClick={() => (gehe("tutor"), void import("./spiel/wiederholen-pruefung").then((m) => m.legePruefungBrett()))}>
          ▶ Probeprüfung
        </button>
        <button type="button" className="varianten-knopf" onClick={() => (gehe("tutor"), void import("./spiel/lektion-uebung").then((m) => m.legeLektionBrett()))}>
          ▶ Lektion (Schritte)
        </button>
        <LektionWahlKnopf />
        <button type="button" className="varianten-knopf" onClick={() => (gehe("tutor"), void import("./spiel/lektion-uebung").then((m) => m.legeUebungBrett()))}>
          ▶ Übung (Schritte)
        </button>
        <SchrittKnopf />
        <button type="button" className="varianten-knopf" onClick={() => (gehe("tutor"), void import("./spiel/LatexEcht").then((m) => m.legeLatexBrett()))}>
          ▶ LaTeX
        </button>
        <button type="button" className="varianten-knopf" onClick={() => void import("./spiel/DevSeiten").then((m) => m.devSeite.zeige("cortex"))}>
          ▶ Cortex-Übersicht
        </button>
        <button type="button" className="varianten-knopf" onClick={() => void import("./spiel/DevSeiten").then((m) => m.devSeite.zeige("woche"))}>
          ▶ Woche
        </button>
      </div>
      <details className="dev-gruppe dev-aelter">
        <summary>Älter</summary>
        <button type="button" className="varianten-knopf" onClick={oeffneAdminAb}>
          ★ Admin-A/B-Test
        </button>
        <button
          type="button"
          className={`varianten-knopf${kachelRahmen ? " kachel-rahmen-aktiv" : ""}`}
          title="Zeigt einen klaren roten Rahmen exakt um jede Kachel (trennt Kachel vom Rest der App)"
          onClick={() => setKachelRahmen((v) => !v)}
        >
          {kachelRahmen ? "■ Kachel-Rand (Rot): AN" : "□ Kachel-Rand (Rot): AUS"}
        </button>
        <button type="button" className="varianten-knopf" onClick={() => lektionFenster.oeffne({ uebung: true, theorie: true })}>
          ▶ Übung + Theorie
        </button>
        <button type="button" className="varianten-knopf" onClick={() => lektionFenster.oeffne({ uebung: true, theorie: false })}>
          ▶ Übung direkt
        </button>
        <button type="button" className="varianten-knopf" onClick={() => lektionFenster.oeffne({})}>
          ▶ Lektion
        </button>
        <button type="button" className="varianten-knopf" onClick={() => void oeffneEchtesPdfMitKachel(1)}>
          ▶ PDF &amp; Tafel
        </button>
        <button type="button" className="varianten-knopf" onClick={() => hansKachelBus.setzeZeiger(hansKachelBus.stand().zeigerSchritt === null ? 0 : null)}>
          ▶ Tutor-Maus
        </button>
        <button type="button" className="varianten-knopf" onClick={() => hansKachelBus.verbindeG5()}>
          ▶ G5-Synapse
        </button>
        <button type="button" className="varianten-knopf" onClick={() => gehe("dateien")}>
          Dateien
        </button>
        <button type="button" className="varianten-knopf" onClick={() => gehe("tutor")}>
          Tutor
        </button>
        <button type="button" className="varianten-knopf" onClick={() => gehe("gehirn")}>
          Gehirn (Cortex)
        </button>
        <button type="button" className="varianten-knopf" onClick={() => { window.location.hash = hashFuer("werkstatt"); }}>
          Tutor-Werkstatt
        </button>
        <button type="button" className="varianten-knopf" onClick={() => { window.location.hash = hashFuer("verbindungen"); }}>
          Verbindungen
        </button>
      </details>
      <DevPfade />
      <DevRekorder />
    </div>
  );
}

/** Which course the dev lesson takes: start 1·2·3, middle 1·2·3·4, end 1·2·3·4, freely combined. */
function LektionWahlKnopf() {
  const [m, setM] = useState<typeof import("./spiel/lektion-uebung") | null>(null);
  const [, neu] = useState(0);
  useEffect(() => void import("./spiel/lektion-uebung").then(setM), []);
  if (!m) return null;
  const teile = ["anfang", "mitte", "ende"] as const;
  return (
    <span className="varianten-knopf dev-lektion-wahl" role="group" aria-label="Lektion: Verlauf">
      {teile.map((t) => (
        <span key={t}>
          {{ anfang: "Anfang", mitte: "Mitte", ende: "Ende" }[t]}{" "}
          {m.LEKTION_WAHL[t].map((name, i) => (
            <button
              key={name}
              type="button"
              title={name}
              aria-pressed={m.lektionWahl[t] === i}
              onClick={() => (gehe("tutor"), void m.legeLektionBrett({ ...m.lektionWahl, [t]: i }).then(() => neu((x) => x + 1)))}>
              {i + 1}
            </button>
          ))}
        </span>
      ))}
    </span>
  );
}

/** "◀ n/m ▶" for the lesson or exercise being played step by step (spiel/ablauf). */
function SchrittKnopf() {
  const [l, setL] = useState<null | { titel: string; n: number; m: number; name: string; gehe: (n: number) => void }>(null);
  useEffect(() => {
    let weg = () => {};
    void import("./spiel/ablauf").then(({ ablauf }) => {
      const lies = () => {
        const j = ablauf.jetzt();
        setL(j && { titel: j.titel, n: j.n, m: j.schritte.length, name: j.schritte[j.n - 1]?.name ?? "", gehe: (n) => void ablauf.gehe(n) });
      };
      lies();
      weg = ablauf.abonniere(lies);
    });
    return () => weg();
  }, []);
  if (!l) return null;
  return (
    <span className="varianten-knopf" role="group" aria-label={`${l.titel}: Schritt`}>
      <button type="button" aria-label="Schritt zurück" disabled={l.n <= 1} onClick={() => l.gehe(l.n - 1)}>
        ◀
      </button>{" "}
      {l.titel} {l.n}/{l.m}{" "}
      <button type="button" aria-label="Schritt weiter" disabled={l.n >= l.m} onClick={() => l.gehe(l.n + 1)}>
        ▶
      </button>
      <br />
      <small>{l.name}</small>
    </span>
  );
}

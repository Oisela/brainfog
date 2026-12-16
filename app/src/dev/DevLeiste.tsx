import { useEffect, useState } from "react";
import { legeKachelArtenBrett } from "./spiel/kachel-arten";
import { legePlanungBrett, legeUebersichtBrett } from "./spiel/uebersicht-planung";
import { lektionFenster } from "../brett/lektion";
import { hashFuer } from "../einstellungen/seiten";
import { explorerApi } from "../explorer/api";
import { oeffneInDateien } from "../explorer/oeffnen";
import { hansKachelBus } from "../tutor/frei/hansKachelBus";
import { DevFixStatus } from "./DevFixStatus";
import { DevPfade } from "./DevPfade";
import { DevRekorder } from "./DevRekorder";
import { rasterSpiel } from "./spiel/raster-stand";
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
      <div className="dev-gruppe">
        <h4>Schnellstart</h4>
        <button type="button" className="varianten-knopf" onClick={() => rasterSpiel.oeffne()}>
          Skizze: Whiteboard-Raster
        </button>
        <button type="button" className="varianten-knopf primaer" onClick={oeffneAdminAb}>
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
        <button
          type="button"
          className="varianten-knopf"
          onClick={() => {
            gehe("tutor");
            void legeKachelArtenBrett().catch((e) => console.warn("Kachel-Arten:", e));
          }}>
          ▶ Kachel-Arten (echt)
        </button>
        <button
          type="button"
          className="varianten-knopf"
          onClick={() => {
            gehe("tutor");
            void legeUebersichtBrett().catch((e) => console.warn("Übersicht:", e));
          }}>
          ▶ Übersicht (echt)
        </button>
        <button
          type="button"
          className="varianten-knopf"
          onClick={() => {
            gehe("tutor");
            void legePlanungBrett().catch((e) => console.warn("Planung:", e));
          }}>
          ▶ Planung (echt)
        </button>
        <button type="button" className="varianten-knopf" title="Zoomt aus der PDF-Kachel des offenen Whiteboards" onClick={() => void import("./spiel/LatexEcht").then((m) => m.oeffneLatexEcht())}>
          ▶ LaTeX (echt)
        </button>
        <LatexWeg />
        <button type="button" className="varianten-knopf" onClick={() => (gehe("tutor"), void import("./spiel/wiederholen-pruefung").then((m) => m.legeWiederholenBrett()))}>
          ▶ Wiederholen (echt)
        </button>
        <button type="button" className="varianten-knopf" onClick={() => (gehe("tutor"), void import("./spiel/wiederholen-pruefung").then((m) => m.legePruefungBrett()))}>
          ▶ Probeprüfung (echt)
        </button>
        <button type="button" className="varianten-knopf" onClick={() => (gehe("tutor"), void import("./spiel/lektion-uebung").then((m) => m.legeLektionBrett()))}>
          ▶ Lektion (Schritte)
        </button>
        <button type="button" className="varianten-knopf" onClick={() => (gehe("tutor"), void import("./spiel/lektion-uebung").then((m) => m.legeUebungBrett()))}>
          ▶ Übung (Schritte)
        </button>
        <SchrittKnopf />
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
      </div>
      <DevPfade />
      <DevRekorder />
    </div>
  );
}

/** Switch between the two ways LaTeX opens on the whiteboard (LatexEcht): 1 over the board, 2 beside the tile. */
function LatexWeg() {
  const [v, setV] = useState<1 | 2>(1);
  const setze = (n: 1 | 2) => {
    setV(n);
    void import("./spiel/LatexEcht").then((m) => m.latexVariante.setze(n));
  };
  return (
    <span className="varianten-knopf" role="group" aria-label="LaTeX-Weg">
      LaTeX-Weg{" "}
      {([1, 2] as const).map((n) => (
        <button key={n} type="button" aria-pressed={v === n} onClick={() => setze(n)}>
          {n}
        </button>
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

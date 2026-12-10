import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { lektionFenster } from "../brett/lektion";
import { messen } from "../brett/messen/messen";
import { explorerApi } from "../explorer/api";
import { oeffneInDateien } from "../explorer/oeffnen";
import { hansKachelBus } from "../tutor/frei/hansKachelBus";
import { strukturBus } from "../tutor/strukturBus";
import { devZettelVorschau } from "../zettel/Zettel";
import "./dev-pfade.css";

export interface PfadUnterstufe {
  id: string;
  phase?: string;
  titel: string;
  beschreibung: string;
  fixMarker?: string;
  frage?: string;
  zielSelektor?: string;
  ausfuehren: () => (() => void) | void;
}

export interface DevPfad {
  id: string;
  bereich: "neu" | "workflow";
  titel: string;
  kurz: string;
  stufen: readonly PfadUnterstufe[];
}

interface HighlightBox {
  top: number;
  left: number;
  width: number;
  height: number;
  tagInnen: boolean;
}

type StufenStatus = "offen" | "erledigt" | "uebersprungen";

const HIGHLIGHT_RAND = 3;
const ABGEHAKT_KEY = "dev.pfade.abgehakt";

function ladeAbgehakt(): Set<string> {
  try {
    const roh = localStorage.getItem(ABGEHAKT_KEY);
    if (!roh) return new Set();
    const arr = JSON.parse(roh);
    return Array.isArray(arr) ? new Set(arr.filter((x): x is string => typeof x === "string")) : new Set();
  } catch {
    return new Set();
  }
}

function speichereAbgehakt(ids: Set<string>) {
  try {
    localStorage.setItem(ABGEHAKT_KEY, JSON.stringify(Array.from(ids)));
  } catch {
    // Ignore storage errors in restricted contexts.
  }
}

const ORT_ID: Record<string, string> = {
  Home: "heute",
  Heute: "heute",
  Tutor: "tutor",
  Dateien: "dateien",
  Files: "dateien",
  Gehirn: "gehirn",
  Brain: "gehirn",
  Fächer: "faecher",
  Subjects: "faecher",
};

function geheZuOrt(ort: string): boolean {
  const id = ORT_ID[ort] ?? ort.toLowerCase();
  const knopf =
    document.querySelector<HTMLButtonElement>(`:is(.reiter-ort, .kopf-orte button)[data-ort="${id}"]`) ??
    document.querySelector<HTMLButtonElement>(`:is(.reiter-ort, .kopf-orte button)[aria-label="${ort}"]`);
  if (!knopf) return false;
  knopf.click();
  return true;
}

async function oeffneEchteMdDatei(): Promise<void> {
  geheZuOrt("Dateien");
  try {
    const vaults = (await explorerApi.vaults()).filter((v) => v.pfad);
    for (const v of vaults) {
      const baum = await explorerApi.baum(v.id);
      const notiz =
        baum.dateien.find((d) => d.pfad.toLowerCase().endsWith(".md") && d.art !== "lektion") ??
        baum.dateien.find((d) => d.pfad.toLowerCase().endsWith(".md"));
      if (notiz) {
        oeffneInDateien(v.id, notiz.kennung);
        return;
      }
    }
  } catch {
    // Ignore outside Tauri backend.
  }
}

async function oeffneEchtesPdfUndKachel(
  kachelIndex: number,
  opts?: { fokus?: boolean; zeiger?: boolean },
): Promise<void> {
  geheZuOrt("Dateien");
  hansKachelBus.oeffne(kachelIndex, { ...opts, kontext: "dateien" });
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
    // Ignore outside Tauri backend.
  }
}

function oeffneHash(hash: string): void {
  const alt = window.location.href;
  if (window.location.hash !== hash) {
    window.location.hash = hash;
  } else {
    const ev =
      typeof HashChangeEvent !== "undefined"
        ? new HashChangeEvent("hashchange", { oldURL: alt, newURL: window.location.href })
        : new Event("hashchange");
    window.dispatchEvent(ev);
  }
}

function zeigeKlickAuf(el: Element, label?: string): void {
  if (typeof document === "undefined") return;
  try {
    el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
  } catch {
    // Ignore in happy-dom
  }
  const r = el.getBoundingClientRect();
  if (r.width < 1 && r.height < 1) return;
  const cx = Math.round(r.left + r.width / 2);
  const cy = Math.round(r.top + r.height / 2);

  const ring = document.createElement("span");
  ring.className = "dev-klick-ring";
  ring.style.left = `${cx}px`;
  ring.style.top = `${cy}px`;
  document.body.appendChild(ring);

  let schild: HTMLSpanElement | null = null;
  if (label) {
    schild = document.createElement("span");
    schild.className = "dev-klick-schild";
    schild.textContent = `👆 ${label}`;
    schild.style.left = `${cx}px`;
    schild.style.top = `${Math.max(28, r.top)}px`;
    document.body.appendChild(schild);
  }

  window.setTimeout(() => {
    ring.remove();
    schild?.remove();
  }, 1600);
}

const DEMO_MESSEN_KEY = "dev-messen-demo";

function oeffneDemoMessung(feynman = false): () => void {
  messen.frage(DEMO_MESSEN_KEY, "dev-demo-lektion", {
    thema: { id: "dev-optik", titel: "Optik · Brewster-Winkel & Polarisation" },
    luecken: true,
    fragen: [
      {
        id: "dev-q1",
        knoten: [],
        frage: "Was bringst du zu „Snellius & Polarisation“ schon mit?",
        optionen: [
          { index: 0, text: "Neu für mich – bitte von Grund auf erklären" },
          { index: 1, text: "Grundidee bekannt, Winkel & p-/s-Anteile noch unsicher" },
          { index: 2, text: "Schon vertraut – kompakt herleiten und direkt anwenden" },
        ],
        richtig: [2],
        eingabe: false,
        antwort: "Die 90°-Bedingung α_B + β = 90° liefert direkt tan(α_B) = n₂/n₁.",
      },
      {
        id: "dev-q2",
        knoten: [],
        frage: "Welcher Winkel liegt beim Brewster-Winkel zwischen reflektiertem und gebrochenem Strahl?",
        optionen: [
          { index: 0, text: "45°" },
          { index: 1, text: "90° (senkrecht aufeinander)" },
          { index: 2, text: "180°" },
        ],
        richtig: [1],
        eingabe: false,
        antwort: "Genau 90° — deshalb verschwindet die p-polarisierte Reflexion.",
      },
    ],
  });
  messen.zeige(DEMO_MESSEN_KEY, true);

  if (!feynman) return () => {};
  return klickeKnopf(/Feynman-Modus/, ".messen-fenster", 16, "Feynman-Modus");
}

function klickeKnopf(
  muster: RegExp,
  bereichSelektor?: string,
  restVersuche = 16,
  klickLabel?: string,
): () => void {
  let timer: number | undefined;
  let abgebrochen = false;

  const versuche = (noch: number) => {
    if (abgebrochen) return;
    const wurzel: ParentNode | null = bereichSelektor ? document.querySelector(bereichSelektor) : document;
    if (wurzel) {
      const knoepfe = wurzel.querySelectorAll<HTMLButtonElement>("button");
      for (const k of knoepfe) {
        const text = `${k.getAttribute("aria-label") ?? ""} ${k.textContent ?? ""}`.trim();
        if (muster.test(text)) {
          zeigeKlickAuf(k, klickLabel ?? (k.textContent?.trim().slice(0, 26) || "Klick"));
          k.click();
          return;
        }
      }
    }
    if (noch > 0) timer = window.setTimeout(() => versuche(noch - 1), 70);
  };

  versuche(restVersuche);
  return () => {
    abgebrochen = true;
    if (timer !== undefined) window.clearTimeout(timer);
  };
}

function klickeSelektor(
  selektor: string,
  klickLabel: string,
  restVersuche = 16,
  nachKlick?: (el: HTMLElement) => void,
): () => void {
  let timer: number | undefined;
  let abgebrochen = false;

  const versuche = (noch: number) => {
    if (abgebrochen) return;
    const el = document.querySelector<HTMLElement>(selektor);
    if (el) {
      zeigeKlickAuf(el, klickLabel);
      el.click();
      nachKlick?.(el);
      return;
    }
    if (noch > 0) timer = window.setTimeout(() => versuche(noch - 1), 80);
  };

  versuche(restVersuche);
  return () => {
    abgebrochen = true;
    if (timer !== undefined) window.clearTimeout(timer);
  };
}

export interface DevAntwort {
  id: string;
  frage: string;
  antwort: string;
  oeffnen?: () => void;
}

export const AKTUELLE_ANTWORTEN: readonly DevAntwort[] = [
  {
    id: "ant-echtes-whiteboard-beide",
    frage: "Echtes Whiteboard (zoombar, verschiebbar, alle Werkzeuge) — jetzt für Lektion UND Übung!",
    antwort:
      "Sowohl Lektions-Whiteboard (alle 5 Spalten) als auch Übungs-Whiteboard (Links Lösungsplan · Mitte Lösungsblatt · Rechts Tafel-Graphen) laufen jetzt auf einer echten unendlichen Whiteboard-Fläche mit vollen Kachelgrößen (490–600 px), Mausrad-Zoom + ‚Alles‘-Ansicht, verschiebbaren Kacheln und allen echten Brainfog-Werkzeugsymbolen oben (Zeiger, Zeigen, Stift, Text, Formel, Verbinden, Radierer, Rückgängig).",
    oeffnen: () => {
      messen.weg(DEMO_MESSEN_KEY);
      geheZuOrt("Tutor");
      hansKachelBus.schliesse("tutor");
      strukturBus.oeffne("uebung_mindmap", { aufgabeIdx: 1 });
    },
  },
  {
    id: "ant-rechenzeile-einzelterm-anim",
    frage: "Rechenzeile-Animation: Jetzt sequenziell Term für Term (Markieren → Löschen → Schreiben) + dynamische Kachel-Höhe",
    antwort:
      "1) In Rechenzeile.tsx läuft der Cursor jetzt nacheinander über jeden einzelnen geänderten Term: erst Term 1 markieren → Term 2, dann nacheinander löschen, dann nacheinander mit laufendem Cursor von links nach rechts neu schreiben (nicht mehr alle auf einmal weg!). 2) .cw-ab-buehne hat keine feste 230-px-Mindesthöhe mehr, sodass die Kachel dynamisch mit den Schritten wächst.",
    oeffnen: () => {
      window.sessionStorage.setItem("brainfog.werkstatt.startTab", "ab");
      oeffneHash("#einstellungen/werkstatt");
      window.dispatchEvent(new CustomEvent("brainfog:werkstatt-tab", { detail: "ab" }));
    },
  },
  {
    id: "ant-kachel-pro-sweep",
    frage: "Kachel-Qualitäts-Sweep: Herleitung-Fluss gefixt, alle 21 Vorlagen + Regie/Minilektionen mit echtem KaTeX",
    antwort:
      "‚herleitung-fluss‘ nutzt jetzt `.brett-el.brett-rechnung` als direkten Grid-Parent für saubere subgrid-Ausrichtung, Term-Farbbrücken und echten didaktischen A/B-Kontrast. Alle 21 Vorlagen-Kacheln, 3D-Bühnen (mit projizierten Achsen-Labels), ‚Wann / Wo / Wie‘ sowie ‚Minilektionen‘ rendern jetzt echtes KaTeX ohne Dummy-Fallbacks.",
    oeffnen: () => {
      window.sessionStorage.setItem("brainfog.werkstatt.startTab", "ab");
      oeffneHash("#einstellungen/werkstatt");
      window.dispatchEvent(new CustomEvent("brainfog:werkstatt-tab", { detail: "ab" }));
    },
  },
  {
    id: "ant-roter-kachel-rand",
    frage: "Roter Rand um die Kachel — jetzt NUR im A/B-Test & ohne Text-Schild",
    antwort:
      "Das ‚KACHEL‘-Schild und alle Rahmen außerhalb des A/B-Tests (Übung, Lektion, Whiteboard, Tafel, Katalog) sind wieder weg. Nur noch im A/B-Training liegt ein schlichter roter Rand exakt um den Kachel-Bereich (im orangen Dashboard umschaltbar).",
  },
  {
    id: "ant-uebung-wb-3spalten",
    frage: "Übungs-Whiteboard: Echtes 3-Spalten-Board mit echten Kacheln & Tafel-Graphen",
    antwort:
      "Die Platzhalter-Knoten sind weg: Links steht jetzt dein Lösungsplan + echte Theorie-Kacheln, in der Mitte das echte fertige Lösungsblatt (1a → 1b → 2 mit Übergängen & Notizen) und rechts die echten Tafel-Graphen (R_p/R_s-Verlauf, s- vs. p-Polarisation) + G5-Merken.",
    oeffnen: () => {
      messen.weg(DEMO_MESSEN_KEY);
      geheZuOrt("Tutor");
      hansKachelBus.schliesse("tutor");
      strukturBus.oeffne("uebung_mindmap", { aufgabeIdx: 1 });
    },
  },
  {
    id: "ant-gehirn-huelle-starr-clip",
    frage: "3D-Gehirn: Starre, flackerfreie Hülle & alles Leuchten strikt darin",
    antwort:
      "Die Hirnhülle ist jetzt eine ruhige, starre Silhouette mit gleicher Transparenz (null Flackern beim Drehen). Alle Leucht-Auren, Verbindungen, Wachstumsringe & Neuronen-Halos sind per Canvas-Clip strikt innerhalb der Hülle abgeschnitten — nichts leuchtet mehr hinaus.",
    oeffnen: () => {
      geheZuOrt("Gehirn");
    },
  },
  {
    id: "ant-herleitung-echte-rechenzeile",
    frage: "Herleitung-Fluss im A/B: Warum kein Cursor/Animation? → Jetzt echte Rechenzeile!",
    antwort:
      "Du hattest 100 % recht — da steckte versehentlich ein alter Text-Dummy drin statt Brainfogs echter Formel-Engine! Jetzt nutzt ‚herleitung-fluss‘ direkt deine echte animierte <Rechenzeile /> (mit laufendem Cursor, Term-Übergangs-Animation, ausgerichteten =-Zeichen & Warum-Spalte) passend zur Residuen-Aufgabe. Dein A/B-Feedback bewertet hier Aufbau & Didaktik (Ziel-Anker oben, Schrittgröße, Warum-Spalte); die Cursor-Animation kommt immer fest aus der Engine.",
    oeffnen: () => {
      window.sessionStorage.setItem("brainfog.werkstatt.startTab", "ab");
      oeffneHash("#einstellungen/werkstatt");
      window.dispatchEvent(new CustomEvent("brainfog:werkstatt-tab", { detail: "ab" }));
    },
  },
  {
    id: "ant-kontext-demo-uebung-wb",
    frage: "Tutor-Kontext + Rücksprung, orange DEMO-Knöpfe & Übungs-Whiteboard vor Gehirn",
    antwort:
      "1) Der Tutor zeigt oben immer live, wo wir sind (z. B. ‚Kontext: Übung · Blatt 9 · Aufg. 1a‘). Über ‚↳ Lektion einschieben‘ pausiert die Übung sauber; 1 Klick auf ‚↩ Zurück: Übung‘ springt exakt zurück. 2) Alle temporären Zeige-Knöpfe sind jetzt orange gestrichelt (‚DEMO · …‘) und release-frei. 3) Die Übung geht jetzt erst aufs Abschluss-Whiteboard (fertige Lösungsblatt-PDF, Theorie-Kacheln, Übergänge 1a→1b→2 & deine Rand-Notizen + G5) und erst dann ins Gehirn!",
    oeffnen: () => {
      messen.weg(DEMO_MESSEN_KEY);
      geheZuOrt("Tutor");
      hansKachelBus.schliesse("tutor");
      strukturBus.oeffne("uebung_mindmap", { aufgabeIdx: 1 });
    },
  },
  {
    id: "ant-ab-persist-3d-auftrag",
    frage: "A/B-Fix: Stand & Confidence bleiben, Kachel-Auftrag oben & echtes 3D + KaTeX-Mathematik",
    antwort:
      "1) Hintergrund-Jobs & fertige Verbesserungen liegen jetzt im persistenten Store + localStorage (gehen beim Weggehen nicht mehr verloren!) und deine Confidence bleibt gespeichert. 2) Direkt über den 2 Kacheln steht jetzt klar: Was ist diese Kachel, was soll sie machen & Bild↔Mathematik. 3) 3D-Kacheln (Bloch/Poincaré & Gauß-Zylinder) laufen jetzt auf echtem Three.js (OrbitControls) mit gekoppelter KaTeX-Mathematik; auch die Live-KI koppelt jetzt immer Grafik + Formel.",
    oeffnen: () => {
      window.sessionStorage.setItem("brainfog.werkstatt.startTab", "ab");
      oeffneHash("#einstellungen/werkstatt");
      window.dispatchEvent(new CustomEvent("brainfog:werkstatt-tab", { detail: "ab" }));
    },
  },
  {
    id: "ant-ab-bg-mikro-token",
    frage: "A/B-Training: Diktat-Überlapp, Token-Limit & Hintergrund-Bauen gefixt!",
    antwort:
      "1) Mikrofon-Text/Pegel stehen jetzt sauber unter dem Feld (kein Überlapp mehr). 2) Token-Limit im Rust-Backend auf 16.384 verdoppelt + kompaktes HTML. 3) ‚Mit Feedback verbessern‘ (nimmt Gewinner B > A + Feedback) & ‚Keine passt‘ bauen jetzt im Hintergrund weiter, springen sofort zur nächsten Kachel und melden sich oben mit ‚✨ Bereit → Jetzt prüfen‘.",
    oeffnen: () => {
      window.sessionStorage.setItem("brainfog.werkstatt.startTab", "ab");
      oeffneHash("#einstellungen/werkstatt");
      window.dispatchEvent(new CustomEvent("brainfog:werkstatt-tab", { detail: "ab" }));
    },
  },
  {
    id: "ant-tafeln-sim-oder-mathe",
    frage: "Sind Tafeln nur Simulation oder auch Mathematik / Formel + Graph zusammen?",
    antwort:
      "Beides! Viele G2-Vorlagen koppeln Formel + Kurve/Simulation direkt in 1 Kachel (z. B. Funktion ↔ Gleichung mit Parameter-Regler, Strahlengang ↔ tan(α_B)=n₂/n₁). Reine mehrstufige Herleitung (‚herleitung-fluss‘) ist eine eigene Kachel dahinter — so trägt jede Kachel 1 klaren Gedanken ohne Überladung.",
    oeffnen: () => {
      oeffneHash("#einstellungen/werkstatt");
      klickeKnopf(/Vorlagen-Katalog|Template Catalog/, '[data-testid="tutor-werkstatt"]', 18, "Vorlagen-Katalog");
    },
  },
  {
    id: "ant-wo-steht-wann-wo-wie",
    frage: "Wo steht ‚Wann / Wo / Wie‘ (Regie) — G1 oder G3? Und wie trainiere ich das?",
    antwort:
      "In G1 (Gold-Kern / Regie) stehen die Ablauf-Regeln für alle (erst Ansatz, wann Tafel vs. Lektion, 5-Fragen-Check) — trainierbar in Admin-A/B → ‚Wann / Wo / Wie‘ & ‚Minilektionen‘. G3 (Global) ist NUR dein persönlicher Stil (Gehirn → Individuelles A/B). In Tutor-Werkstatt → Übersicht sind G1–G6 jetzt im Klartext mit 1-Klick-Sprung erklärt!",
    oeffnen: () => {
      oeffneHash("#einstellungen/werkstatt");
      klickeKnopf(/^Übersicht$|^Overview$/, '[data-testid="tutor-werkstatt"]', 18, "Übersicht (G1–G6)");
    },
  },
  {
    id: "ant-uebung-zwei-spalten-loesungsblatt",
    frage: "Übung umgebaut: 2 Spalten (Theorie + echtes Lösungsblatt) & feiner Workflow",
    antwort:
      "Spalte 1 ist jetzt genau wie eine Lektions-Spalte (3 Theorie-Kacheln + Punkte-Leiste + Zoom + Einkreisen). Spalte 2 nutzt Brainfogs echtes Lösungsblatt (Aufgabe 1a–2), das verdeckt startet und sich Stufe für Stufe (Ansatz → Zwischenschritt → Ergebnis) öffnet — die Tafel rechts bleibt rein zum Aushelfen zwischendrin. Der Übungs-Workflow hat jetzt 4 Phasen & 14 feine Unter-Steps.",
    oeffnen: () => {
      messen.weg(DEMO_MESSEN_KEY);
      geheZuOrt("Tutor");
      hansKachelBus.schliesse("tutor");
      strukturBus.oeffne("uebung", { aufgabeIdx: 1 });
    },
  },
  {
    id: "ant-ab-reihenfolge-confidence",
    frage: "A/B-Training: Warum kam dieselbe Kachel wieder? Liegt’s an der Confidence?",
    antwort:
      "Nein — Confidence wird nur gespeichert und lässt nichts wiederkommen. Ursache war: Admin-A/B öffnete immer wieder auf ‚geometrie-schnitt‘ (obwohl schon gespeichert!) und sprang am Ende still zurück. Fix: Jetzt werden strikt erst alle offenen Kacheln/Regie-Fälle durchlaufen, gespeicherte zeigen ‚✓ Bereits gespeichert‘, und eine neue Runde startet erst bewusst nach ‚Alle durch ✓‘.",
    oeffnen: () => {
      oeffneHash("#einstellungen/werkstatt");
      klickeKnopf(/Admin-A\/B-Training/, '[data-testid="tutor-werkstatt"]', 18, "Admin-A/B-Training");
    },
  },
  {
    id: "ant-checkout-research",
    frage: "Research: Abend-Checkout („Schluss für heute“) — was hilft wirklich?",
    antwort:
      "Hybrid statt Fragebogen (≤60 s, alles optional, null Schuld): 1) 1-Tap-Stimmung (Klar · Müde · Festgefahren · Zufrieden — Affect Labeling dämpft Stress), 2) Optionaler Sprach-/Text-Dump („Kopf leeren“ zum Ausplaudern), 3) Ein konkreter 5-Min.-Startschritt für morgen (Zeigarnik-Killer — Rest neutral als ‚Geparkt‘ statt roter Unerledigt-Zahlen).",
    oeffnen: () => {
      geheZuOrt("Home");
    },
  },
  {
    id: "ant-ab-flow-auto-weiter",
    frage: "A/B-Training: Echtes Mikro-Symbol, Modell gemerkt, Filter & Auto-Weiter",
    antwort:
      "Emoji-Mikrofon ersetzt durch Brainfogs echtes `FeldDiktat`-Mikrofon; gewähltes Modell & Denkstufe werden gemerkt; Kategorie-Filter (Alle · Tafeln · 3D · Abfragen · Struktur) oben; ‚Standard aktualisieren & Weiter →‘ speichert und springt sofort zur nächsten Kachel ohne Layout-Sprung.",
    oeffnen: () => {
      oeffneHash("#einstellungen/werkstatt");
      klickeKnopf(/Admin-A\/B-Training/, '[data-testid="tutor-werkstatt"]', 18, "Admin-A/B-Training");
    },
  },
  {
    id: "ant-ab-gold-vs-praxis",
    frage: "Wie spielen G1-Research-Regeln & Praxis-Regeln im A/B zusammen?",
    antwort:
      "G1 (Gold-Kern aus der Research: Mayer, Sweller, aktive Abfrage, kein Vorrechnen) bleibt fest geschützt. Mit ‚Wann/Wo/Wie‘ & ‚Minilektionen‘ testest du konkrete Praxis-Beispiele und schichtest kalibrierte G2-Vorlagen + G3-Korrekturen darüber — wenn etwas im Alltag hakt, passt du nur die Schicht an, ohne den Research-Kern zu verlieren.",
    oeffnen: () => {
      oeffneHash("#einstellungen/werkstatt");
      klickeKnopf(/Admin-A\/B-Training/, '[data-testid="tutor-werkstatt"]', 18, "Admin-A/B-Training");
    },
  },
  {
    id: "ant-home-mc-wb-schliessen",
    frage: "Abend-Leiste zentriert, Tafel-MC vollflächig, Lektion-Zoom & echtes Übersichts-Whiteboard",
    antwort:
      "Home-Vorlesungskarte streckt nicht mehr den ganzen Screen (zentriert oben); MC füllt jetzt die ganze Tafel; Tutor-Start zeigt ‚Diesen Punkt starten →‘ neben dem Titel + Whiteboard/Lektion/Übung auf einer Linie (Whiteboard öffnet dein echtes Auswahl-Menü); Lektion & Übung haben ‚× Schließen‘, PDF-Zoom und ein echtes vernetztes Übersichts-Whiteboard.",
    oeffnen: () => {
      geheZuOrt("Tutor");
      strukturBus.oeffne("mindmap", { kapitelIdx: 0 });
    },
  },
];

export const STANDARD_PFADE: readonly DevPfad[] = [
  {
    id: "fixes-neu",
    bereich: "neu",
    titel: "Neu & Fixes (Prüfen)",
    kurz: "Aktuelle Umbauten gezielt abnehmen",
    stufen: [
      {
        id: "fix-uebung-wb-3spalten-echt",
        titel: "Fix: Übungs-Whiteboard als echtes 3-Spalten-Board (Lösungsplan · Übung · Tafel-Graphen)",
        beschreibung: "Keine Platzhalter-Boxen mehr: Links = Lösungsplan + echte Theorie-Kacheln, Mitte = echtes fertiges Lösungsblatt (1a → 1b → 2 mit Übergängen & Notizen), Rechts = echte Erklär-Graphen von der Tafel + G5-Merken.",
        fixMarker: "3-Spalten-Whiteboard + echte Kacheln",
        zielSelektor: '[data-testid="wb-spalte-mitte"]',
        ausfuehren: () => {
          messen.weg(DEMO_MESSEN_KEY);
          geheZuOrt("Tutor");
          hansKachelBus.schliesse("tutor");
          strukturBus.oeffne("uebung_mindmap", { aufgabeIdx: 1 });
        },
      },
      {
        id: "fix-gehirn-starr-innenleuchten",
        titel: "Fix: 3D-Gehirn-Hülle starr (0 Flackern) & alles Leuchten strikt innen geclippt",
        beschreibung: "Starre, ruhige Glas-Hülle mit gleicher Opazität — 3D-Netz bewegt sich darin, aber keine Lappen-Aura, kein Wachstumsring und kein Halo leuchtet mehr über die Hülle hinaus.",
        fixMarker: "Starre Hülle + Innen-Clip",
        zielSelektor: '[data-testid="gehirn-3d-canvas"]',
        ausfuehren: () => {
          geheZuOrt("Gehirn");
        },
      },
      {
        id: "fix-ab-persist-auftrag-3d-threejs",
        titel: "Fix: A/B-Stand & Confidence persistent, Auftrags-Box über Kacheln & echtes Three.js-3D + KaTeX",
        beschreibung: "Hintergrund-Jobs überleben Seitenwechsel/Reload, Confidence bleibt auf deinem Wert, Kachel-Auftrag (Was soll sie machen + Bild↔Mathematik) steht direkt über den 2 Kacheln, und 3D-Kacheln (Bloch/Poincaré & Gauß-Zylinder) nutzen echtes Three.js mit gekoppelter KaTeX-Mathematik.",
        fixMarker: "Persistenz + Auftrag + echtes 3D",
        zielSelektor: '[data-testid="ab-kachel-auftrag"]',
        ausfuehren: () => {
          window.sessionStorage.setItem("brainfog.werkstatt.startTab", "ab");
          oeffneHash("#einstellungen/werkstatt");
          window.dispatchEvent(new CustomEvent("brainfog:werkstatt-tab", { detail: "ab" }));
        },
      },
      {
        id: "fix-ab-mikro-bg-g1-g6",
        titel: "Fix: A/B-Diktat ohne Überlapp, Hintergrund-Bauen, G1–G6 Klartext & PDF-Ausschnitte am Lösungsblatt",
        beschreibung: "1) Mikrofon-Text/Pegel jetzt unter dem Feedback-Feld. 2) Mit Feedback verbessern baut im Hintergrund & springt sofort weiter (Token-Limit 16.384). 3) G1–G6 in Übersicht im Klartext + 1-Klick-Sprung zu Wann/Wo/Wie. 4) Übungsblatt-Aufgaben zeigen echte PDF-Ausschnitte (blatt-optik.pdf).",
        fixMarker: "Diktat + BG-Queue + G1–G6 + PDF",
        zielSelektor: '[data-testid="tutor-werkstatt"]',
        ausfuehren: () => {
          window.sessionStorage.setItem("brainfog.werkstatt.startTab", "ab");
          oeffneHash("#einstellungen/werkstatt");
          window.dispatchEvent(new CustomEvent("brainfog:werkstatt-tab", { detail: "ab" }));
        },
      },
      {
        id: "fix-uebung-loesungsblatt-zwei-spalten",
        titel: "Fix: Übung mit 2 Spalten (Theorie wie Lektion + echtes Lösungsblatt Stufe für Stufe)",
        beschreibung: "Spalte 1 = echte Theorie-Spalte (3 Kacheln, Punkte-Leiste, Zoom, ◎ Zeigen). Spalte 2 = echtes Brainfog-Lösungsblatt (Aufgabe 1a–2 mit verdeckten Balken → Ansatz → Zwischenschritt → Ergebnis, Notizen, Hilfe, Theorie-Sprung & Zeitdruck). Tafel rechts nur zum Aushelfen zwischendrin.",
        fixMarker: "2 Spalten + echtes Lösungsblatt",
        zielSelektor: '[data-testid="struktur-flaeche"]',
        ausfuehren: () => {
          messen.weg(DEMO_MESSEN_KEY);
          geheZuOrt("Tutor");
          hansKachelBus.schliesse("tutor");
          strukturBus.oeffne("uebung", { aufgabeIdx: 1 });
        },
      },
      {
        id: "fix-ab-erst-alle-offenen",
        titel: "Fix: Admin-A/B-Reihe — erst alle offenen durch, kein stilles Wiederholen",
        beschreibung: "Startet beim Öffnen & Kategorie-Wechsel direkt auf der ersten offenen (nicht gespeicherten) Vorlage, zeigt ‚✓ Bereits gespeichert‘ + offene Anzahl und wiederholt erst nach bewusstem Klick auf ‚Neue Durchgangsrunde starten‘.",
        fixMarker: "A/B-Queue ohne Wiederholung",
        zielSelektor: '[data-testid="tutor-werkstatt"]',
        ausfuehren: () => {
          oeffneHash("#einstellungen/werkstatt");
          return klickeKnopf(/Admin-A\/B-Training/, '[data-testid="tutor-werkstatt"]', 18, "Admin-A/B-Training");
        },
      },
      {
        id: "neu-bloch-3d-abfrage-kacheln",
        titel: "Neu: 3D Bloch-/Poincaré-Kugel + 3 Abfrage-Kacheln (Sortieren · Abgleich · Fehler) + ‚+ Neue Vorlage‘",
        beschreibung: "Öffnet Einstellungen → Tutor-Werkstatt → Vorlagen-Katalog: jetzt 21 wachsende Grund- & Untertypen inkl. drehbarer 3D Bloch-/Poincaré-Kugel, Sortieren (Parsons), Wellen-Regler-Abgleich, Fehler-Finden + ‚+ Neue Vorlage / Untertyp‘ direkt ins Repo.",
        fixMarker: "3D Bloch + Abfragen + Wachsend",
        zielSelektor: '[data-testid="tutor-werkstatt"]',
        ausfuehren: () => {
          oeffneHash("#einstellungen/werkstatt");
          const c1 = klickeKnopf(/Vorlagen-Katalog|Template Catalog/, '[data-testid="tutor-werkstatt"]', 18, "Vorlagen-Katalog");
          const t = window.setTimeout(() => {
            klickeKnopf(/3D Bloch/, '[data-testid="tutor-werkstatt"]', 14, "3D Bloch-/Poincaré-Kugel");
          }, 260);
          return () => {
            c1();
            window.clearTimeout(t);
          };
        },
      },
      {
        id: "fix-design-eckig-tabs-klein-pfeile",
        titel: "Fix: Design ent-KI-t (schlanke Tabs, eckigere Karten, 90°-klickbare Pfeile, stärkeres Gehirn-Wachstum)",
        beschreibung: "Alle Tabs (Gehirn, Flowchart, Tutor-Werkstatt) jetzt schlank (28 px) statt 44-px-Klötze, Karten/Tags eckiger im Notebook-Stil, Architektur-Pfeile in Übersicht jetzt sauber 90°-orthogonal & klickbar, 3D-Gehirn-Wachstum mit bleibender Leuchtspur & Doppel-Wellenring.",
        fixMarker: "Schlanke Tabs + 90°-Pfeile",
        zielSelektor: '[data-testid="tutor-werkstatt"]',
        ausfuehren: () => {
          oeffneHash("#einstellungen/werkstatt");
          return klickeKnopf(/^Übersicht$|^Overview$/, '[data-testid="tutor-werkstatt"]', 16, "Übersicht");
        },
      },
      {
        id: "neu-strukturierte-lektion-uebung",
        titel: "Neu: Lektion mit Punkte-Leiste, Kapitel-Spalten (links↔rechts), gestapelten Kacheln, Zeigen & ‚↓ In Lektion‘",
        beschreibung: "Links: echte Kapitel-Spalten (per Punkte-Leiste, ‹/› oder Klick wechselbar) mit mehreren Kacheln vertikal (oben↕unten), ohne vorzeitiges Merken & ohne extra Skriptum-Kasten. Dazu ‚◎ Zeigen‘-Werkzeug. Rechts oben: temporäre Tafel mit ‚↓ In Lektion‘ (hängt überarbeitete Kachel sauber unten ins Kapitel).",
        fixMarker: "Kapitel-Spalten + ↓ In Lektion",
        zielSelektor: '[data-testid="struktur-flaeche"]',
        ausfuehren: () => {
          messen.weg(DEMO_MESSEN_KEY);
          geheZuOrt("Tutor");
          strukturBus.oeffne("lektion", { kapitelIdx: 0, pdfOffen: false });
          hansKachelBus.oeffne(1, {
            fokus: false,
            zeiger: false,
            kontext: "tutor",
            kontextLabel: "Temporäre Tafel · Kapitel 1",
          });
        },
      },
      {
        id: "fix-messen-breiter-ziehen",
        titel: "Fix: Messen-Fenster jetzt wirklich frei breiter (bis volle Breite) UND schmaler (ab 20 rem) ziehbar",
        beschreibung: "Spezifität .dialog.messen-fenster schlägt jetzt den 560-px-Deckel aus base.css — du kannst die Ecke rechts unten jetzt wirklich beliebig breit und klein ziehen.",
        fixMarker: ".dialog.messen-fenster frei",
        zielSelektor: ".messen-fenster",
        ausfuehren: () => {
          lektionFenster.leere();
          return oeffneDemoMessung(false);
        },
      },
      {
        id: "neu-alle-17-interaktive-ab-kacheln",
        titel: "Neu: ALLE 17 Vorlagen als echte interaktive A/B-Kacheln + direktes Repo-Speichern",
        beschreibung: "Öffnet Einstellungen → Tutor-Werkstatt → Admin-A/B-Training: Alle 17 Grundtypen haben jetzt echte interaktive A/B-Paare (mit Live-Reglern/Schritten). ‚Als Standard speichern‘ schreibt direkt in cortex/g2-kalibrierung.json im Repo.",
        fixMarker: "17/17 echte Kacheln + Repo-JSON",
        zielSelektor: '[data-testid="tutor-werkstatt"]',
        ausfuehren: () => {
          oeffneHash("#einstellungen/werkstatt");
          return klickeKnopf(/Admin-A\/B-Training/, '[data-testid="tutor-werkstatt"]', 18, "Admin-A/B-Training");
        },
      },
      {
        id: "fix-knoepfe-klein-abschluss-stabil",
        titel: "Fix: Riesige Knöpfe weg (min-height: 0) + Gehirn-Abschluss 1-zeilig ohne Sprung",
        beschreibung: "Alle Cortex- & Kachel-Buttons (.cw-knopf 28 px, .cw-mini-knopf 22 px) jetzt schlank statt 44 px. Oben im Gehirn steht eine kompakte 1-Zeilen-Liste (auch für mehrere Lektionen): Klick auf ‚Abschließen‘ spielt das Wachstum ab, nichts hüpft — ‚Fertig ✓‘ blendet die Zeile aus.",
        fixMarker: "Schlanke Buttons · 0 px Sprung",
        zielSelektor: '[data-testid="cortex-werkstatt"]',
        ausfuehren: () => {
          geheZuOrt("Gehirn");
          return klickeKnopf(/^Gehirn$|^Brain$/, '[data-testid="cortex-werkstatt"]', 14, "Gehirn");
        },
      },
      {
        id: "fix-overview-ab-routing",
        titel: "Fix: Tutor-Werkstatt Übersicht → Individuelles A/B springt ins Gehirn, Admin bleibt hier",
        beschreibung: "In Einstellungen → Tutor-Werkstatt → Übersicht führt ‚Individuelles A/B (im Gehirn) →‘ jetzt sauber zurück ins Gehirn, während ‚Admin-A/B hier öffnen‘ in der Werkstatt bleibt.",
        fixMarker: "A/B-Routing sauber getrennt",
        zielSelektor: '[data-testid="tutor-werkstatt"]',
        ausfuehren: () => {
          oeffneHash("#einstellungen/werkstatt");
          return klickeKnopf(/^Übersicht$|^Overview$/, '[data-testid="tutor-werkstatt"]', 16, "Übersicht");
        },
      },
      {
        id: "fix-tafel-kontext-zurueck-weiter",
        titel: "Neu: Tafel an Dokument/Lektion gebunden (wandert nicht mehr mit) + ‹ Zurück / Weiter ›",
        beschreibung: "Jede Ansicht (PDF in Dateien vs. Lektion im Tutor) hat jetzt ihre eigene Tafel — sie wandert beim Wechsel nicht mehr mit. In der Tafel gibt es oben jetzt ‹ / › zum Blättern statt überflüssigem Fokus-Knopf.",
        fixMarker: "Eigene Tafel + ‹ / ›",
        zielSelektor: '[data-testid="hans-kachel-buehne"]',
        ausfuehren: () => {
          void oeffneEchtesPdfUndKachel(1, { fokus: false, zeiger: false });
        },
      },
      {
        id: "fix-gehirn-abschluss-unten",
        titel: "Neu: Gehirn — Abschluss-Banner oben (ausblendbar) · Wachstum & Zeitraum unten am 3D-Gehirn",
        beschreibung: "Oben im Gehirn steht jetzt nur noch das klare Abschluss-Banner (bestätigen → abgehakt → ausblenden). ‚Wachstum abspielen‘ und ‚Letzte Lektion · 7 Tage · Gesamt‘ liegen sauber unten am 3D-Gehirn und im Vollbild.",
        fixMarker: "Abschluss oben · Filter am Gehirn",
        zielSelektor: '[data-testid="cortex-werkstatt"]',
        ausfuehren: () => {
          geheZuOrt("Gehirn");
          return klickeKnopf(/^Gehirn$|^Brain$/, '[data-testid="cortex-werkstatt"]', 14, "Gehirn");
        },
      },
      {
        id: "fix-ab-getrennt",
        titel: "Neu: A/B-Training getrennt (Admin nur in Einstellungen · Individuell nur in Gehirn)",
        beschreibung: "Springt direkt in Einstellungen → Tutor-Werkstatt → Admin-A/B-Training (ohne Individuell-Umschalter). In Gehirn → A/B-Training gibt es umgekehrt nur noch Individuelles A/B-Training.",
        fixMarker: "Admin vs. Individuell getrennt",
        zielSelektor: '[data-testid="tutor-werkstatt"]',
        ausfuehren: () => {
          oeffneHash("#einstellungen/werkstatt");
          return klickeKnopf(/Admin-A\/B-Training/, '[data-testid="tutor-werkstatt"]', 18, "Admin-A/B-Training");
        },
      },
      {
        id: "fix-mc-rot-gruen",
        titel: "Fix: Multiple Choice jetzt klar Rot (✗) & Grün (✓)",
        beschreibung: "Öffnet Messen und wählt oben eine falsche Antwort (Rot ✗) und unten die richtige Antwort (Grün ✓), damit du beide Zustände sofort siehst.",
        fixMarker: "MC Rot ✗ & Grün ✓",
        zielSelektor: ".messen-fenster",
        ausfuehren: () => {
          lektionFenster.leere();
          const c1 = oeffneDemoMessung(false);
          const t1 = window.setTimeout(() => {
            klickeSelektor(".messen-fenster .messen-frage:nth-child(1) .messen-option:nth-child(2)", "Falsch (Rot)", 12);
          }, 220);
          const t2 = window.setTimeout(() => {
            klickeSelektor(".messen-fenster .messen-frage:nth-child(2) .messen-option:nth-child(2)", "Richtig (Grün)", 12);
          }, 420);
          return () => {
            c1();
            window.clearTimeout(t1);
            window.clearTimeout(t2);
          };
        },
      },
      {
        id: "fix-vorwissen-im-tutor",
        titel: "Fix: Zettel ‚Vorwissen‘ jetzt live oben im Tutor (kompakt & einklappbar) + Flowchart Esc",
        beschreibung: "Blendet den echten Vorwissen-Zettel jetzt sofort kompakt & einklappbar ganz oben im Tutor ein (Kreise anklickbar, Kopfzeile klappt ihn auf 1 Zeile zu — Whiteboard-Randspalte bleibt frei). Im Flowchart schließt Esc jetzt zuerst die offene Kachel und erst beim 2. Esc das Vollbild.",
        fixMarker: "Vorwissen im Tutor + Esc-Stufen",
        zielSelektor: '[data-testid="zettel-tutor"]',
        ausfuehren: () => {
          messen.weg(DEMO_MESSEN_KEY);
          geheZuOrt("Tutor");
          devZettelVorschau.setze({
            zettelart: "vorwissen",
            offen: true,
            eintraege: [
              { eintrag: "dev-v1", text: "Snellius-Brechungsgesetz", stand: "sitzt", nummer: null, kachel: null, abgehakt: true },
              { eintrag: "dev-v2", text: "p- & s-Polarisation", stand: "unsicher", nummer: null, kachel: null, abgehakt: false },
              { eintrag: "dev-v3", text: "Brewster-Bedingung (90°)", stand: "neu", nummer: null, kachel: null, abgehakt: false },
            ],
          });
          return () => {
            devZettelVorschau.setze(null);
          };
        },
      },
      {
        id: "fix-dashboard-hell-vorn",
        titel: "Fix: Dashboard ungedimmt im Vordergrund + Test-Knöpfe nur im Dashboard",
        beschreibung: "Pop-up-Schleier, Vollbild & Startbild enden jetzt strikt links vom Dashboard (inset: 0 280px 0 0) — Dashboard bleibt immer hell & anklickbar. Test-Knöpfe (▶ Tutor-Maus, ▶ G5-Synapse) sind raus aus der echten UI und liegen oben im Dashboard.",
        fixMarker: "Dashboard hell + UI sauber",
        ausfuehren: () => {
          lektionFenster.oeffne({});
        },
      },
      {
        id: "fix-home-rechter-punkt",
        titel: "Fix: Home — Karte beim rechtesten Punkt direkt darunter zentriert",
        beschreibung: "Clamp auf der Lichterkette-Karte entfernt, sodass die Karte auch beim allerrechtesten Punkt exakt mittig unter diesem Punkt sitzt.",
        fixMarker: "Rechter Punkt exakt zentriert",
        zielSelektor: ".lichterkette",
        ausfuehren: () => {
          geheZuOrt("Home");
        },
      },
      {
        id: "fix-flowchart-knoepfe-klein",
        titel: "Fix: Flowchart-Zoom-Knöpfe schlank (24 px) + 3D-Gehirn als transparente 3D-Glashülle",
        beschreibung: "− / 100 % / + / Alles sehen / Vollbild im Flowchart jetzt schlank (24 px). Im 3D-Gehirn ersetzt eine transparente 3D-Fresnel-Glasoberfläche den flachen 2D-Rand.",
        fixMarker: "24-px-Knöpfe + 3D-Glashülle",
        zielSelektor: '[data-testid="cortex-werkstatt"]',
        ausfuehren: () => {
          geheZuOrt("Gehirn");
          return klickeKnopf(/^Flowchart$/, '[data-testid="cortex-werkstatt"]', 16, "Flowchart");
        },
      },
      {
        id: "neu-feynman-links-rechts",
        titel: "Feynman-Modus Links/Rechts (Haken + Unterfragen · Zusammenfassung) + Chat-MC",
        beschreibung: "Im Messen-Pop-up: Multiple Choice im Chat-A/B/C-Stil PLUS Feynman-Modus zweispaltig — links 3 Vorwissen-Punkte mit Live-Haken & Unterfragen bei Unsicherheit, rechts Stimme/Text + erkannte Zusammenfassung. G5-Synapse oben rechts animiert erst beim Verbinden/Klick.",
        fixMarker: "Feynman Links/Rechts + G5 bei Klick",
        frage: "Passt diese Links/Rechts-Aufteilung im Feynman-Modus inkl. Haken, Unterfragen & Zusammenfassung?",
        zielSelektor: ".messen-fenster",
        ausfuehren: () => {
          const c1 = oeffneDemoMessung(true);
          const t = window.setTimeout(() => {
            klickeKnopf(/Per Stimme erklären/, ".messen-fenster", 12, "Stimme testen");
          }, 260);
          return () => {
            c1();
            window.clearTimeout(t);
          };
        },
      },
      {
        id: "fix-dashboard-immer-vorn",
        titel: "Fix: Dashboard immer im Vordergrund (über Pop-ups, Vollbild & Startbild)",
        beschreibung: "Das orange Dashboard rechts liegt jetzt auf --z-entwicklung und alle Pop-ups, Vollbild-Ansichten & sogar die Start-Animation bleiben sauber links davon (right: 280px) — Dashboard bleibt immer erreichbar.",
        fixMarker: "Dashboard immer vorn",
        ausfuehren: () => {
          lektionFenster.oeffne({});
        },
      },
      {
        id: "fix-coach-ultrakompakt",
        titel: "Fix: Schreib-Coach + Wortersetzung ultrakompakt (öffnet echtes .md-File)",
        beschreibung: "Öffnet direkt eine echte Markdown-Datei: .auswahl-Stufen (19 px), Wortersetzungs-Tooltip (kompakt statt riesig) & Coach-Leiste verschlankt, Lektion/Übung entfernt.",
        fixMarker: "Coach & Wortersetzung kompakt",
        zielSelektor: ".explorer-md-coach",
        ausfuehren: () => {
          void oeffneEchteMdDatei();
        },
      },
      {
        id: "neu-synapse-bei-klick",
        titel: "Neu: ‚Merken‘ kompakt + G5-Synapse erst bei Klick/Verbindung",
        beschreibung: "Alle Kacheln (Lösung & Merken) jetzt einheitlich ruhig & kompakt. Die G5-Synapse oben rechts (780 ms wellender Faden → gerade Linie) startet erst, wenn die Verbindung wirklich Klick macht (Klick auf ‚G5 verbinden‘ zum Testen).",
        fixMarker: "Merken kompakt · G5 erst bei Klick",
        zielSelektor: '[data-testid="synapse-verknuepfung"]',
        ausfuehren: () => {
          void oeffneEchtesPdfUndKachel(3, { fokus: false, zeiger: false });
        },
      },
      {
        id: "fix-lektion-scrollbar-marke",
        titel: "Fix: Lektion erstellen Scrollbar am Rand + Marke ‚wartet‘ gelb statt rot",
        beschreibung: "Scrollbar in ‚Lektion erstellen‘ liegt jetzt sauber rechts am Rand (schneidet Suche & PDF-Vorschau nicht mehr) und die Kopf-Marke für ‚Beantworten / wartet‘ ist jetzt gelb (--x3) statt rot (--bad) wie ein Fehler.",
        fixMarker: "Scrollbar + Marke gelb",
        zielSelektor: ".lektion-fenster",
        ausfuehren: () => {
          lektionFenster.oeffne({});
        },
      },
      {
        id: "neu-echte-kachel-buehne-v2",
        titel: "Echte 50/50-Kachel-Bühne + echte Tutor-Maus + Voice-Fokus (direkt im Tutor)",
        beschreibung: "Kein Fake-Modal: Öffnet links das echte blatt-optik.pdf im PdfFenster und rechts oben die ziehbare HTML-Kachel-Bühne mit echter Tutor-Maus (brett-maus PDF ↔ Kachel), Voice-Fokus & vertikalen Punkten direkt über dem echten Tutor-Chat.",
        fixMarker: "1:1 in HansLeiste + echte Maus",
        zielSelektor: '[data-testid="hans-kachel-buehne"]',
        ausfuehren: () => {
          void oeffneEchtesPdfUndKachel(1, { fokus: false, zeiger: true });
        },
      },
      {
        id: "neu-flowchart-90grad-v2",
        titel: "90°-Flowchart-Canvas: Aufklappen direkt an der Box + KI-Modelle sichtbar",
        beschreibung: "Klick auf jede Box (auch G1–G6) vergrößert sie direkt am Platz als Detail-Karte, plus klare Modell-Anzeige (Sonnet/Opus/Pro für Tutor, Flash/Haiku für Reflector, pro Modell-ID in G3).",
        fixMarker: "Aufklappen + Modelle",
        zielSelektor: '[data-testid="cortex-werkstatt"]',
        ausfuehren: () => {
          geheZuOrt("Gehirn");
          return klickeKnopf(/^Flowchart$/, '[data-testid="cortex-werkstatt"]', 16, "Flowchart");
        },
      },
      {
        id: "fix-gehirn-aussenhuelle",
        titel: "3D-Gehirn: Klare Außenhülle (ohne Gitter), kein gelber Kern, wabernde Synapsen, dunkles Vollbild",
        beschreibung: "Innen-Gitter komplett entfernt — stattdessen glatte, klar definierte Außenhülle (Großhirn, Kleinhirn, Hirnstamm), großer gelber Fleck in der Mitte weg, leise wabernde Synapsen-Impulse (~16 fps) & farblich konsistentes dunkles Vollbild-Glas.",
        fixMarker: "Außenhülle + Impulse + Vollbild",
        zielSelektor: '[data-testid="cortex-werkstatt"]',
        ausfuehren: () => {
          geheZuOrt("Gehirn");
          return klickeKnopf(/^Gehirn$|^Brain$/, '[data-testid="cortex-werkstatt"]', 16, "Gehirn");
        },
      },
      {
        id: "fix-home-kein-ueberlapp",
        titel: "Home: Lichterkette überlappt Fristen/Prüfungen nie mehr",
        beschreibung: "Home-Gitter nutzt jetzt minmax(max-content, 1fr) + fließendes Scrollen auf .home-aufbau: Selbst bei kleinem Fenster rutscht die Lichterkette nie mehr in Fristen & Prüfungen hinein.",
        fixMarker: "Home null Überlappung",
        zielSelektor: ".ansicht.heute",
        ausfuehren: () => {
          geheZuOrt("Home");
        },
      },
      {
        id: "fix-startbild-gelb-scroll",
        titel: "Start-Animation in Dunkelmodus-Gelb (#e0b56c) + ohne Scrollbar",
        beschreibung: "Startbild-Akzent & Nebel auf warmes Dunkelmodus-Gelb (#e0b56c) umgestellt; unterliegende Scrollbars werden während der Start-Animation komplett ausgeblendet (position: fixed, Maske erst beim Öffnen).",
        fixMarker: "Gelb + keine Scrollbar",
        ausfuehren: () => {
          geheZuOrt("Home");
        },
      },
      {
        id: "fix-gehirn-lod-wachstum",
        titel: "Fix: 3D-Gehirn (Zoom-Stufen, PDF-Zoom ohne Drehung, 4-Stufen-Wachstum)",
        beschreibung: "3 Zoom-Stufen (Überblick < 95 % → Themen → Detail ≥ 135 % blenden Details dynamisch ein/aus), Drehung entfernt, PDF-Stil Zoom (− / % / + / Reset) und echtes 4-Phasen-‚Wachstum abspielen‘ (G5 → G6 → G4 → G3 mit wanderndem Impuls & Live-Anzeige).",
        fixMarker: "Fix: LOD + Wachstum 1→4",
        zielSelektor: '[data-testid="cortex-werkstatt"]',
        ausfuehren: () => {
          geheZuOrt("Gehirn") || geheZuOrt("Brain");
          return klickeKnopf(/^Gehirn$|^Brain$/, '[data-testid="cortex-werkstatt"]');
        },
      },
      {
        id: "fix-gehirn-3d-perf",
        titel: "Fix: 3D-Gehirn Leistung, kleine Neuronen & echtes Vollbild",
        beschreibung: "0 % CPU im Leerlauf (On-Demand-Render + Sprite-Cache, Auto-Drehung standardmäßig aus), feinere kleinere Neuronen, kompakte 26-px-Knöpfe und echtes Vollbild über die ganze App (schwarze Fläche, HUD oben links, schlanker Inspektor rechts).",
        fixMarker: "Fix: 0% CPU + echtes Vollbild",
        zielSelektor: '[data-testid="cortex-werkstatt"]',
        ausfuehren: () => {
          geheZuOrt("Gehirn") || geheZuOrt("Brain");
          return klickeKnopf(/^Gehirn$|^Brain$/, '[data-testid="cortex-werkstatt"]');
        },
      },
      {
        id: "neu-gehirn-3d-stitch",
        titel: "Neu: 3D-Stitch-Gehirn (G1–G6)",
        beschreibung: "Dein Stitch-3D-Cortex live in Gehirn (ohne Fake-Seitenleiste): farblich getrennte 3D-Lappen für G1–G6, schwebende G1–G6-Marker, 6 Fokus-Pills (drehen die Kamera hin), Synapsen-Verbindungen, Neuron-Inspektor, 1-Klick-Undo & direkter Sprung ins 60-Sek-A/B.",
        fixMarker: "Neu: 3D-Gehirn G1–G6",
        zielSelektor: '[data-testid="cortex-werkstatt"]',
        ausfuehren: () => {
          geheZuOrt("Gehirn") || geheZuOrt("Brain");
          return klickeKnopf(/^Gehirn$|^Brain$/, '[data-testid="cortex-werkstatt"]');
        },
      },
      {
        id: "fix-kopfzeile-en",
        titel: "Fix: Kopfzeilen-Symbole auf DE & EN",
        beschreibung: "reiter-links.css nutzt jetzt data-bereich / data-ort statt deutscher aria-labels — Symbole, Reihenfolge (Tutor → Home) & Einstellungen funktionieren jetzt auf Deutsch UND Englisch.",
        fixMarker: "Fix: Symbole DE + EN",
        zielSelektor: ".kopfzeile",
        ausfuehren: () => {
          geheZuOrt("Home");
        },
      },
      {
        id: "fix-coach-meldung",
        titel: "Fix: Schreib-Coach Fehlermeldung",
        beschreibung: "In Dateien/Notizen bekommt eine lange KI-Meldung (.coach-meldung) jetzt eine eigene volle Zeile statt vertikal zwischen Grammatik & Wortzahl zerquetscht zu werden.",
        fixMarker: "Fix: Coach-Zeile sauber",
        zielSelektor: ".coach-zeile",
        ausfuehren: () => {
          geheZuOrt("Dateien") || geheZuOrt("Files");
        },
      },
      {
        id: "neu-testvault-daten",
        titel: "Neu: Test-Vault Beispieldaten (Home)",
        beschreibung: "3 Prüfungstermine (Jan/Feb), aktuelle Übungsblatt-Abgaben (14./17./21. 12.), Wintersemester-Testplan mit Wochen-Posten & 3 Fristen/To-dos für Home ergänzt.",
        fixMarker: "Neu: Home & Kalender voll",
        zielSelektor: ".ansicht.heute",
        ausfuehren: () => {
          geheZuOrt("Home");
        },
      },
      {
        id: "fix-uebersicht-alt",
        titel: "Fix: Alte Cortex-Übersicht in Werkstatt",
        beschreibung: "Die originale 4-Spalten-Architektur-Karte, 2-spaltige Kategorisierung (Playbook + 17 Vorlagen), G1–G6 Inspektor & Zugriffs-Matrix sind zurück in Tutor-Werkstatt → Übersicht.",
        fixMarker: "Fix: Alte Übersicht zurück",
        zielSelektor: '[data-testid="tutor-werkstatt"]',
        ausfuehren: () => {
          oeffneHash("#einstellungen/werkstatt");
          return klickeKnopf(/^Übersicht$|^Overview$/, '[data-testid="tutor-werkstatt"]');
        },
      },
      {
        id: "neu-einstellungen-8",
        titel: "Neu: Einstellungen 13 → 8 + Symbole",
        beschreibung: "13 Seiten sauber auf 8 Gruppen zusammengelegt (App & Lernen · System & Cortex · App-Info) mit ruhigen einheitlichen Symbolen; alle alten Links funktionieren weiter.",
        fixMarker: "Neu: 8 Gruppen + Symbole",
        zielSelektor: '.einstellungen-index',
        ausfuehren: () => {
          oeffneHash("#einstellungen/darstellung");
        },
      },
      {
        id: "fix-hflow",
        titel: "Fix: Flowchart in Gehirn + verschiebbar",
        beschreibung: "Flowchart ist jetzt eigener Reiter in Gehirn (alte Übersicht wieder in Tutor-Werkstatt). Per Maus ziehen verschiebt die Fläche + Zoom (− / 100% / +) + ⛶ Großansicht.",
        fixMarker: "Fix: Ziehen + Zoom + Reiter",
        zielSelektor: '[data-testid="cortex-werkstatt"]',
        ausfuehren: () => {
          geheZuOrt("Gehirn") || geheZuOrt("Brain");
          return klickeKnopf(/^Flowchart$/, '[data-testid="cortex-werkstatt"]');
        },
      },
      {
        id: "neu-update-popup",
        titel: "Fix: Update-Pop-up (kein Textüberlauf)",
        beschreibung: "Karten-Texte umbrechen sauber + animierte SVGs verbreitert (kein Text mehr außerhalb der Kacheln). Liegt jetzt unter Einstellungen → Über & Updates.",
        fixMarker: "Fix: Kein Textüberlauf",
        ausfuehren: () => {
          oeffneHash("#einstellungen/ueber");
          return klickeKnopf(/Update-Pop-up-Vorschau öffnen/);
        },
      },
      {
        id: "neu-sprache-en",
        titel: "Neu: App-Sprache DE / EN",
        beschreibung: "In Einstellungen → Darstellung gibt es jetzt den Live-Schalter Deutsch / English (Navigation, Einstellungen & Gehirn/Werkstatt schalten sofort um).",
        fixMarker: "Neu: DE / EN Schalter",
        zielSelektor: '#e-aussehen',
        ausfuehren: () => {
          oeffneHash("#einstellungen/darstellung");
        },
      },
      {
        id: "fix-feedback-sort",
        titel: "Fix: Feedback-Sortierknöpfe",
        beschreibung: "bau.css direkt in SeiteFeedback geladen — ‚Datum‘ & ‚Status‘ sind wieder schlanke Tabellenköpfe.",
        fixMarker: "Fix: Sort-Buttons klein",
        zielSelektor: '[data-testid="einstellungen-feedback"]',
        ausfuehren: () => {
          oeffneHash("#einstellungen/feedback");
        },
      },
      {
        id: "neu-pruefstand",
        titel: "Neu: Tutor-Werkstatt Übersicht & Prüfstand",
        beschreibung: "Übersicht ist zurück in Einstellungen → Tutor-Werkstatt, inkl. Live-Assembler (Auto), Playbook, 17 Vorlagen & 1-Klick-System-Prüfstand.",
        fixMarker: "Neu: Übersicht in Werkstatt",
        zielSelektor: '[data-testid="tutor-werkstatt"]',
        ausfuehren: () => {
          oeffneHash("#einstellungen/werkstatt");
          return klickeKnopf(/^Übersicht$|^Overview$/, '[data-testid="tutor-werkstatt"]');
        },
      },
    ],
  },
  {
    id: "pdf-paper",
    bereich: "workflow",
    titel: "PDF, Paper & MD durchgehen",
    kurz: "Echtes PDF/MD + Kachel + echte Tutor-Maus + Voice-Fokus + Merken",
    stufen: [
      {
        id: "pdf-start",
        titel: "1. Echtes PDF + Kachel-Bühne öffnen (50 / 50)",
        beschreibung: "Öffnet links das echte blatt-optik.pdf im echten PdfFenster (genauso mit .md-Dateien nutzbar) und blendet rechts oben die ziehbare HTML-Kachel-Bühne (Kachel 1) über dem echten Tutor-Chat ein.",
        zielSelektor: '[data-testid="hans-kachel-buehne"]',
        ausfuehren: () => {
          void oeffneEchtesPdfUndKachel(0, { fokus: false, zeiger: false });
        },
      },
      {
        id: "pdf-zeigen",
        titel: "2. Echte Tutor-Maus gleitet vom PDF → auf Kachel 2 (Brewster)",
        beschreibung: "Nutzt Brainfogs echte Whiteboard-Maus (brett-maus + Kreide-Kreis): Sie startet links auf dem offenen PDF/MD und gleitet nahtlos rüber auf die Brewster-Kachel rechts!",
        zielSelektor: '[data-testid="hans-kachel-buehne"]',
        ausfuehren: () => {
          void oeffneEchtesPdfUndKachel(1, { fokus: false, zeiger: true });
        },
      },
      {
        id: "pdf-voice-fokus",
        titel: "3. Voice-Fokus (Chat klein, Kachel groß)",
        beschreibung: "Aktiviert ‚Fokus‘: Der Tutor-Chat unten klappt auf die kompakte Sprach-/Eingabeleiste zusammen, damit die ganze Spalte für Kachel & Tutor-Maus frei wird.",
        zielSelektor: '[data-testid="hans-kachel-buehne"]',
        ausfuehren: () => {
          void oeffneEchtesPdfUndKachel(1, { fokus: true, zeiger: true });
        },
      },
      {
        id: "pdf-loesung",
        titel: "4. Punkt 3 rechts → Lösungskachel (zurück 50/50)",
        beschreibung: "Schaltet zurück auf 50/50 (Kachel + normaler Tutor-Chat) und springt auf die 3-Schritt-Lösungskachel.",
        zielSelektor: '[data-testid="hans-kachel-loesung"]',
        ausfuehren: () => {
          void oeffneEchtesPdfUndKachel(2, { fokus: false, zeiger: false });
        },
      },
      {
        id: "pdf-abschluss",
        titel: "5. Merken & G5-Synapse oben rechts",
        beschreibung: "Zeigt Kachel 4 (‚Merken‘) und feuert die schnelle G5-Synapse-Animation oben rechts (per ‚▶ G5-Synapse‘ oben im Dashboard jederzeit wiederholbar).",
        zielSelektor: '[data-testid="synapse-verknuepfung"]',
        ausfuehren: () => {
          void oeffneEchtesPdfUndKachel(3, { fokus: false, zeiger: false });
          hansKachelBus.verbindeG5();
        },
      },
    ],
  },
  {
    id: "cortex-anpassung",
    bereich: "workflow",
    titel: "Cortex-Anpassung & A/B-Training",
    kurz: "Klickt live durch Gehirn → Curator → A/B → Assembler → Flowchart",
    stufen: [
      {
        id: "cx-gehirn",
        titel: "1. Lektion im 3D-Gehirn abschließen (Auto-Klick)",
        beschreibung: "Öffnet das 3D-Gehirn und klickt live ‚Lektion „Brewster-Winkel“ abschließen‘, damit die aktualisierten Regionen (Optik +1 · 3 Bereiche) sofort aufleuchten.",
        zielSelektor: '[data-testid="cortex-werkstatt"]',
        ausfuehren: () => {
          geheZuOrt("Gehirn");
          const c1 = klickeKnopf(/^Gehirn$|^Brain$/, '[data-testid="cortex-werkstatt"]', 12, "Gehirn");
          const t = window.setTimeout(() => {
            klickeKnopf(/Brewster-Winkel.*abschließen/, '[data-testid="cortex-werkstatt"]', 12, "Lektion abschließen");
          }, 220);
          return () => {
            c1();
            window.clearTimeout(t);
          };
        },
      },
      {
        id: "cx-curator",
        titel: "2. Curator-Vorschlag prüfen (Auto vs. Dein OK)",
        beschreibung: "Öffnet ‚Curator & Rückfragen‘ und markiert den geschützten G1/G2-Vorschlag mit ‚Übernehmen / Ablehnen‘ (während Persönliches automatisch läuft).",
        zielSelektor: '[data-testid="cortex-werkstatt"]',
        ausfuehren: () => {
          geheZuOrt("Gehirn");
          return klickeKnopf(/Curator/, '[data-testid="cortex-werkstatt"]', 16, "Curator öffnen");
        },
      },
      {
        id: "cx-ab-nutzer",
        titel: "3. 60-Sek-A/B-Training: Variante B live wählen",
        beschreibung: "Öffnet A/B-Training und klickt live auf Variante B, damit du sofort Confidence-Level, Feedback-Feld und die verzweigte neue Runde siehst.",
        zielSelektor: '[data-testid="cortex-werkstatt"]',
        ausfuehren: () => {
          geheZuOrt("Gehirn");
          const c1 = klickeKnopf(/A\/B-Training/, '[data-testid="cortex-werkstatt"]', 14, "A/B-Training");
          const t = window.setTimeout(() => {
            klickeKnopf(/Variante B|B ist besser|B wählen/, '[data-testid="cortex-werkstatt"]', 14, "Variante B gewählt");
          }, 260);
          return () => {
            c1();
            window.clearTimeout(t);
          };
        },
      },
      {
        id: "cx-assembler",
        titel: "4. Live-Assembler: Modus & Token-Paket prüfen",
        beschreibung: "Springt in Einstellungen → Tutor-Werkstatt → Live-Assembler und schaltet live auf ein Thema/Szenario, um das < 3.000-Token-Paket zu sehen.",
        zielSelektor: '[data-testid="tutor-werkstatt"]',
        ausfuehren: () => {
          oeffneHash("#einstellungen/werkstatt");
          return klickeKnopf(/Live-Assembler/, '[data-testid="tutor-werkstatt"]', 16, "Live-Assembler");
        },
      },
      {
        id: "cx-flowchart",
        titel: "5. 90°-Flowchart: Rückfluss-Pfad live beleuchten",
        beschreibung: "Öffnet das 90°-Flowchart und klickt live das Szenario ‚Nach Abschluss (Reflector → Curator)‘, damit der komplette Feedback-Loop aufleuchtet.",
        zielSelektor: '[data-testid="cortex-werkstatt"]',
        ausfuehren: () => {
          geheZuOrt("Gehirn");
          const c1 = klickeKnopf(/^Flowchart$/, '[data-testid="cortex-werkstatt"]', 14, "Flowchart");
          const t = window.setTimeout(() => {
            klickeKnopf(/Nach Abschluss/, '[data-testid="cortex-werkstatt"]', 14, "Nach-Abschluss-Pfad");
          }, 260);
          return () => {
            c1();
            window.clearTimeout(t);
          };
        },
      },
    ],
  },
  {
    id: "lektion",
    bereich: "workflow",
    titel: "Lektion (fein: Über- & Unter-Steps)",
    kurz: "Erstellen → Messen (Rot/Grün + G5 + Feynman) → 5 Spalten + Punkte + Einkreisen + Tafel-MC → Mindmap → Gehirn",
    stufen: [
      {
        id: "lek-1-1-dialog",
        phase: "Phase 1 · Lektion anlegen",
        titel: "1.1 ‚Lektion erstellen‘ öffnen",
        beschreibung: "Öffnet das echte ‚Lektion erstellen‘-Fenster.",
        zielSelektor: ".lektion-fenster",
        ausfuehren: () => {
          messen.weg(DEMO_MESSEN_KEY);
          lektionFenster.oeffne({});
        },
      },
      {
        id: "lek-1-2-quelle",
        phase: "Phase 1 · Lektion anlegen",
        titel: "1.2 Quelle anhaken (Auto-Klick)",
        beschreibung: "Klappt ‚Weitere Quellen‘ auf und hakt die erste echte Quelle mit Klick-Ring an.",
        zielSelektor: ".lektion-fenster .lektion-quellen",
        ausfuehren: () => {
          if (!document.querySelector(".lektion-fenster")) lektionFenster.oeffne({});
          const t1 = window.setTimeout(() => {
            const det = document.querySelector<HTMLDetailsElement>(".lektion-fenster details.lektion-uebrige");
            if (det && !det.open) det.open = true;
            klickeSelektor('.lektion-fenster .lektion-quellen input[type="checkbox"]', "Quelle gewählt", 12);
          }, 180);
          return () => window.clearTimeout(t1);
        },
      },
      {
        id: "lek-2-1-messen-auf",
        phase: "Phase 2 · Vorwissen messen (MC & Feynman)",
        titel: "2.1 Messen-Pop-up (Multiple Choice) öffnen",
        beschreibung: "Öffnet das frei in Breite & Höhe ziehbare Messen-Fenster mit den überarbeiteten Antwortfeldern.",
        zielSelektor: ".messen-fenster",
        ausfuehren: () => {
          lektionFenster.leere();
          return oeffneDemoMessung(false);
        },
      },
      {
        id: "lek-2-2-mc-rot",
        phase: "Phase 2 · Vorwissen messen (MC & Feynman)",
        titel: "2.2 Falsche Antwort wählen → Rot (✗) + Hinweis",
        beschreibung: "Klickt eine falsche Option an: linker roter Balken, ✗-Abzeichen und Hinweis-Box direkt darunter.",
        zielSelektor: ".messen-fenster .messen-option.falsch",
        ausfuehren: () => {
          if (!document.querySelector(".messen-fenster")) oeffneDemoMessung(false);
          return klickeSelektor(".messen-fenster .messen-frage:nth-child(1) .messen-option:nth-child(2)", "Falsch → Rot", 14);
        },
      },
      {
        id: "lek-2-3-mc-gruen",
        phase: "Phase 2 · Vorwissen messen (MC & Feynman)",
        titel: "2.3 Richtige Antwort wählen → Grün (✓) + Hinweis",
        beschreibung: "Korrigiert auf die richtige Antwort: wird sofort grün (✓) mit Bestätigung.",
        zielSelektor: ".messen-fenster .messen-option.richtig",
        ausfuehren: () => {
          if (!document.querySelector(".messen-fenster")) oeffneDemoMessung(false);
          return klickeSelektor(".messen-fenster .messen-frage:nth-child(1) .messen-option:nth-child(3)", "Richtig → Grün", 14);
        },
      },
      {
        id: "lek-2-4-mc-g5",
        phase: "Phase 2 · Vorwissen messen (MC & Feynman)",
        titel: "2.4 Frage 2 richtig → G5-Synapse-Simulation oben rechts",
        beschreibung: "Beantwortet Frage 2 richtig (90°) → oben rechts verbindet sich die G5-Synapse sichtbar (Welle zieht sich gerade).",
        zielSelektor: ".messen-fenster .messen-kopf-rechts",
        ausfuehren: () => {
          if (!document.querySelector(".messen-fenster")) oeffneDemoMessung(false);
          const c1 = klickeSelektor(".messen-fenster .messen-frage:nth-child(1) .messen-option:nth-child(3)", "Frage 1 ✓", 10);
          const t = window.setTimeout(() => {
            klickeSelektor(".messen-fenster .messen-frage:nth-child(2) .messen-option:nth-child(2)", "Frage 2 ✓ → G5", 12);
          }, 180);
          return () => {
            c1();
            window.clearTimeout(t);
          };
        },
      },
      {
        id: "lek-2-5-feynman",
        phase: "Phase 2 · Vorwissen messen (MC & Feynman)",
        titel: "2.5 Variante Feynman-Modus (Haken links, Stimme/Text rechts)",
        beschreibung: "Wechselt in den Feynman-Modus und startet die Beispiel-Stimme: links erscheinen Haken & Unterfrage, rechts Zusammenfassung.",
        zielSelektor: '[data-testid="messen-feynman"]',
        ausfuehren: () => {
          const c1 = oeffneDemoMessung(true);
          const t = window.setTimeout(() => {
            klickeKnopf(/Per Stimme erklären/, ".messen-fenster", 12, "Stimme testen");
          }, 260);
          return () => {
            c1();
            window.clearTimeout(t);
          };
        },
      },
      {
        id: "lek-3-1-spalte1",
        phase: "Phase 3 · Strukturierte Lektion (Spalten 1–5 & Tafel)",
        titel: "3.1 Spalte 1 öffnet (oben nur Spalten 1–5, links 4 echte Kacheln)",
        beschreibung: "Zoomt voll auf Spalte 1 mit 4 echten interaktiven Kacheln (Strahlengang, Brewster-Geometrie, Reflexions-Plot, Feldvektoren).",
        zielSelektor: '[data-testid="struktur-flaeche"]',
        ausfuehren: () => {
          messen.weg(DEMO_MESSEN_KEY);
          geheZuOrt("Tutor");
          hansKachelBus.schliesse("tutor");
          strukturBus.oeffne("lektion", { kapitelIdx: 0 });
        },
      },
      {
        id: "lek-3-2-kachel-punkte",
        phase: "Phase 3 · Strukturierte Lektion (Spalten 1–5 & Tafel)",
        titel: "3.2 Rechte Kachel-Punkte: Kachel 1 → Kachel 2 weiterklicken",
        beschreibung: "Nutzt die vertikale Punkte-Leiste rechts am Rand (direkt neben dem Tutor) um zur nächsten Kachel runterzuspringen.",
        zielSelektor: ".sf-kachel-rail",
        ausfuehren: () => {
          messen.weg(DEMO_MESSEN_KEY);
          geheZuOrt("Tutor");
          strukturBus.oeffne("lektion", { kapitelIdx: 0 });
          const t = window.setTimeout(() => {
            window.dispatchEvent(new CustomEvent("brainfog:lektion-aktion", { detail: { kachelIdx: 1 } }));
          }, 160);
          return () => window.clearTimeout(t);
        },
      },
      {
        id: "lek-3-3-einkreisen",
        phase: "Phase 3 · Strukturierte Lektion (Spalten 1–5 & Tafel)",
        titel: "3.3 ‚◎ Zeigen‘: Stelle auf Kachel 2 einkreisen",
        beschreibung: "Aktiviert ‚◎ Zeigen (Einkreisen)‘ und zieht einen Kreide-Kreis direkt um die 90°-Stelle der Kachel — du kannst danach selbst weiter einkreisen.",
        zielSelektor: ".sf-zeigen-balken",
        ausfuehren: () => {
          messen.weg(DEMO_MESSEN_KEY);
          geheZuOrt("Tutor");
          strukturBus.oeffne("lektion", { kapitelIdx: 0 });
          const t = window.setTimeout(() => {
            window.dispatchEvent(new CustomEvent("brainfog:lektion-aktion", { detail: { kachelIdx: 1, demoKreis: true } }));
          }, 180);
          return () => window.clearTimeout(t);
        },
      },
      {
        id: "lek-3-4-tafel-mc",
        phase: "Phase 3 · Strukturierte Lektion (Spalten 1–5 & Tafel)",
        titel: "3.4 Tafel über Tutor: Multiple-Choice-Nachfrage (nicht in Lektion!)",
        beschreibung: "Öffnet über dem Tutor die temporäre Tafel mit einer MC-Nachfrage — so bleibt die Lektion links sauber und ruhig.",
        zielSelektor: '[data-testid="hans-kachel-mc"]',
        ausfuehren: () => {
          messen.weg(DEMO_MESSEN_KEY);
          geheZuOrt("Tutor");
          strukturBus.oeffne("lektion", { kapitelIdx: 0 });
          hansKachelBus.oeffne(4, {
            fokus: false,
            zeiger: false,
            kontext: "tutor",
            kontextLabel: "Tafel-Nachfrage · Spalte 1",
          });
        },
      },
      {
        id: "lek-3-5-tafel-uebernehmen",
        phase: "Phase 3 · Strukturierte Lektion (Spalten 1–5 & Tafel)",
        titel: "3.5 Tafel-Skizze per ‚↓ In Lektion‘ in Spalte 1 schieben",
        beschreibung: "Zeigt auf der Tafel die Brewster-Skizze und übernimmt sie per Klick auf ‚↓ In Lektion‘ unten ins aktuelle Kapitel.",
        zielSelektor: '[data-testid="hans-kachel-buehne"]',
        ausfuehren: () => {
          geheZuOrt("Tutor");
          strukturBus.oeffne("lektion", { kapitelIdx: 0 });
          hansKachelBus.oeffne(1, {
            fokus: false,
            zeiger: false,
            kontext: "tutor",
            kontextLabel: "Temporäre Tafel · Spalte 1",
          });
          const t = window.setTimeout(() => {
            klickeKnopf(/In Lektion/, '[data-testid="hans-kachel-buehne"]', 12, "↓ In Lektion");
          }, 260);
          return () => window.clearTimeout(t);
        },
      },
      {
        id: "lek-3-6-spalte2",
        phase: "Phase 3 · Strukturierte Lektion (Spalten 1–5 & Tafel)",
        titel: "3.6 Spalte nach rechts → Spalte 2 (Polarisation & 3D-Kugel)",
        beschreibung: "Wechselt waagerecht nach rechts auf Spalte 2 (s vs. p, 3D Poincaré-/Bloch-Kugel, Phasor).",
        zielSelektor: '[data-testid="struktur-flaeche"]',
        ausfuehren: () => {
          geheZuOrt("Tutor");
          hansKachelBus.schliesse("tutor");
          strukturBus.oeffne("lektion", { kapitelIdx: 1 });
        },
      },
      {
        id: "lek-3-7-spalte5-g5",
        phase: "Phase 3 · Strukturierte Lektion (Spalten 1–5 & Tafel)",
        titel: "3.7 Spalte 5 → Merken & G5-Synapse verknüpfen",
        beschreibung: "Springt zu Spalte 5 (Ordnen, 3D-Feld, Merken) und zeigt die G5-Verknüpfung erst am Ende der Lektion.",
        zielSelektor: '[data-testid="struktur-flaeche"]',
        ausfuehren: () => {
          geheZuOrt("Tutor");
          strukturBus.oeffne("lektion", { kapitelIdx: 4 });
          const t = window.setTimeout(() => {
            window.dispatchEvent(new CustomEvent("brainfog:lektion-aktion", { detail: { kachelIdx: 2 } }));
          }, 160);
          return () => window.clearTimeout(t);
        },
      },
      {
        id: "lek-4-1-mindmap",
        phase: "Phase 4 · Abschluss & Gehirn",
        titel: "4.1 Übersichts-Whiteboard (Mindmap aus allen 5 Spalten)",
        beschreibung: "Erzeugt aus allen 5 Spalten die Gesamt-Übersicht — von hier kannst du in jede Spalte zurückspringen oder endgültig abschließen.",
        zielSelektor: '[data-testid="struktur-flaeche"]',
        ausfuehren: () => {
          geheZuOrt("Tutor");
          hansKachelBus.schliesse("tutor");
          strukturBus.oeffne("mindmap", { kapitelIdx: 4 });
        },
      },
      {
        id: "lek-4-2-gehirn",
        phase: "Phase 4 · Abschluss & Gehirn",
        titel: "4.2 Endgültig abschließen → Gehirn & Wachstum abspielen",
        beschreibung: "Springt ins Gehirn (Cortex) und spielt das 3D-Wachstum mit Leuchtspur & Wellenring ab.",
        zielSelektor: '[data-testid="cortex-werkstatt"]',
        ausfuehren: () => {
          hansKachelBus.schliesse("tutor");
          strukturBus.schliesse();
          geheZuOrt("Gehirn");
          const c1 = klickeKnopf(/^Gehirn$|^Brain$/, '[data-testid="cortex-werkstatt"]', 12, "Gehirn");
          const t = window.setTimeout(() => {
            klickeKnopf(/Wachstum abspielen/, '[data-testid="cortex-werkstatt"]', 12, "Wachstum abspielen");
          }, 260);
          return () => {
            c1();
            window.clearTimeout(t);
          };
        },
      },
    ],
  },
  {
    id: "uebung",
    bereich: "workflow",
    titel: "Übung & Theorie (fein: Über- & Unter-Steps)",
    kurz: "Blatt → Messen → Spalte 1 Theorie (wie Lektion) → Spalte 2 Lösungsblatt (Stufe für Stufe + Tafel-Hilfe) → Gehirn",
    stufen: [
      {
        id: "ueb-1-1-dialog",
        phase: "Phase 1 · Übung anlegen",
        titel: "1.1 ‚Übung + Theorie‘ öffnen",
        beschreibung: "Öffnet das echte Übungs-Startfenster (Blatt rechnen + vorgeschaltete Theorie).",
        zielSelektor: ".lektion-fenster",
        ausfuehren: () => {
          messen.weg(DEMO_MESSEN_KEY);
          lektionFenster.oeffne({ uebung: true, theorie: true });
        },
      },
      {
        id: "ueb-1-2-blatt",
        phase: "Phase 1 · Übung anlegen",
        titel: "1.2 Übungsblatt auswählen (Auto-Klick)",
        beschreibung: "Wählt im Übungs-Fenster das erste echte Übungsblatt aus und zeigt mit dem Klick-Ring die Auswahl.",
        zielSelektor: ".lektion-fenster",
        ausfuehren: () => {
          if (!document.querySelector(".lektion-fenster")) lektionFenster.oeffne({ uebung: true, theorie: true });
          const t = window.setTimeout(() => {
            klickeSelektor('.lektion-fenster .lektion-quellen button, .lektion-fenster .lektion-quellen input', "Übungsblatt gewählt", 12);
          }, 220);
          return () => window.clearTimeout(t);
        },
      },
      {
        id: "ueb-2-1-messen-feynman",
        phase: "Phase 2 · Vorwissen prüfen (Messen)",
        titel: "2.1 Vorwissen im Feynman-Modus (Stimme & Haken)",
        beschreibung: "Prüft vor der Theorie kurz die Lücken: links 3 Vorwissen-Punkte mit Haken/Unterfrage, rechts Stimme & Zusammenfassung.",
        zielSelektor: '[data-testid="messen-feynman"]',
        ausfuehren: () => {
          lektionFenster.leere();
          const c1 = oeffneDemoMessung(true);
          const t = window.setTimeout(() => {
            klickeKnopf(/Per Stimme erklären/, ".messen-fenster", 12, "Stimme testen");
          }, 260);
          return () => {
            c1();
            window.clearTimeout(t);
          };
        },
      },
      {
        id: "ueb-2-2-messen-mc",
        phase: "Phase 2 · Vorwissen prüfen (Messen)",
        titel: "2.2 Alternative: Multiple Choice + G5-Synapse oben rechts",
        beschreibung: "Beantwortet kurz per MC (Rot/Grün-Rückmeldung) und verknüpft den Stand oben rechts mit G5.",
        zielSelektor: ".messen-fenster .messen-kopf-rechts",
        ausfuehren: () => {
          lektionFenster.leere();
          const c1 = oeffneDemoMessung(false);
          const t = window.setTimeout(() => {
            klickeSelektor(".messen-fenster .messen-frage:nth-child(1) .messen-option:nth-child(3)", "Frage 1 ✓", 10);
            window.setTimeout(() => {
              klickeSelektor(".messen-fenster .messen-frage:nth-child(2) .messen-option:nth-child(2)", "Frage 2 ✓ → G5", 10);
            }, 180);
          }, 200);
          return () => {
            c1();
            window.clearTimeout(t);
          };
        },
      },
      {
        id: "ueb-3-1-theorie-spalte",
        phase: "Phase 3 · Spalte 1: Theorie (wie Lektion)",
        titel: "3.1 Spalte 1 · Theorie öffnet (3 Kacheln + Punkte-Leiste)",
        beschreibung: "Öffnet Spalte 1 im selben ruhigen Aufbau wie in der Lektion: 3 Theorie-Kacheln vertikal, Zoom oben, Punkte-Leiste rechts.",
        zielSelektor: '[data-testid="struktur-flaeche"]',
        ausfuehren: () => {
          messen.weg(DEMO_MESSEN_KEY);
          geheZuOrt("Tutor");
          hansKachelBus.schliesse("tutor");
          strukturBus.oeffne("uebung", { aufgabeIdx: 0 });
        },
      },
      {
        id: "ueb-3-2-theorie-kachel2",
        phase: "Phase 3 · Spalte 1: Theorie (wie Lektion)",
        titel: "3.2 Rechte Punkte-Leiste → Kachel 2 (Brewster-90°-Lücke)",
        beschreibung: "Springt über die vertikale Punkte-Leiste auf die interaktive Brewster-Kachel (die im Vorwissen noch wackelte).",
        zielSelektor: ".sf-kachel-rail",
        ausfuehren: () => {
          messen.weg(DEMO_MESSEN_KEY);
          geheZuOrt("Tutor");
          strukturBus.oeffne("uebung", { aufgabeIdx: 0 });
          const t = window.setTimeout(() => {
            window.dispatchEvent(new CustomEvent("brainfog:uebung-aktion", { detail: { kachelIdx: 1 } }));
          }, 160);
          return () => window.clearTimeout(t);
        },
      },
      {
        id: "ueb-3-3-theorie-einkreisen",
        phase: "Phase 3 · Spalte 1: Theorie (wie Lektion)",
        titel: "3.3 ‚◎ Zeigen‘: Stelle in der Theorie einkreisen",
        beschreibung: "Aktiviert das Kreide-Lasso direkt auf Kachel 2, damit der Tutor exakt diese Stelle sieht.",
        zielSelektor: ".sf-zeigen-balken",
        ausfuehren: () => {
          geheZuOrt("Tutor");
          strukturBus.oeffne("uebung", { aufgabeIdx: 0 });
          const t = window.setTimeout(() => {
            window.dispatchEvent(new CustomEvent("brainfog:uebung-aktion", { detail: { kachelIdx: 1, demoKreis: true } }));
          }, 180);
          return () => window.clearTimeout(t);
        },
      },
      {
        id: "ueb-3-4-theorie-tafel-mc",
        phase: "Phase 3 · Spalte 1: Theorie (wie Lektion)",
        titel: "3.4 Tafel rechts: MC-Nachfrage zum Aushelfen zwischendrin",
        beschreibung: "Die Tafel über dem Tutor hilft nur kurz zwischendrin (MC-Check) und bleibt strikt getrennt von der Theorie-Spalte.",
        zielSelektor: '[data-testid="hans-kachel-mc"]',
        ausfuehren: () => {
          geheZuOrt("Tutor");
          strukturBus.oeffne("uebung", { aufgabeIdx: 0 });
          hansKachelBus.oeffne(4, {
            fokus: false,
            zeiger: false,
            kontext: "tutor",
            kontextLabel: "Tafel-Hilfe · Theorie",
          });
        },
      },
      {
        id: "ueb-4-1-loesungsblatt-verdeckt",
        phase: "Phase 4 · Spalte 2: Lösungsblatt (Stufe für Stufe)",
        titel: "4.1 Spalte 2 · Lösungsblatt (Aufgabe 1a–2 starten verdeckt)",
        beschreibung: "Wechselt nach rechts auf Spalte 2: echtes Brainfog-Lösungsblatt mit Gegeben/Gesucht und verdeckten Lösungs-Balken.",
        zielSelektor: '[data-testid="uebung-loesungsblatt-1a"]',
        ausfuehren: () => {
          messen.weg(DEMO_MESSEN_KEY);
          geheZuOrt("Tutor");
          hansKachelBus.schliesse("tutor");
          strukturBus.oeffne("uebung", { aufgabeIdx: 1 });
          const t = window.setTimeout(() => {
            window.dispatchEvent(new CustomEvent("brainfog:uebung-aktion", { detail: { kachelIdx: 0, aufgabeId: "1a", stufe: 0, hilfe: 0 } }));
          }, 160);
          return () => window.clearTimeout(t);
        },
      },
      {
        id: "ueb-4-2-hilfe-impuls",
        phase: "Phase 4 · Spalte 2: Lösungsblatt (Stufe für Stufe)",
        titel: "4.2 Aufgabe 1a: ‚Hilfe‘ (Impuls ohne die Lösung zu verraten)",
        beschreibung: "Zeigt Hilfe 1/3 direkt am Lösungsblatt — die Lösung bleibt noch verdeckt, bis der eigene Ansatz steht.",
        zielSelektor: ".sf-lb-hilfe-box",
        ausfuehren: () => {
          geheZuOrt("Tutor");
          strukturBus.oeffne("uebung", { aufgabeIdx: 1 });
          const t = window.setTimeout(() => {
            window.dispatchEvent(new CustomEvent("brainfog:uebung-aktion", { detail: { kachelIdx: 0, aufgabeId: "1a", stufe: 0, hilfe: 1 } }));
          }, 160);
          return () => window.clearTimeout(t);
        },
      },
      {
        id: "ueb-4-3-stufe-ansatz",
        phase: "Phase 4 · Spalte 2: Lösungsblatt (Stufe für Stufe)",
        titel: "4.3 Aufgabe 1a: Stufe 1 aufdecken (Ansatz + Skript-Punkt)",
        beschreibung: "Deckt nur den Ansatz (tan(α_B) = n₂/n₁) mit grünem Skriptum-Punkt auf — Zwischenschritt und Ergebnis bleiben noch zu.",
        zielSelektor: '[data-testid="uebung-loesungsblatt-1a"]',
        ausfuehren: () => {
          geheZuOrt("Tutor");
          strukturBus.oeffne("uebung", { aufgabeIdx: 1 });
          const t = window.setTimeout(() => {
            window.dispatchEvent(new CustomEvent("brainfog:uebung-aktion", { detail: { kachelIdx: 0, aufgabeId: "1a", stufe: 1, hilfe: 0 } }));
          }, 160);
          return () => window.clearTimeout(t);
        },
      },
      {
        id: "ueb-4-4-stufe-ergebnis",
        phase: "Phase 4 · Spalte 2: Lösungsblatt (Stufe für Stufe)",
        titel: "4.4 Aufgabe 1a: Zwischenschritt & Endergebnis aufdecken",
        beschreibung: "Deckt Umformungskette (⇒) und doppelt rot unterstrichenes Endergebnis auf — jetzt auch mit + Notiz an jeder Zeile.",
        zielSelektor: '[data-testid="uebung-loesungsblatt-1a"]',
        ausfuehren: () => {
          geheZuOrt("Tutor");
          strukturBus.oeffne("uebung", { aufgabeIdx: 1 });
          const t = window.setTimeout(() => {
            window.dispatchEvent(new CustomEvent("brainfog:uebung-aktion", { detail: { kachelIdx: 0, aufgabeId: "1a", stufe: 3, hilfe: 0 } }));
          }, 160);
          return () => window.clearTimeout(t);
        },
      },
      {
        id: "ueb-4-5-tafel-hilfe-1b",
        phase: "Phase 4 · Spalte 2: Lösungsblatt (Stufe für Stufe)",
        titel: "4.5 Aufgabe 1b + temporäre Tafel rechts (Aushelfen zwischendrin)",
        beschreibung: "Springt über die rechte Punkte-Leiste auf Aufgabe 1b, deckt den Ansatz auf und öffnet rechts die temporäre Tafel für eine schnelle Rückfrage.",
        zielSelektor: '[data-testid="uebung-loesungsblatt-1b"]',
        ausfuehren: () => {
          geheZuOrt("Tutor");
          strukturBus.oeffne("uebung", { aufgabeIdx: 2 });
          hansKachelBus.oeffne(1, {
            fokus: false,
            zeiger: false,
            kontext: "tutor",
            kontextLabel: "Tafel-Hilfe · Aufgabe 1b",
          });
          const t = window.setTimeout(() => {
            window.dispatchEvent(new CustomEvent("brainfog:uebung-aktion", { detail: { kachelIdx: 1, aufgabeId: "1b", stufe: 1 } }));
          }, 180);
          return () => window.clearTimeout(t);
        },
      },
      {
        id: "ueb-4-6-lektion-einschieben",
        phase: "Phase 4 · Spalte 2: Lösungsblatt (Stufe für Stufe)",
        titel: "4.6 Lektion einschieben & Rücksprung-Anker im Tutor testen",
        beschreibung: "Pausiert die Übung genau an Aufgabe 1b und öffnet die Lektion — oben im Tutor-Kontext & Header erscheint ‚↩ Zurück: Übung · Blatt 9‘.",
        zielSelektor: '[data-testid="hans-kontext-leiste"]',
        ausfuehren: () => {
          geheZuOrt("Tutor");
          hansKachelBus.schliesse("tutor");
          strukturBus.oeffne("uebung", { aufgabeIdx: 2 });
          strukturBus.wechsleMitRuecksprung("lektion", { kapitelIdx: 0 });
        },
      },
      {
        id: "ueb-5-1-uebungs-whiteboard",
        phase: "Phase 5 · Abschluss-Whiteboard & Gehirn",
        titel: "5.1 Übungs-Whiteboard (fertige Datei, Übergänge 1a→1b→2, Merken & Notizen)",
        beschreibung: "Vor dem Gehirn bündelt das Abschluss-Whiteboard die fertige Lösungsblatt-PDF, Theorie-Kacheln, Übergänge & deine Rand-Notizen mit G5.",
        zielSelektor: '[data-testid="struktur-flaeche"]',
        ausfuehren: () => {
          geheZuOrt("Tutor");
          hansKachelBus.schliesse("tutor");
          strukturBus.oeffne("uebung_mindmap", { aufgabeIdx: 1 });
        },
      },
      {
        id: "ueb-5-2-abschluss-gehirn",
        phase: "Phase 5 · Abschluss-Whiteboard & Gehirn",
        titel: "5.2 Übung abschließen → Gehirn & 3D-Wachstum abspielen",
        beschreibung: "Schließt die Übung sauber ab und zeigt direkt im 3D-Gehirn das Wachstum mit Leuchtspur & Wellenring.",
        zielSelektor: '[data-testid="cortex-werkstatt"]',
        ausfuehren: () => {
          hansKachelBus.schliesse("tutor");
          strukturBus.schliesse();
          geheZuOrt("Gehirn");
          const c1 = klickeKnopf(/^Gehirn$|^Brain$/, '[data-testid="cortex-werkstatt"]', 12, "Gehirn");
          const t = window.setTimeout(() => {
            klickeKnopf(/Wachstum abspielen/, '[data-testid="cortex-werkstatt"]', 12, "Wachstum abspielen");
          }, 260);
          return () => {
            c1();
            window.clearTimeout(t);
          };
        },
      },
    ],
  },
];

function messeZiel(selektor: string | undefined): HighlightBox | null {
  if (!selektor || typeof document === "undefined") return null;
  const el = document.querySelector<HTMLElement>(selektor);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return null;
  return {
    top: Math.max(2, r.top - HIGHLIGHT_RAND),
    left: Math.max(2, r.left - HIGHLIGHT_RAND),
    width: r.width + HIGHLIGHT_RAND * 2,
    height: r.height + HIGHLIGHT_RAND * 2,
    tagInnen: r.top < 32,
  };
}

/**
 * DEV-only workflow paths embedded cleanly inside the right-side orange Dev bar (no floating panels).
 * Allows opening any workflow path (Lektion, Übung, Gehirn, Werkstatt, Updates), jumping directly
 * into any sub-step, stepping forward/backward/skipping, and highlighting the target UI element.
 */
export function DevPfade() {
  if (!import.meta.env.DEV) return null;

  const [offenerPfadId, setOffenerPfadId] = useState<string | null>("fixes-neu");
  const [aktiverPfadId, setAktiverPfadId] = useState<string | null>(null);
  const [stufenIndex, setStufenIndex] = useState<number>(0);
  const [statusMap, setStatusMap] = useState<Record<string, StufenStatus>>({});
  const [abgehakt, setAbgehakt] = useState<Set<string>>(ladeAbgehakt);
  const [highlight, setHighlight] = useState<HighlightBox | null>(null);
  const [laufNr, setLaufNr] = useState<number>(0);
  const [grosseAntwort, setGrosseAntwort] = useState<DevAntwort | null>(null);
  const [autoPlay, setAutoPlay] = useState<boolean>(false);
  const [tempo, setTempo] = useState<0.5 | 1 | 2>(1);

  const aktiverPfad = STANDARD_PFADE.find((p) => p.id === aktiverPfadId) ?? null;
  const aktuelleStufe = aktiverPfad?.stufen[stufenIndex] ?? null;

  useEffect(() => {
    if (!autoPlay || !aktiverPfad) return;
    const ms = tempo === 0.5 ? 3200 : tempo === 2 ? 950 : 1800;
    const timer = window.setTimeout(() => {
      if (stufenIndex + 1 < aktiverPfad.stufen.length) {
        setStufenIndex((i) => i + 1);
      } else {
        setAutoPlay(false);
      }
    }, ms);
    return () => window.clearTimeout(timer);
  }, [autoPlay, tempo, aktiverPfad, stufenIndex]);

  function hakeAb(stufeId: string) {
    setAbgehakt((prev) => {
      const neu = new Set(prev);
      neu.add(stufeId);
      speichereAbgehakt(neu);
      return neu;
    });
    if (aktuelleStufe?.id === stufeId) {
      setAktiverPfadId(null);
      setHighlight(null);
    }
  }

  function zeigeAlleAbgehakten() {
    const leer = new Set<string>();
    setAbgehakt(leer);
    speichereAbgehakt(leer);
  }

  const starteStufe = useCallback((pfadId: string, idx: number) => {
    setOffenerPfadId(pfadId);
    setAktiverPfadId(pfadId);
    setStufenIndex(idx);
    setLaufNr((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!aktuelleStufe) {
      setHighlight(null);
      return;
    }
    const cleanup = aktuelleStufe.ausfuehren();
    const aktualisiere = () => setHighlight(messeZiel(aktuelleStufe.zielSelektor));
    aktualisiere();
    const t1 = window.setTimeout(aktualisiere, 120);
    const t2 = window.setTimeout(aktualisiere, 340);
    window.addEventListener("resize", aktualisiere);
    window.addEventListener("scroll", aktualisiere, true);
    return () => {
      if (typeof cleanup === "function") cleanup();
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.removeEventListener("resize", aktualisiere);
      window.removeEventListener("scroll", aktualisiere, true);
    };
  }, [aktuelleStufe, laufNr]);

  function weiter(ueberspringen = false) {
    if (!aktiverPfad || !aktuelleStufe) return;
    setStatusMap((prev) => ({
      ...prev,
      [aktuelleStufe.id]: ueberspringen ? "uebersprungen" : "erledigt",
    }));
    if (stufenIndex + 1 < aktiverPfad.stufen.length) {
      starteStufe(aktiverPfad.id, stufenIndex + 1);
    } else {
      setAktiverPfadId(null);
      setHighlight(null);
    }
  }

  function zurueck() {
    if (!aktiverPfad || stufenIndex <= 0) return;
    starteStufe(aktiverPfad.id, stufenIndex - 1);
  }

  const offeneAntworten = AKTUELLE_ANTWORTEN.filter((a) => !abgehakt.has(a.id));

  return (
    <div className="dev-pfade-block" role="region" aria-label="Dashboard">
      <div className="dev-pfade-titelzeile">
        <h4>Dashboard</h4>
        {aktiverPfad && (
          <button
            type="button"
            className="dev-pfade-stopp"
            onClick={() => {
              setAktiverPfadId(null);
              setHighlight(null);
            }}
          >
            Stopp
          </button>
        )}
      </div>

      {/* Kurze Antworten aus dem Chat — Klick springt zur Stelle, ⤢ vergrößert zum Lesen */}
      {offeneAntworten.length > 0 && (
        <div className="dev-pfade-akkordeon">
          <span className="dev-pfade-gruppe-label">💬 Antworten ({offeneAntworten.length}) · Klick öffnet · ⤢ groß</span>
          {offeneAntworten.map((a, idx) => (
            <div key={a.id} className="dev-antwort-karte">
              <div className="dev-antwort-kopf">
                <button
                  type="button"
                  className="dev-antwort-titel-btn"
                  title={a.oeffnen ? "Direkt zu dieser Stelle springen" : "Antwort"}
                  onClick={() => a.oeffnen?.()}
                >
                  <strong>A{idx + 1}. {a.frage}</strong>
                </button>
                <div className="dev-antwort-knoepfe">
                  <button
                    type="button"
                    className="dev-pfad-abhaken"
                    title="Groß lesen"
                    aria-label={`${a.frage} vergrößern`}
                    onClick={() => setGrosseAntwort(a)}
                  >
                    ⤢
                  </button>
                  <button
                    type="button"
                    className="dev-pfad-abhaken"
                    title="Verstanden — abhaken & ausblenden"
                    aria-label={`${a.frage} abhaken`}
                    onClick={() => hakeAb(a.id)}
                  >
                    ✓
                  </button>
                </div>
              </div>
              <p className="dev-antwort-vorschau" onClick={() => a.oeffnen?.()}>
                {a.antwort}
              </p>
            </div>
          ))}
        </div>
      )}

      {grosseAntwort &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="dev-antwort-gross-schleier"
            role="dialog"
            aria-modal="true"
            aria-label={grosseAntwort.frage}
            onClick={() => setGrosseAntwort(null)}
          >
            <div className="dev-antwort-gross-karte" onClick={(e) => e.stopPropagation()}>
              <div className="dev-antwort-gross-kopf">
                <h3>{grosseAntwort.frage}</h3>
                <button
                  type="button"
                  className="dev-pfad-btn"
                  onClick={() => setGrosseAntwort(null)}
                >
                  × Schließen
                </button>
              </div>
              <p>{grosseAntwort.antwort}</p>
              <div className="dev-pfad-aktionen">
                <button
                  type="button"
                  className="dev-pfad-btn primaer"
                  onClick={() => {
                    hakeAb(grosseAntwort.id);
                    setGrosseAntwort(null);
                  }}
                >
                  ✓ Verstanden &amp; abhaken
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}

      {/* Zwei klar getrennte Gruppen: Neu & Fixes vs. echte App-Workflows */}
      {(
        [
          ["neu", "✨ Neu & Fixes (Prüfen)"],
          ["workflow", "▶ App-Workflows"],
        ] as const
      ).map(([bereich, titel]) => (
        <div key={bereich} className="dev-pfade-akkordeon">
          <span className="dev-pfade-gruppe-label">{titel}</span>
          {STANDARD_PFADE.filter((p) => p.bereich === bereich).map((pfad) => {
            const istOffen = offenerPfadId === pfad.id;
            const istAktiv = aktiverPfadId === pfad.id;
            return (
              <div key={pfad.id} className={`dev-pfad-gruppe${istAktiv ? " aktiv" : ""}`}>
                <button
                  type="button"
                  className="dev-pfad-kopf"
                  aria-expanded={istOffen}
                  onClick={() => setOffenerPfadId(istOffen ? null : pfad.id)}
                >
                  <span className="dev-pfad-kopf-text">
                    <strong>{pfad.titel}</strong>
                    <small>{pfad.kurz}</small>
                  </span>
                  <span className="dev-pfad-pfeil">{istOffen ? "▾" : "▸"}</span>
                </button>

                {istOffen && (
                  <ol className="dev-pfad-stufen">
                    {pfad.stufen
                      .map((s, idx) => ({ s, idx }))
                      .filter(({ s }) => pfad.bereich !== "neu" || !abgehakt.has(s.id))
                      .map(({ s, idx }, pos, liste) => {
                        const st = statusMap[s.id] ?? "offen";
                        const aktivHier = istAktiv && stufenIndex === idx;
                        const neuePhase = Boolean(s.phase && (pos === 0 || liste[pos - 1].s.phase !== s.phase));
                        return (
                          <li key={s.id} className="dev-pfad-block">
                            {neuePhase && <div className="dev-pfad-phase">{s.phase}</div>}
                            <div className="dev-pfad-zeile">
                              <button
                                type="button"
                                className={`dev-pfad-stufe${aktivHier ? " aktiv" : ""}${st === "erledigt" ? " erledigt" : ""}`}
                                onClick={() => starteStufe(pfad.id, idx)}
                              >
                                <span className="dev-pfad-nr">
                                  {st === "erledigt" ? "✓" : st === "uebersprungen" ? "↷" : idx + 1}
                                </span>
                                <span className="dev-pfad-name">{s.titel}</span>
                              </button>
                              {pfad.bereich === "neu" && (
                                <button
                                  type="button"
                                  className="dev-pfad-abhaken"
                                  title="Geprüft — abhaken & ausblenden"
                                  aria-label={`${s.titel} abhaken`}
                                  onClick={() => hakeAb(s.id)}
                                >
                                  ✓
                                </button>
                              )}
                            </div>
                          </li>
                        );
                      })}
                    {pfad.bereich === "neu" &&
                      pfad.stufen.every((s) => abgehakt.has(s.id)) && (
                        <li className="dev-pfad-leer">Alles abgehakt ✓</li>
                      )}
                  </ol>
                )}
              </div>
            );
          })}
        </div>
      ))}

      {/* Aktive Schritt-Karte direkt in der Dev-Leiste (kein schwebendes Fenster über der App!) */}
      {aktiverPfad && aktuelleStufe && (
        <div className="dev-pfad-karte" role="status">
          <div className="dev-pfad-karte-meta">
            <span>
              {aktiverPfad.titel} · {stufenIndex + 1}/{aktiverPfad.stufen.length}
            </span>
            {aktuelleStufe.fixMarker && <span className="dev-pfad-badge">{aktuelleStufe.fixMarker}</span>}
          </div>
          <strong>{aktuelleStufe.titel}</strong>
          <p>{aktuelleStufe.beschreibung}</p>
          {aktuelleStufe.frage && (
            <div className="dev-pfad-frage">
              <strong>Offene Frage:</strong> {aktuelleStufe.frage}
            </div>
          )}
          <div className="dev-pfad-aktionen">
            <button
              type="button"
              className="dev-pfad-btn"
              disabled={stufenIndex === 0}
              onClick={() => {
                setAutoPlay(false);
                zurueck();
              }}
            >
              ←
            </button>
            {aktiverPfad.bereich === "neu" ? (
              <button type="button" className="dev-pfad-btn primaer" onClick={() => hakeAb(aktuelleStufe.id)}>
                ✓ Abhaken (weg)
              </button>
            ) : (
              <button
                type="button"
                className="dev-pfad-btn"
                onClick={() => {
                  setAutoPlay(false);
                  weiter(true);
                }}
              >
                Überspringen
              </button>
            )}
            <button
              type="button"
              className="dev-pfad-btn primaer"
              onClick={() => {
                setAutoPlay(false);
                weiter(false);
              }}
            >
              {stufenIndex + 1 < aktiverPfad.stufen.length ? "Weiter →" : "Fertig ✓"}
            </button>
          </div>
          {aktiverPfad.bereich === "workflow" && (
            <div className="dev-pfad-tempo" aria-label="Automatisches Schritt-für-Schritt-Abspielen">
              <button
                type="button"
                className={`dev-pfad-btn${autoPlay ? " primaer" : ""}`}
                onClick={() => setAutoPlay((p) => !p)}
              >
                {autoPlay ? "⏸ Pause" : "▶ Auto-Play"}
              </button>
              <div className="dev-pfad-tempo-gruppe" role="group" aria-label="Abspielgeschwindigkeit">
                {([0.5, 1, 2] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    className={`dev-pfad-btn${tempo === t ? " primaer" : ""}`}
                    onClick={() => setTempo(t)}
                  >
                    {t}×
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Kompakter dezenter Reset-Link ganz unten, wenn etwas abgehakt wurde */}
      {abgehakt.size > 0 && (
        <button type="button" className="dev-pfad-wieder" onClick={zeigeAlleAbgehakten}>
          ↺ {abgehakt.size} ausgeblendet
        </button>
      )}

      {/* Nur dezenter Markierungsrahmen am Ziel-Element (blockiert nichts) */}
      {highlight &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className={`dev-pfade-highlight${highlight.tagInnen ? " innen" : ""}`}
            style={{
              top: `${highlight.top}px`,
              left: `${highlight.left}px`,
              width: `${highlight.width}px`,
              height: `${highlight.height}px`,
            }}
            aria-hidden="true"
          >
            <span className="dev-pfade-highlight-tag">
              {aktuelleStufe?.fixMarker ?? "Hier geändert"}
            </span>
          </div>,
          document.body,
        )}
    </div>
  );
}

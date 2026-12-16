import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { lektionFenster } from "../brett/lektion";
import { messen } from "../brett/messen/messen";
import { explorerApi } from "../explorer/api";
import { oeffneInDateien } from "../explorer/oeffnen";
import { hansKachelBus } from "../tutor/frei/hansKachelBus";
import { strukturBus } from "../tutor/strukturBus";
import { timerStore } from "../pomodoro/timerStore";
import { designVergleich } from "./design-vergleich-stand";
import { rasterSpiel } from "./spiel/raster-stand";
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
        frage: "Wie lautet das Snelliussche Brechungsgesetz an einer Grenzfläche n₁ → n₂?",
        optionen: [
          { index: 0, text: "n₁ · cos(α) = n₂ · cos(β)" },
          { index: 1, text: "n₁ / sin(α) = n₂ / sin(β)" },
          { index: 2, text: "n₁ · sin(α) = n₂ · sin(β)" },
        ],
        richtig: [2],
        eingabe: false,
        antwort: "n₁ · sin(α) = n₂ · sin(β) — zusammen mit α_B + β = 90° liefert das direkt tan(α_B) = n₂/n₁.",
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

export const AKTUELLE_ANTWORTEN: readonly DevAntwort[] = [];

export const STANDARD_PFADE: readonly DevPfad[] = [
  {
    id: "whiteboard-raster",
    bereich: "neu",
    titel: "Skizze Whiteboard-Raster (v4)",
    kurz: "Echtes Whiteboard, zwei farbige Raster, schwebender Tutor, Zeiger mit Sprechblase",
    stufen: [
      {
        id: "wr-18-echt",
        titel: "#18 Fix: Echtes Whiteboard mit zwei farbigen Rastern",
        beschreibung: "Jetzt das echte Whiteboard mit echten Kacheln (Formel, Multiple Choice, Rechnung, PDF, Whiteboard-Link). Raster = Gruppe mit farbigem Rahmen und Titel. Dahinter: Raster als eigene Art mit Plätzen, damit der Tutor „A2“ sagen kann.",
        fixMarker: "Echtes Whiteboard",
        zielSelektor: ".brett-gruppe",
        ausfuehren: () => rasterSpiel.oeffne(),
      },
      {
        id: "wr-19-groesse",
        titel: "#19 Fix: Schlaue Anfangsgröße je Art, du ziehst größer",
        beschreibung: "Multiple Choice 60×34, Rechnung 46 breit, Tafel 64×40, PDF 44×58 (Einheiten à 10 px). Kachel anfassen und an der Ecke länger/breiter ziehen. Dahinter: Größentabelle je Art in lern-core, Tutor gibt keine Größe mehr an.",
        fixMarker: "Größen",
        zielSelektor: "[data-id=\"mc-brewster\"]",
        ausfuehren: () => rasterSpiel.oeffne({ zeiger: "mc-brewster", blase: "Zieh mich an der Ecke größer, wenn der Text nicht passt." }),
      },
      {
        id: "wr-20-pdf",
        titel: "#20 Fix: PDF neben dem Raster, nicht breit",
        beschreibung: "Das Skript liegt als PDF-Kachel rechts neben dem Übungs-Raster, auf der Seite, die passt. Es kann überall liegen. Dahinter: „neben Raster X“ als Platzangabe; links/rechts wählt die App nach freiem Platz.",
        fixMarker: "PDF daneben",
        zielSelektor: "[data-id=\"p-skript\"]",
        ausfuehren: () => rasterSpiel.oeffne({ zeiger: "p-skript", blase: "Seite 14: das Brechungsgesetz." }),
      },
      {
        id: "wr-21-zeiger",
        titel: "#21 Fix: Tutor-Zeiger mit Sprechblase, immer da",
        beschreibung: "Statt Knöpfen zeigt ein grüner Zeiger, wo der Tutor ist, mit kurzem Satz daneben. Der lange Text bleibt im schwebenden Tutor-Fenster. Dahinter: Zeiger folgt dem aktiven Platz; Satz = erster Satz der Antwort.",
        fixMarker: "Zeiger",
        zielSelektor: ".spiel-zeiger",
        ausfuehren: () => rasterSpiel.oeffne(),
      },
      {
        id: "wr-22-laden",
        titel: "#22 Fix: Kachel wird neu geladen",
        beschreibung: "Baut der Tutor eine Kachel neu, liegt ein Schleier mit Laufbalken darauf, die alte bleibt darunter sichtbar. Dahinter: Ereignis „Kachel lädt“ vom Tutor, bis die neue da ist.",
        fixMarker: "Neu laden",
        zielSelektor: ".spiel-schleier",
        ausfuehren: () => rasterSpiel.oeffne({ laedt: "r-brewster", zeiger: "r-brewster", blase: "Ich rechne das mit deinem n nochmal." }),
      },
      {
        id: "wr-23-zettel",
        titel: "#23 Fix: Tutor erklärt zwischendrin",
        beschreibung: "Eine kurze Erklärung hängt als Zettel direkt an der Kachel, um die es geht, nicht im Chat. Verschwindet, wenn ihr weitergeht. Dahinter: Zettel als Element mit Bezug auf eine Kachel.",
        fixMarker: "Zettel",
        zielSelektor: ".spiel-zettel",
        ausfuehren: () =>
          rasterSpiel.oeffne({ zeiger: "f-snellius", blase: null, zettel: { an: "f-snellius", text: "Ins dichtere Medium (n größer) wird der Strahl zum Lot hin gebrochen, β wird kleiner als α." } }),
      },
      {
        id: "wr-24-mathe",
        titel: "#24 Fix: Mathe-Engine: Rechnung Zeile für Zeile",
        beschreibung: "Die Rechnung kommt Zeile für Zeile in derselben Kachel, mit dem Warum am Rand. Dahinter: die Rechnung prüft lern-core (Code vor KI), der Tutor schickt nur die Zeilen.",
        fixMarker: "Mathe",
        zielSelektor: "[data-id=\"r-brewster\"]",
        ausfuehren: () => {
          rasterSpiel.oeffne({ zeilen: 1, zeiger: "r-brewster", blase: "Erst die Formel …" });
          const t1 = window.setTimeout(() => rasterSpiel.setze({ zeilen: 2, blase: "… dann einsetzen …" }), 1500);
          const t2 = window.setTimeout(() => rasterSpiel.setze({ zeilen: 3, blase: "… und ausrechnen." }), 3000);
          return () => {
            window.clearTimeout(t1);
            window.clearTimeout(t2);
          };
        },
      },
      {
        id: "wr-25-platz",
        titel: "#25 Fix: Neues Raster: die App sucht den freien Platz",
        beschreibung: "Siehe #32: die App rechnet den nächsten freien Platz für das bestellte Raster, nichts überlappt. Dahinter: Platzsuche in lern-core, gleich für Tutor und MCP.",
        fixMarker: "Platz",
        zielSelektor: ".spiel-kopf",
        ausfuehren: () => rasterSpiel.oeffne(),
      },
      {
        id: "wr-27-uebersicht",
        titel: "#27 Fix: Übersichts-Whiteboard eines Fachs (T4)",
        beschreibung: "Reiter „Übersicht T4“: jede Lernstunde als Kasten mit kleiner Vorschau ihres Whiteboards (echte Miniatur). Unsicheres rot, Probeprüfung orange, Pfeile mit Text, deine Handschrift drumherum. Dahinter: Vorschau-Kachel liest das echte Whiteboard (gibt es schon als „Whiteboard“-Kachel), Übersicht legt die App je Fach an.",
        fixMarker: "Übersicht",
        zielSelektor: ".spiel-mini",
        ausfuehren: () => rasterSpiel.oeffne({ ansicht: "uebersicht" }),
      },
      {
        id: "wr-28-planung",
        titel: "#28 Fix: Planungs-Whiteboard (Jetzt → Protokolle → Prüfung 4 → Bachelor)",
        beschreibung: "Reiter „Planung“: vier farbige Raster in deiner Reihenfolge, Kästen darin, Pfeile dazwischen. T4 Optik zeigt die Vorschau seiner Übersicht, Klick führt später hinein. Dahinter: Kasten mit Ziel (Whiteboard/Datei), Fristen aus den To-dos.",
        fixMarker: "Planung",
        zielSelektor: ".brett-gruppe",
        ausfuehren: () => rasterSpiel.oeffne({ ansicht: "planung" }),
      },
      {
        id: "wr-29-latex-karte",
        titel: "#29 Fix: LaTeX-Projekt als Karte auf dem Protokoll-Whiteboard",
        beschreibung: "Reiter „Protokoll (LaTeX)“: links planst und skizzierst du frei, rechts liegt das Projekt als Karte mit der ersten PDF-Seite. Dahinter: Kartenart „latex“ mit Projektordner, Vorschau = erste Seite des übersetzten PDFs (LaTeX-Kern L1).",
        fixMarker: "LaTeX-Karte",
        zielSelektor: ".latex-karte",
        ausfuehren: () => rasterSpiel.oeffne({ ansicht: "protokoll" }),
      },
      {
        id: "wr-30-latex-zoom",
        titel: "#30 Fix: Klick zoomt hinein: links LaTeX, rechts PDF",
        beschreibung: "Die Karte wächst in 0,2 s zum Arbeitsplatz (nur Verschieben/Skalieren, darum flüssig). Links der Editor mit Zeilennummern, rechts die Seite; tippen ändert die Vorschau sofort. „Whiteboard“ oder Esc zoomt zurück in die Karte. Dahinter: echtes Übersetzen im Hintergrund (L1, SyncTeX: Klick im PDF springt zur Zeile).",
        fixMarker: "LaTeX-Zoom",
        zielSelektor: ".latex-platz",
        ausfuehren: () => {
          rasterSpiel.oeffne({ ansicht: "protokoll" });
          const t = window.setTimeout(() => document.querySelector<HTMLButtonElement>(".latex-karte")?.click(), 900);
          return () => window.clearTimeout(t);
        },
      },
      {
        id: "wr-31-frage-latex",
        titel: "#31 Frage: Schreib-Coach und Tutor im LaTeX-Arbeitsplatz: wo?",
        beschreibung: "A (Empfehlung): der schwebende Tutor bleibt wie überall, Coach-Marken direkt im Text links. B: eine dritte schmale Spalte für Coach und Tutor zwischen LaTeX und PDF.",
        zielSelektor: ".latex-platz",
        ausfuehren: () => rasterSpiel.oeffne({ ansicht: "protokoll" }),
      },
      {
        id: "wr-32-bestellen",
        titel: "#32 Fix: Tutor bestellt „Raster 3×2“, die App rechnet die Plätze",
        beschreibung: "Knopf „Tutor bestellt Raster 3×2“: der Tutor sagt nur, welche 6 Kachel-Arten er braucht. Jede Spalte wird so breit wie ihre breiteste Kachel, jede Zeile so hoch wie ihre höchste; das Raster kommt auf den nächsten freien Platz. Die Plätze sind dünn gestrichelt. Dahinter: Raster als eigene Art mit Spalten und Plätzen in lern-core, Werkzeug raster_lege(spalten, arten).",
        fixMarker: "Raster 3×2",
        zielSelektor: ".spiel-platz",
        ausfuehren: () => {
          rasterSpiel.oeffne({ zeiger: null });
          const t = window.setTimeout(() => [...document.querySelectorAll<HTMLButtonElement>(".spiel-kopf button")].find((b) => b.textContent?.includes("3×2"))?.click(), 600);
          return () => window.clearTimeout(t);
        },
      },
      {
        id: "wr-33-ueberlappen",
        titel: "#33 Fix: Nichts überlappt: loslassen = ausweichen",
        beschreibung: "Zieh die Multiple-Choice-Kachel auf die Rechnung: beim Ziehen darf sie drüber, beim Loslassen springt sie in den freien Platz darunter (oder den nächsten freien Fleck). Ein Raster auf ein anderes Raster: es rutscht mit allen Kacheln daneben. Deine Handschrift darf überall hin.",
        fixMarker: "Ausweichen",
        zielSelektor: '[data-id="mc-brewster"]',
        ausfuehren: () => rasterSpiel.oeffne({ zeiger: "mc-brewster", blase: "Zieh mich auf die Rechnung." }),
      },
      {
        id: "wr-34-schalter",
        titel: "#34 Frage: Überlappen ein- und ausschaltbar?",
        beschreibung: "Knopf oben „Nichts überlappt“ / „Überlappen erlaubt“. A (Empfehlung): ein Schalter je Whiteboard, Standard aus; Handschrift und eigene Texte überlappen immer. B: immer aus, kein Schalter. C: Alt beim Loslassen erlaubt es einmal.",
        zielSelektor: ".spiel-kopf",
        ausfuehren: () => rasterSpiel.oeffne(),
      },
      {
        id: "wr-35-arten",
        titel: "#35 Fix: Kachel-Arten mit fester Anfangsgröße und festem Knopf-Ort",
        beschreibung: "Reiter „Kachel-Arten“: Tafel, Simulation, Rechnung, Multiple Choice, Formel, PDF, Lösungsblatt, Whiteboard-Vorschau, je mit Größe und Knopf-Ort. Nur noch zwei Wörter: Raster und Kachel. Der Tutor erklärt zwischendurch mit einer Tafel-Kachel; der kurze Zettel bleibt für 1 Satz. Dahinter: eine Liste in lern-core, die App, Tutor-Anleitung und MCP gemeinsam lesen.",
        fixMarker: "Kachel-Arten",
        zielSelektor: ".brett-gruppe",
        ausfuehren: () => rasterSpiel.oeffne({ ansicht: "arten" }),
      },
      {
        id: "wr-26-frage",
        titel: "#26 Frage: Langer Tutor-Text beim Lesen: im schwebenden Fenster oder am Zeiger?",
        beschreibung: "A (Empfehlung): kurzer Satz am Zeiger, ganzer Text im schwebenden Fenster wie heute. B: alles in einer größeren Sprechblase am Zeiger, das Fenster bleibt zu.",
        zielSelektor: ".spiel-blase",
        ausfuehren: () => rasterSpiel.oeffne(),
      },
    ],
  },
  {
    id: "fixes-neu",
    bereich: "neu",
    titel: "Neu & Fixes (Prüfen)",
    kurz: "Design-Vereinheitlichung direkt in der echten App ansehen",
    stufen: [
      {
        id: "fix-4-einstellungen-knopf-seg",
        titel: "#4 Fix: Einstellungen — 32-px-Knöpfe & schmale grüne Segmentwahl",
        beschreibung: "Alle Knöpfe jetzt einheitlich 32 px (nur Farbe trennt), Segmentwahl schmal (26 px) und voll grün, Karten 8 px ohne Schatten.",
        fixMarker: "32 px Knöpfe & Segmentwahl",
        zielSelektor: ".auswahl",
        ausfuehren: () => {
          designVergleich.schliesse();
          oeffneHash("#einstellungen/darstellung");
        },
      },
      {
        id: "fix-5-werkstatt-tabs-tabelle",
        titel: "#5 Fix: Tutor-Werkstatt — unterstrichene Reiter & offene Tabellen",
        beschreibung: "Die grünen Mini-Reiter sind jetzt einheitliche unterstrichene 2-px-Reiter, Tabellen offen mit Haarlinie unten und Zeilen-Hover.",
        fixMarker: "Unterstrichene Reiter",
        zielSelektor: ".cw-tabs",
        ausfuehren: () => {
          designVergleich.schliesse();
          oeffneHash("#einstellungen/werkstatt");
        },
      },
      {
        id: "fix-6-dateien-baum-symbole",
        titel: "#6 Fix: Dateien — weiche 6-px-Baumzeilen & eckige 30-px-Symbole",
        beschreibung: "Keine runden 50-%-Baumknöpfe mehr, weiche 6-px-Zeilen in der Seitenleiste, kompakte Menüs mit zartem Schatten.",
        fixMarker: "Eckige Symbole & Baum",
        zielSelektor: ".reiter-links",
        ausfuehren: () => {
          designVergleich.schliesse();
          geheZuOrt("Dateien");
        },
      },
      {
        id: "fix-7-cortex-reiter-tabelle",
        titel: "#7 Fix: Cortex — unterstrichene Reiter & einheitliche Tabellen",
        beschreibung: "Kapitel-Reiter (.reiter) jetzt einheitlich unterstrichen (2 px grün) statt graue Kästchen, Tabellen mit halbfettem grauem Kopf & Hover.",
        fixMarker: "Reiter & Tabellen",
        zielSelektor: ".hauptbereich",
        ausfuehren: () => {
          designVergleich.schliesse();
          geheZuOrt("Fächer");
        },
      },
      {
        id: "fix-8-tutor-karten-chips",
        titel: "#8 Fix: Tutor — 8-px-Karten/Kacheln, keine Pillen-Knöpfe/Suche",
        beschreibung: "Whiteboard-Werkzeuge, Suche, Startkarte und Kacheln einheitlich eckig (4/6/8 px) ohne 999-px-Pillen und ohne 20-px-Ecken.",
        fixMarker: "Keine Pillen, 8 px Karten",
        zielSelektor: ".tutor-whiteboard",
        ausfuehren: () => {
          designVergleich.schliesse();
          geheZuOrt("Tutor");
        },
      },
      {
        id: "fix-9-fokus-timer-pause-pflanze",
        titel: "#9 Fix: Fokus-Timer (Stopp → 2 min Pause), Theme-Pause & wachsende Pflanze mittig",
        beschreibung: "1) Fokus-Stopp startet immer sofort die Pause (mind. 2 min), mit kleinen Beschriftungen (Reset / Halt / Pause). 2) Pause-Hintergrund passt sich Hell/Dunkel an. 3) Pause & alle Overlays enden exakt an der Kante des orangen Dashboards (komplett getrennt, mittig in der App). 4) Neue organisch wachsende Pflanze im Topf mit Blättern & Blüte.",
        fixMarker: "Pause mittig + neue Pflanze",
        zielSelektor: '[data-testid="pause-flaeche"]',
        ausfuehren: () => {
          designVergleich.schliesse();
          timerStore.setzeModus("fokus");
          timerStore.startePause();
        },
      },
      {
        id: "fix-10-cortex-kopf-schlank",
        titel: "#10 Fix: Cortex-Kopfzeile entschlackt (28 px, leise, kurze Texte)",
        beschreibung: "Die drei klobigen Kästen oben rechts auf Cortex sind jetzt eine schlanke 28-px-Leiste mit leisen Rahmen und kurzen Beschriftungen („Cortex wählen“, „+ Prüfung“, „+ Bereich“), vertikal mittig zum Titel.",
        fixMarker: "Cortex-Kopf schlank",
        zielSelektor: ".faecher-neu",
        ausfuehren: () => {
          designVergleich.schliesse();
          geheZuOrt("Fächer");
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

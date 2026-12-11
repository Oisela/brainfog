import type React from "react";
import { useState } from "react";
import type { BrettRechenzeile } from "../../../../../typen/BrettRechenzeile";
import { Rechenzeile } from "../../../brett/formel/Rechenzeile";
import { Text } from "../../../brett/karten";
import type { AdminRegieVariante, RegieSchritt, RegieSzeneArt } from "../AdminRegieDaten";
import type { AbVariante } from "../daten";
import { renderVorlagenKachelA } from "./VorlagenKachelnA";
import { renderVorlagenKachelB } from "./VorlagenKachelnB";
import { renderVorlagenKachelErweitert } from "./VorlagenKachelnErweitert";

function stoppEvent(e: React.SyntheticEvent) {
  e.stopPropagation();
}

const LOESUNG_1A_ZEILEN: readonly BrettRechenzeile[] = [
  {
    links: "$\\theta_B + \\theta_t$",
    rechts: "$90^\\circ$",
    warum: "Brewster-Bedingung: Reflex $\\perp$ gebrochener Strahl",
  },
  {
    links: "$\\tan(\\theta_B)$",
    rechts: "$\\frac{n_2}{n_1} = \\frac{1{,}52}{1{,}00}$",
    warum: "Snellius mit $\\sin\\theta_t = \\cos\\theta_B$",
  },
  {
    links: "$\\theta_B$",
    rechts: "$\\arctan(1{,}52) \\approx 56{,}7^\\circ$",
    warum: "Probe: $\\theta_t = 90^\\circ - 56{,}7^\\circ = 33{,}3^\\circ$",
  },
];

function SzeneVorschau({ art }: { art: RegieSzeneArt }) {
  const [mcWahl, setMcWahl] = useState<number | null>(null);
  const [stufe, setStufe] = useState<number>(1);
  // Prefilled with a first step, not with the result: the scene shows help level 1.
  const [ansatzText, setAnsatzText] = useState<string>("θ_B + θ_t = 90°");
  const [transferWahl, setTransferWahl] = useState<number | null>(null);

  if (art === "lektion-ruhig") {
    return (
      <div className="cw-regie-szene" onClick={stoppEvent}>
        <div className="cw-zeile-abstand">
          <strong className="cw-klein">Arbeitsfläche: Ruhige Lektion links · Temporäre Tafel rechts</strong>
        </div>
        <div className="cw-regie-mini-layout">
          <div className="cw-regie-mini-spalte fokus">
            <span className="cw-klein cw-muted"><strong>Lektion links</strong> (bleibt)</span>
            <div className="cw-regie-mini-item ok">1.1 Strahlengang</div>
            <div className="cw-regie-mini-item ok">1.2 Brewster (<Text text="$\theta_B=56{,}3^\circ$" />)</div>
          </div>
          <div className="cw-regie-mini-spalte">
            <span className="cw-klein cw-muted"><strong>Tafel rechts</strong> (temporär)</span>
            <div className="cw-regie-mini-item">MC-Check: Warum <Text text="$R_p=0$" />?</div>
            <div className="cw-regie-mini-item">Skizze + ↓ In Lektion</div>
          </div>
        </div>
      </div>
    );
  }

  if (art === "lektion-voll") {
    return (
      <div className="cw-regie-szene" onClick={stoppEvent}>
        <div className="cw-zeile-abstand">
          <strong className="cw-klein">Arbeitsfläche: Alles landet in der Lektion links</strong>
        </div>
        <div className="cw-regie-mini-layout">
          <div className="cw-regie-mini-spalte fokus">
            <span className="cw-klein cw-muted"><strong>Lektion links</strong> (wächst stark)</span>
            <div className="cw-regie-mini-item">1.1 Strahlengang</div>
            <div className="cw-regie-mini-item warn">+ MC-Zwischencheck (bleibt)</div>
            <div className="cw-regie-mini-item warn">+ Nebenrechnung (bleibt)</div>
            <div className="cw-regie-mini-item">1.2 Brewster</div>
          </div>
          <div className="cw-regie-mini-spalte">
            <span className="cw-klein cw-muted"><strong>Tafel rechts</strong></span>
            <div className="cw-regie-mini-item cw-muted">(leer, ungenutzt)</div>
          </div>
        </div>
      </div>
    );
  }

  if (art === "taktung-2er") {
    return (
      <div className="cw-regie-szene" onClick={stoppEvent}>
        <span className="cw-klein"><strong>Taktung:</strong> Aktiv nach je 2 Kacheln</span>
        <div className="cw-regie-timeline">
          <span className="cw-regie-block">1.1 Strahl</span>
          <span>→</span>
          <span className="cw-regie-block">1.2 Brewster</span>
          <span>→</span>
          <span className="cw-regie-block check">✓ 10s Check</span>
          <span>→</span>
          <span className="cw-regie-block">1.3 Graph</span>
          <span>→</span>
          <span className="cw-regie-block check">✓ Check</span>
        </div>
      </div>
    );
  }

  if (art === "taktung-4er") {
    return (
      <div className="cw-regie-szene" onClick={stoppEvent}>
        <span className="cw-klein"><strong>Taktung:</strong> Erst ganzes Kapitel, dann Sammel-Check</span>
        <div className="cw-regie-timeline">
          <span className="cw-regie-block">1.1</span>
          <span className="cw-regie-block">1.2</span>
          <span className="cw-regie-block">1.3</span>
          <span className="cw-regie-block">1.4</span>
          <span>→</span>
          <span className="cw-regie-block check">✓ 3er-Check am Ende</span>
        </div>
      </div>
    );
  }

  if (art === "tafel-mc-brewster") {
    // Every option carries its own reason, so a wrong click teaches something instead of
    // only turning red.
    const optionen = [
      {
        text: "Die Dipole im Glas schwingen genau in Richtung des Reflexes, und längs seiner Achse strahlt ein Dipol nicht",
        ok: true,
        warum:
          "✓ Genau: Bei $\\theta_B$ stehen Reflex und gebrochener Strahl senkrecht ($90^\\circ$). Die $p$-Dipole zeigen dann in Reflex-Richtung und strahlen dorthin nichts ab.",
      },
      {
        text: "Totalreflexion verhindert den $p$-Anteil",
        ok: false,
        warum:
          "✗ Totalreflexion gibt es nur vom dichten ins dünne Medium und erst über dem Grenzwinkel. Hier geht das Licht fast ganz durch.",
      },
      {
        text: "Snellius gilt nur für $s$-Polarisation",
        ok: false,
        warum: "✗ Snellius gilt für jede Polarisation: Es legt nur die Richtung fest, nicht die Stärke des Reflexes.",
      },
    ];
    return (
      <div className="cw-regie-szene" onClick={stoppEvent}>
        <div className="cw-zeile-abstand">
          <strong className="cw-klein">Tafel-MC: Warum fällt <Text text="$R_p(\theta_B) = 0$" />?</strong>
          <span className="cw-pille cw-pille-info">Tafel rechts</span>
        </div>
        <div className="cw-stapel-eng">
          {optionen.map((o, idx) => {
            const aktiv = mcWahl === idx;
            return (
              <button
                key={o.text}
                type="button"
                className={`cw-fehler-knopf${!aktiv ? "" : o.ok ? " ok" : " bad"}`}
                onClick={(e) => {
                  stoppEvent(e);
                  setMcWahl(idx);
                }}
              >
                <span className="cw-klein"><Text text={o.text} /></span>
                {aktiv && <span className={o.ok ? "cw-text-ok" : "cw-text-warn"}>{o.ok ? "✓" : "✗"}</span>}
              </button>
            );
          })}
        </div>
        {mcWahl !== null && (
          <div className={`cw-klein ${optionen[mcWahl].ok ? "cw-text-ok" : "cw-text-warn"}`}>
            <Text text={optionen[mcWahl].warum} />
          </div>
        )}
      </div>
    );
  }

  if (art === "hilfe-impuls") {
    return (
      <div className="cw-regie-szene" onClick={stoppEvent}>
        <div className="cw-zeile-abstand">
          <strong className="cw-klein">G1-Hilfeleiter (noch keine Lösung!)</strong>
          <span className="cw-pille cw-pille-warn">Stufe 1 / 3</span>
        </div>
        <div className="cw-formel-kasten">
          <Text text={"Impuls: Was gilt am Brewster-Winkel für $\\theta_B + \\theta_t$? Setze das in $n_1\\sin(\\theta_B) = n_2\\sin(\\theta_t)$ ein."} />
        </div>
        <div className="cw-zeile-abstand">
          <input
            type="text"
            aria-label="Eigener Ansatz"
            value={ansatzText}
            onChange={(e) => setAnsatzText(e.target.value)}
            style={{ flex: "1 1 auto", minWidth: 0, padding: "4px 8px", borderRadius: 6, border: "1px solid var(--rule)" }}
          />
          {ansatzText.trim().length > 0 ? (
            <span className="cw-pille cw-pille-ok">Ansatz erkannt ✓</span>
          ) : (
            <span className="cw-pille cw-pille-neutral">Erst dein Ansatz</span>
          )}
        </div>
      </div>
    );
  }

  if (art === "loesung-1a") {
    return (
      <div className="cw-regie-szene" onClick={stoppEvent}>
        <div className="cw-zeile-abstand">
          <strong className="cw-klein">Lösungskachel 1a (<Text text="$n_1=1{,}00 \to n_2=1{,}52$" />)</strong>
          <button
            type="button"
            className="cw-mini-knopf aktiv"
            onClick={(e) => {
              stoppEvent(e);
              setStufe((s) => (s >= LOESUNG_1A_ZEILEN.length ? 1 : s + 1));
            }}
          >
            {stufe < LOESUNG_1A_ZEILEN.length ? "Nächste Stufe →" : "↺ Zuklappen"}
          </button>
        </div>
        <div className="cw-rechnung-scroll">
          <div className="brett-el brett-rechnung cw-rechnung-wrap">
            {LOESUNG_1A_ZEILEN.slice(0, stufe).map((z, i) => (
              <Rechenzeile
                key={i}
                nr={i}
                zeile={z}
                vorher={i > 0 ? LOESUNG_1A_ZEILEN[i - 1] : undefined}
                spielt={false}
                ort="Lösung"
                kennung="mini-loesung"
              />
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (art === "loesung-1b-transfer") {
    const opts = [
      {
        tex: "$\\tan(\\theta_B') = \\frac{1{,}00}{1{,}52} \\implies \\theta_B' \\approx 33{,}3^\\circ$",
        ok: true,
        warum:
          "✓ Rückweg: Jetzt ist $n_1 = 1{,}52$ und $n_2 = 1{,}00$. Beide Brewster-Winkel ergänzen sich zu $90^\\circ$: $56{,}7^\\circ + 33{,}3^\\circ$.",
      },
      {
        tex: "$\\tan(\\theta_B') = \\frac{1{,}52}{1{,}00} \\implies \\theta_B' \\approx 56{,}7^\\circ$",
        ok: false,
        warum: "✗ Das ist der Hinweg Luft → Glas. Im Tangens steht immer $\\frac{n_2}{n_1}$: Ziel durch Herkunft.",
      },
    ];
    return (
      <div className="cw-regie-szene" onClick={stoppEvent}>
        <strong className="cw-klein">Transfer 1b: Jetzt umgekehrt Glas (<Text text="$n_1=1{,}52$" />) → Luft (<Text text="$n_2=1{,}00$" />)</strong>
        <div className="cw-stapel-eng">
          {opts.map((o, i) => (
            <button
              key={o.tex}
              type="button"
              className={`cw-fehler-knopf${transferWahl === i ? (o.ok ? " ok" : " bad") : ""}`}
              onClick={(e) => {
                stoppEvent(e);
                setTransferWahl(i);
              }}
            >
              <Text text={o.tex} />
              {transferWahl === i && <span className={o.ok ? "cw-text-ok" : "cw-text-warn"}>{o.ok ? "✓" : "✗"}</span>}
            </button>
          ))}
        </div>
        {transferWahl !== null && (
          <div className={`cw-klein ${opts[transferWahl].ok ? "cw-text-ok" : "cw-text-warn"}`}>
            <Text text={opts[transferWahl].warum} />
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="cw-regie-szene" onClick={stoppEvent}>
      <div className="cw-zeile-abstand">
        <strong className="cw-klein">G5-Synapse verknüpft</strong>
        <span className="cw-pille cw-pille-ok">Im Langzeit-Stand</span>
      </div>
      <div className="cw-formel-kasten">
        <Text text="Merksatz: $\theta_B + \theta_t = 90^\circ \iff \tan(\theta_B) = \frac{n_2}{n_1}$ · Reflex rein $s$-polarisiert ($\odot$)." />
      </div>
    </div>
  );
}

/**
 * Interactive Regie Drehbuch stage for "Wann / Wo / Wie (G1-Regie)".
 * Renders KaTeX tutor prompts and visual workspace / checkpoint previews.
 */
export function RegieDrehbuchBuehne({ variante }: { variante: AdminRegieVariante }) {
  const [aktivIdx, setAktivIdx] = useState<number>(0);
  const aktivSchritt = variante.schritte[aktivIdx] ?? variante.schritte[0];
  const szeneArt = aktivSchritt?.szene ?? variante.schritte.find((s) => s.szene)?.szene;

  return (
    <div className="cw-regie-drehbuch" onClick={stoppEvent}>
      <p className="cw-regie-leitsatz">
        <Text text={variante.leitsatz} />
      </p>
      {szeneArt && <SzeneVorschau art={szeneArt} />}
      <ol className="cw-regie-liste">
        {variante.schritte.map((sc, sIdx) => (
          <li
            key={sIdx}
            className={`cw-regie-schritt${aktivIdx === sIdx ? " aktiv" : ""}`}
            onClick={(e) => {
              stoppEvent(e);
              setAktivIdx(sIdx);
            }}
            style={{ cursor: "pointer" }}
          >
            <div className="cw-regie-kopf">
              <strong>{sc.wann}</strong>
              <span className="cw-pille">{sc.wo}</span>
            </div>
            <div className="cw-regie-sagt">
              <Text text={sc.tutorSagt} />
            </div>
            <div className="cw-regie-aktion">
              → <Text text={sc.kachelAktion} />
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

function eingebetteteKachel(sc: RegieSchritt): React.ReactNode {
  if (sc.vorlageKey) {
    return (
      renderVorlagenKachelB(sc.vorlageKey, "B", 56, { thema: sc.thema }) ??
      renderVorlagenKachelA(sc.vorlageKey, "B", 56) ??
      renderVorlagenKachelErweitert(sc.vorlageKey, "B", 56)
    );
  }
  if (sc.szene) {
    return <SzeneVorschau art={sc.szene} />;
  }
  return null;
}

/**
 * Interactive 3-step Minilektion player for "Minilektionen (G1+G2)":
 * lets the admin step through Tutor speech + real embedded interactive tiles!
 */
export function MinilektionBuehne({ variante }: { variante: AdminRegieVariante }) {
  const [schrittIdx, setSchrittIdx] = useState<number>(0);
  const sc = variante.schritte[Math.min(schrittIdx, variante.schritte.length - 1)] ?? variante.schritte[0];

  return (
    <div className="cw-regie-drehbuch" onClick={stoppEvent}>
      <p className="cw-regie-leitsatz">
        <Text text={variante.leitsatz} />
      </p>
      <div className="cw-zeile-abstand">
        <div className="cw-tags">
          {variante.schritte.map((s, idx) => (
            <button
              key={s.wann}
              type="button"
              className={`cw-mini-knopf${schrittIdx === idx ? " aktiv" : ""}`}
              onClick={(e) => {
                stoppEvent(e);
                setSchrittIdx(idx);
              }}
            >
              Schritt {idx + 1} · {s.wo}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="cw-mini-knopf aktiv"
          onClick={(e) => {
            stoppEvent(e);
            setSchrittIdx((prev) => (prev + 1) % variante.schritte.length);
          }}
        >
          {schrittIdx + 1 < variante.schritte.length ? "Weiter →" : "↺ Schritt 1"}
        </button>
      </div>

      <div className="cw-regie-schritt aktiv">
        <div className="cw-regie-kopf">
          <strong>{sc.wann}</strong>
          <span className="cw-pille">{sc.wo}</span>
        </div>
        <div className="cw-regie-sagt">
          <Text text={sc.tutorSagt} />
        </div>
        <div className="cw-regie-aktion">
          → <Text text={sc.kachelAktion} />
        </div>
      </div>

      {eingebetteteKachel(sc)}
    </div>
  );
}

const IND_KONKRET_ZEILEN: readonly BrettRechenzeile[] = [
  { links: "$f(z)$", rechts: "$\\frac{a_{-2}}{(z-z_0)^2} + \\frac{a_{-1}}{z-z_0} + a_0 + \\dots$", warum: "Pol 2. Ordnung: Laurent-Reihe" },
  { links: "$(z-z_0)^2 f(z)$", rechts: "$a_{-2} + a_{-1}(z-z_0) + a_0(z-z_0)^2 + \\dots$", warum: "mal $(z-z_0)^2$: kein Nenner mehr" },
  { links: "$\\frac{d}{dz}\\big[(z-z_0)^2 f(z)\\big]$", rechts: "$a_{-1} + 2a_0(z-z_0) + \\dots \\xrightarrow{z\\to z_0} a_{-1}$", warum: "ableiten: $a_{-2}$ fällt weg, dann $z \\to z_0$" },
];

/**
 * Real interactive KaTeX tiles for Individuelles A/B-Training (replaces static KachelSkizze).
 */
export function IndividuellAbKachel({ variante }: { variante: AbVariante }) {
  const [m3Wahl, setM3Wahl] = useState<number | null>(null);

  if (variante.id === "ind-1-a") {
    return (
      <div className="cw-echte-kachel kompakt" onClick={stoppEvent}>
        <div className="cw-zeile-abstand">
          <strong className="cw-klein">1. Erst Sonderfall <Text text="$m = 2$" /> rechnen</strong>
          <span className="cw-pille cw-pille-info">Konkret → Allgemein</span>
        </div>
        <div className="cw-rechnung-scroll">
          <div className="brett-el brett-rechnung cw-rechnung-wrap">
            {IND_KONKRET_ZEILEN.map((z, i) => (
              <Rechenzeile key={i} nr={i} zeile={z} vorher={i > 0 ? IND_KONKRET_ZEILEN[i - 1] : undefined} spielt={false} ort="Ind-A" kennung="ind-1a" />
            ))}
          </div>
        </div>
        <div className="cw-formel-kasten">
          <Text text="Danach verallgemeinern: Bei Pol $m$ leitest du $(m-1)$-mal ab. Dabei entsteht vor $a_{-1}$ der Faktor $(m-1)!$, darum der Vorfaktor $\frac{1}{(m-1)!}$." />
        </div>
      </div>
    );
  }

  if (variante.id === "ind-1-b") {
    return (
      <div className="cw-echte-kachel kompakt" onClick={stoppEvent}>
        <div className="cw-herl-ziel">
          <strong className="cw-klein">Zielformel: </strong>
          <Text text="$\operatorname{Res}(f,z_0) = \frac{1}{(m-1)!}\lim_{z\to z_0}\frac{d^{m-1}}{dz^{m-1}}\big[(z-z_0)^m f(z)\big]$" />
        </div>
        <div className="cw-stapel-eng">
          <div className="cw-sort-zeile">
            <span className="cw-klein"><strong>1. Nenner weg:</strong> <Text text="$(z-z_0)^m f(z)$" /></span>
          </div>
          <div className="cw-sort-zeile">
            <span className="cw-klein"><strong>2. Alles vor <Text text="$a_{-1}$" /> wegableiten:</strong> <Text text="$(m-1)$-mal $\frac{d}{dz}$" /></span>
          </div>
          <div className="cw-sort-zeile">
            <span className="cw-klein"><strong>3. Alles dahinter verschwindet:</strong> <Text text="$z \to z_0$" /></span>
          </div>
          <div className="cw-sort-zeile ok">
            <span className="cw-klein"><strong>4. Faktor ausgleichen:</strong> <Text text="$\div (m-1)!$" /></span>
          </div>
        </div>
      </div>
    );
  }

  if (variante.id === "ind-2-a") {
    const opts = [
      { tex: "2-mal ableiten, Faktor $\\frac{1}{2!}$", ok: true },
      { tex: "3-mal ableiten, Faktor $\\frac{1}{3!}$", ok: false },
    ];
    return (
      <div className="cw-echte-kachel kompakt" onClick={stoppEvent}>
        <div className="cw-zeile-abstand">
          <strong className="cw-klein">Konkret (<Text text="$m=2$" />) + Fading-Lücke (<Text text="$m=3$" />)</strong>
        </div>
        <div className="cw-formel-kasten">
          <Text text="$m=2$: $1$-mal ableiten $\implies a_{-1}$. Wie oft bei $m=3$?" />
        </div>
        <div className="cw-tags">
          {opts.map((o, idx) => (
            <button
              key={o.tex}
              type="button"
              className={`cw-filter-chip${m3Wahl === idx ? " aktiv" : ""}`}
              onClick={(e) => {
                stoppEvent(e);
                setM3Wahl(idx);
              }}
            >
              <Text text={o.tex} />
            </button>
          ))}
        </div>
        {m3Wahl !== null && (
          <span className={`cw-klein ${opts[m3Wahl].ok ? "cw-text-ok" : "cw-text-warn"}`}>
            {opts[m3Wahl].ok ? "✓ Genau: (m−1) = 2-mal ableiten. Dabei entsteht der Faktor 2! vor a₋₁, 1/2! gleicht ihn aus." : "✗ Bei m = 3 ist m−1 = 2: Nach 2-mal Ableiten steht a₋₁ schon allein, ein drittes Mal löscht es."}
          </span>
        )}
      </div>
    );
  }

  // ind-2-b: Complex plane pole (m=2) left + 3-step recipe right
  return (
    <div className="cw-echte-kachel kompakt" onClick={stoppEvent}>
      <div className="cw-zeile-abstand">
        <strong className="cw-klein">Polstelle (<Text text="$m=2$" />) ↔ 3-Schritte-Rezept</strong>
      </div>
      <div className="cw-vergleich-grid">
        <div className="cw-vergleich-zelle">
          <svg className="cw-echte-svg" viewBox="0 0 150 96" role="img" aria-label="Doppelpol im Konturkreis">
            <line x1="12" y1="68" x2="138" y2="68" stroke="var(--rule-stark)" strokeWidth="1" />
            <line x1="75" y1="10" x2="75" y2="88" stroke="var(--rule-stark)" strokeWidth="1" />
            <circle cx="75" cy="48" r="32" fill="var(--accent-soft)" fillOpacity="0.45" stroke="var(--accent)" strokeWidth="1.8" />
            <path d="M 71 44 L 79 52 M 79 44 L 71 52" stroke="var(--ok)" strokeWidth="2.2" />
            <text x="84" y="45" fontSize="8.5" fontWeight="600" fill="var(--ok)">z₀ (m=2)</text>
          </svg>
        </div>
        <div className="cw-vergleich-zelle">
          <div><Text text="1. $\cdot(z-z_0)^2$" /></div>
          <div><Text text="2. $\frac{d}{dz}$ anwenden" /></div>
          <div><Text text="3. $z \to z_0 \implies a_{-1}$" /></div>
        </div>
      </div>
    </div>
  );
}

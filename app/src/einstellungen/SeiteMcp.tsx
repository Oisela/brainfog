import { useEffect, useRef, useState } from "react";
import { Hilfe } from "../design/Hilfe";
import { Schalter } from "../design/Schalter";
import { detectPlatform, type Platform } from "../update/release";
import { useVault } from "../vault";
import { kopiereInZwischenablage } from "../zwischenablage";
import { mcpSchreibenSetzen, mcpStatus, type BrueckeStatus } from "./befehle";
import { aktionText, eintraege, plattformName, type Eintrag } from "./mcp";
import { fehlerText, ohneVerbatim, zeitpunktText } from "./meldungen";

/** A copy button with feedback, failure message and timer cleanup. */
export function KopierKnopf({
  text,
  beschriftung = "Kopieren",
  ariaLabel,
}: {
  text: string;
  beschriftung?: string;
  ariaLabel?: string;
}) {
  const [status, setStatus] = useState<"idle" | "kopiert" | "fehler">("idle");
  const lebtRef = useRef(true);

  useEffect(() => {
    lebtRef.current = true;
    return () => {
      lebtRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (status === "idle") return;
    const t = setTimeout(() => setStatus("idle"), 2000);
    return () => clearTimeout(t);
  }, [status]);

  async function kopiere() {
    try {
      await kopiereInZwischenablage(text);
      if (lebtRef.current) setStatus("kopiert");
    } catch {
      if (lebtRef.current) setStatus("fehler");
    }
  }

  return (
    <span className="kopier-spross">
      <button type="button" aria-label={ariaLabel ?? beschriftung} title={ariaLabel ?? beschriftung} onClick={kopiere}>
        {status === "kopiert" ? "Kopiert" : beschriftung}
      </button>
      <span aria-live="polite" className="kopier-status">
        {status === "kopiert" ? "In Zwischenablage kopiert" : ""}
      </span>
      {status === "fehler" && (
        <span className="klein fehler" role="alert">
          Kopieren ging nicht, bitte markieren.
        </span>
      )}
    </span>
  );
}

/** One client card with its copy button and collapsible step-by-step accordion. */
function EintragKarte({ k, os }: { k: Eintrag; os: Platform }) {
  return (
    <div className="mcp-eintrag" data-testid={`mcp-${k.id}`}>
      <div className="mcp-eintrag-kopf">
        <Hilfe name={k.titel} text={k.hilfe}>
          <span className="einstellung-name">{k.titel}</span>
        </Hilfe>
        <KopierKnopf text={k.text} ariaLabel={`${k.titel} kopieren`} />
      </div>
      <pre className="mono mcp-text">{k.text}</pre>
      <details className="mcp-anleitung-klappe" data-testid={`anleitung-${k.id}`}>
        <summary className="klein mcp-anleitung-titel">
          {`Schritt-für-Schritt-Anleitung (${plattformName(os)})`}
        </summary>
        <div className="mcp-anleitung-inhalt">
          <ol className="klein mcp-schritte">
            {k.schritte.map((schritt, idx) => (
              <li key={idx}>
                <span>{schritt.text}</span>
                {schritt.code && (
                  <div className="mcp-schritt-code">
                    <span className="mono pfad">{schritt.code}</span>
                    <KopierKnopf
                      text={schritt.code}
                      beschriftung="Kopieren"
                      ariaLabel={schritt.kopierenLabel ?? "Kopieren"}
                    />
                  </div>
                )}
                {schritt.tipp && <span className="klein gedaempft mcp-schritt-tipp">{schritt.tipp}</span>}
              </li>
            ))}
          </ol>
        </div>
      </details>
    </div>
  );
}

/** The page from data: status, the switch, the texts to paste, what was written lately. */
export function McpAnzeige({
  s,
  vault,
  jetzt,
  laeuft,
  onSchreiben,
  os = detectPlatform(typeof navigator !== "undefined" ? navigator.userAgent : ""),
}: {
  s: BrueckeStatus;
  vault: string;
  jetzt: Date;
  laeuft: boolean;
  onSchreiben: (an: boolean) => void;
  os?: Platform;
}) {
  const karten = eintraege(s.programm, vault, os);

  return (
    <>
      <section id="e-mcp-status" aria-labelledby="h-mcp-status">
        <h2 id="h-mcp-status">Status</h2>
        <p data-testid="mcp-stand">
          {s.schreiben
            ? "KIs dürfen in deinen Vault schreiben, immer geprüft und mit Spur."
            : "KIs können deinen Vault lesen, aber nichts ändern."}
        </p>
        <div className="einstellung">
          <div className="einstellung-text">
            <span className="einstellung-name">Vault</span>
          </div>
        </div>
        <p className="mono pfad" data-testid="mcp-vault">
          {vault}
        </p>
        <div className="einstellung">
          <div className="einstellung-text">
            {s.mitgeliefert ? (
              <Hilfe name="Programm lern-mcp" text="Kommt mit der App und wird mit ihr aktualisiert.">
                <span className="einstellung-name">Programm lern-mcp</span>
              </Hilfe>
            ) : (
              <span className="einstellung-name">Programm lern-mcp</span>
            )}
            {!s.programm && (
              <span className="klein gedaempft">
                Nicht gefunden. Es kommt mit dem Installer, ohne ihn: cargo install --path crates/lern-mcp
              </span>
            )}
          </div>
        </div>
        <p className="mono pfad" data-testid="mcp-programm">
          {s.programm ?? "nicht gefunden"}
        </p>
      </section>

      <section id="e-mcp-schreiben" aria-labelledby="h-mcp-schreiben">
        <h2 id="h-mcp-schreiben">Schreiben</h2>
        <div className="einstellung">
          <div className="einstellung-text">
            <Hilfe
              name="KIs dürfen schreiben"
              text="Aus: Die Brücke liest nur. An: Inhalte kommen geprüft in den Vault, Fortschritt, Wiederholungen und Logs bleiben unerreichbar. Gilt sofort und nur auf diesem Gerät."
            >
              <span className="einstellung-name">KIs dürfen schreiben</span>
            </Hilfe>
          </div>
          <div className="einstellung-wert">
            <Schalter an={s.schreiben} disabled={laeuft} onWechsel={onSchreiben}>
              Schreiben
            </Schalter>
          </div>
        </div>
      </section>

      <section id="e-mcp-eintragen" aria-labelledby="h-mcp-eintragen">
        <h2 id="h-mcp-eintragen">
          <Hilfe name="Eintragen" text="So kommt die Brücke in Claude oder einen anderen Client.">
            Eintragen
          </Hilfe>
        </h2>
        {karten.map((k) => (
          <EintragKarte key={k.id} k={k} os={os} />
        ))}
      </section>

      <section id="e-mcp-spur" aria-labelledby="h-mcp-spur">
        <h2 id="h-mcp-spur">Zuletzt geschrieben</h2>
        {s.letzte.length === 0 ? (
          <p className="gedaempft">Noch nichts. Jede Schreibaktion erscheint hier.</p>
        ) : (
          <ul className="mcp-spur" aria-label="Letzte Schreibaktionen">
            {s.letzte.map((e, i) => (
              <li key={`${e.t}-${i}`}>
                <span className="mono">{e.pfad}</span>
                <span className="klein gedaempft">
                  {`${aktionText(e.aktion)}, ${zeitpunktText(e.t, jetzt)}${e.client ? `, ${e.client}` : ""}`}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

export function SeiteMcp() {
  const { vault } = useVault();
  const [s, setS] = useState<BrueckeStatus | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const laeuftRef = useRef(false);
  const lebtRef = useRef(true);

  useEffect(() => {
    lebtRef.current = true;
    let aktiv = true;
    mcpStatus().then(
      (stand) => aktiv && setS(stand),
      (e) => aktiv && setFehler(fehlerText(e)),
    );
    return () => {
      aktiv = false;
      lebtRef.current = false;
    };
  }, []);

  async function schalte(an: boolean) {
    if (laeuftRef.current) return;
    laeuftRef.current = true;
    setLaeuft(true);
    setFehler(null);
    try {
      const neu = await mcpSchreibenSetzen(an);
      if (lebtRef.current) setS(neu);
    } catch (e) {
      if (lebtRef.current) setFehler(fehlerText(e));
    } finally {
      laeuftRef.current = false;
      if (lebtRef.current) setLaeuft(false);
    }
  }

  return (
    <>
      {fehler && (
        <p className="fehler klein" role="alert">
          {fehler}
        </p>
      )}
      {s ? (
        <McpAnzeige s={s} vault={ohneVerbatim(vault.root)} jetzt={new Date()} laeuft={laeuft} onSchreiben={schalte} />
      ) : (
        !fehler && <p className="gedaempft klein">Stand wird gelesen …</p>
      )}
    </>
  );
}

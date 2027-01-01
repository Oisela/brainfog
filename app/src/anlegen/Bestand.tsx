import { useEffect, useState } from "react";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { kopiereInZwischenablage } from "../zwischenablage";
import { tauriAnlegenApi, type AnlegenApi, type FachBestand } from "./api";
import "./anlegen.css";

function Liste({ titel, zeilen, leerText }: { titel: string; zeilen: readonly string[]; leerText: string }) {
  return (
    <div className="bestand-spalte">
      <span className="etikett">{titel}</span>
      {zeilen.length > 0 ? (
        <ul className="liste-schlicht">
          {zeilen.map((z) => (
            <li key={z}>{z}</li>
          ))}
        </ul>
      ) : (
        <p className="gedaempft klein">{leerText}</p>
      )}
    </div>
  );
}

/** What a subject has and lacks, and the task that lets a model build the rest over the MCP. */
export function Bestand({
  fachId,
  pruefung,
  api = tauriAnlegenApi,
}: {
  fachId: string;
  /** Whether it is set up with an exam. */
  pruefung: boolean;
  api?: Pick<AnlegenApi, "bestand">;
}) {
  const [sprache] = useAppSprache();
  const [b, setB] = useState<FachBestand | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [kopiert, setKopiert] = useState<"ja" | "nein" | null>(null);

  useEffect(() => {
    let aktuell = true;
    api.bestand(fachId, pruefung).then(
      (d) => aktuell && setB(d),
      (e) => aktuell && setFehler(String(e)),
    );
    return () => {
      aktuell = false;
    };
  }, [api, fachId, pruefung]);

  async function kopiere() {
    if (!b) return;
    try {
      await kopiereInZwischenablage(b.auftrag);
      setKopiert("ja");
    } catch {
      // The text stays selectable; both Tauri and webview clipboard failed.
      setKopiert("nein");
    }
  }

  if (fehler) return <p className="fehler klein">{fehler}</p>;
  if (!b) {
    return (
      <p className="gedaempft klein">
        {uebersetze(sprache, "Der Bestand wird gelesen …", "Reading inventory …")}
      </p>
    );
  }
  const leerText = uebersetze(sprache, "Nichts.", "None.");
  return (
    <div className="bestand" data-testid="bestand">
      <div className="bestand-spalten">
        <Liste titel={uebersetze(sprache, "Da", "Present")} zeilen={b.da} leerText={leerText} />
        <Liste titel={uebersetze(sprache, "Fehlt noch", "Still missing")} zeilen={b.fehlt} leerText={leerText} />
      </div>
      <section
        className="bestand-auftrag"
        aria-label={uebersetze(sprache, "Auftrag für eine KI", "Prompt for an AI")}
      >
        <h3>{uebersetze(sprache, "Inhalte über eine KI bauen", "Build content with an AI")}</h3>
        <p className="klein gedaempft">
          {uebersetze(
            sprache,
            "Die App baut aus den Dateien keine Inhalte, das macht eine KI über die MCP-Brücke. Trag den Server unter Einstellungen › Verbindungen & MCP ein und gib dort das Schreiben frei. Dann kopier den Auftrag in die KI und häng die PDFs an.",
            "The app does not generate content from files itself—an AI does that via the MCP bridge. Register the server under Settings › Connections & MCP and enable write access there. Then copy the prompt into your AI and attach the PDFs.",
          )}
        </p>
        <button type="button" onClick={() => void kopiere()}>
          {kopiert === "ja"
            ? uebersetze(sprache, "Kopiert", "Copied")
            : uebersetze(sprache, "Auftrag kopieren", "Copy prompt")}
        </button>
        {kopiert === "nein" && (
          <p className="klein gedaempft">
            {uebersetze(
              sprache,
              "Kopieren ging nicht, bitte den Text markieren.",
              "Could not copy—please select the text manually.",
            )}
          </p>
        )}
        <pre className="mono bestand-text">{b.auftrag}</pre>
      </section>
    </div>
  );
}

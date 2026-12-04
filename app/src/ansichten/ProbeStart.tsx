import { useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { pdfOrdnerHinzufuegen, type PdfStand } from "../api";
import { lies, schreib } from "../einstellungen/speicher";

const ABLAUF_GESEHEN = "probe-ablauf-gesehen";

/** After the first start the explanation stays folded; it is still one click away. */
export function merkeAblaufGesehen() {
  schreib(ABLAUF_GESEHEN, "1");
}

/** How a mock exam goes. Open until the first one is started. */
export function Ablauf() {
  const [offen] = useState(() => lies(ABLAUF_GESEHEN) === null);
  return (
    <details className="probe-ablauf" open={offen}>
      <summary>So läuft eine Probeprüfung</summary>
      <ol>
        <li>Du rechnest auf Papier. Die Uhr läuft ab „Uhr starten“, Pause hält sie an.</li>
        <li>Ist die Zeit um, darfst du weiterrechnen. Die Zeit darüber wird nur vermerkt.</li>
        <li>„Abgeben“ beendet das Rechnen.</li>
        <li>Dann schätzt du deine Punkte, noch bevor du korrigierst. So siehst du, wie gut du dich einschätzt.</li>
        <li>In der Selbstkorrektur vergibst du die Punkte je Teilaufgabe selbst.</li>
        <li>Am Ende siehst du die Auswertung und was daraus als Nächstes dran ist.</li>
      </ol>
      <p>Mit Esc gehst du jederzeit raus. Die Probeprüfung bleibt erhalten, die Uhr läuft weiter.</p>
    </details>
  );
}

/** What may be used. Says so when nobody entered it yet, so the gap gets noticed. */
export function Erlaubt({ text }: { text: string | null }) {
  return text ? (
    <p className="probe-erlaubt">
      <span className="etikett">Erlaubt</span>
      {text}
    </p>
  ) : (
    <p className="gedaempft klein">Was erlaubt ist, trägst du im Fach unter Bearbeiten ein.</p>
  );
}

/**
 * Where the PDF of the exam stands. Without it the task text carries on, so this says why and
 * offers the one thing that can be done from here: naming the folder it lies in.
 */
export function PdfHinweis({
  pdf,
  fehler,
  vorStart = false,
  onOrdner,
}: {
  pdf: PdfStand;
  /** The PDF is there but could not be opened. */
  fehler: string | null;
  vorStart?: boolean;
  onOrdner: () => void;
}) {
  const [meldung, setMeldung] = useState<string | null>(null);

  async function waehle() {
    try {
      const pfad = await open({ directory: true, title: "Ordner mit den PDFs wählen" });
      if (typeof pfad !== "string") return;
      await pdfOrdnerHinzufuegen(pfad);
      setMeldung(null);
      onOrdner();
    } catch (e) {
      setMeldung(String(e));
    }
  }

  if (fehler) {
    return (
      <p className="gedaempft klein probe-pdf-hinweis">
        {pdf.datei} ließ sich nicht öffnen, du siehst den Aufgabentext. ({fehler})
      </p>
    );
  }
  if (pdf.vorhanden) {
    return vorStart ? (
      <p className="gedaempft klein probe-pdf-hinweis">
        Das PDF liegt auf diesem Gerät{pdf.seite ? `, es öffnet auf Seite ${pdf.seite}` : ""}. Beim Rechnen wählst du
        zwischen Text und PDF.
      </p>
    ) : null;
  }
  if (pdf.hinweis) {
    return (
      <p className="gedaempft klein probe-pdf-hinweis">
        Du siehst den Aufgabentext. {pdf.hinweis}
      </p>
    );
  }
  return (
    <div className="gedaempft klein probe-pdf-hinweis">
      <p>
        {pdf.datei} liegt nicht auf diesem Gerät, du siehst den Aufgabentext. Leg die Datei in den Ordner{" "}
        <span className="mono">quellen/dateien/</span> im Vault oder wähle den Ordner, in dem sie liegt
        {pdf.ordner ? ` (bisher ${pdf.ordner})` : ""}.
      </p>
      <button onClick={() => void waehle()}>Ordner wählen</button>
      {meldung && <p className="fehler">{meldung}</p>}
    </div>
  );
}

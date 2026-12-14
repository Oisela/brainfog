// What the MCP page shows, from data alone, so it can be tested without a window.

import type { Platform } from "../update/release";

export interface McpSchritt {
  text: string;
  code?: string;
  kopierenLabel?: string;
  tipp?: string;
}

export interface Eintrag {
  id: string;
  titel: string;
  hilfe: string;
  text: string;
  schritte: McpSchritt[];
}

/** The port in the text for clients over HTTP; any free one works. */
const MCP_ADRESSE = "127.0.0.1:8765";

/** A path as one safe shell word, on Windows and POSIX shells. */
function wort(pfad: string, os: Platform): string {
  const sauber = pfad.replace(/[\r\n\0]/g, "");
  if (os === "windows") {
    if (/^[A-Za-z0-9_.:\\/-]+$/.test(sauber)) return sauber;
    // Double-quote for Windows shells; escape `"` and trailing backslashes before `"`.
    const escaped = sauber.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, "$1$1");
    return `"${escaped}"`;
  }
  if (/^[A-Za-z0-9_./:=+-]+$/.test(sauber)) return sauber;
  // POSIX single quotes keep `$()`, backticks, `$VAR`, `"`, `;` and whitespace literal.
  return `'${sauber.replace(/'/g, "'\\''")}'`;
}

/** The standard Claude Desktop configuration path per operating system. */
export function claudeDesktopPfad(os: Platform): string {
  switch (os) {
    case "windows":
      return "%APPDATA%\\Claude\\claude_desktop_config.json";
    case "macos":
      return "~/Library/Application Support/Claude/claude_desktop_config.json";
    case "linux":
    case "other":
      return "~/.config/Claude/claude_desktop_config.json";
  }
}

/** Tailors the server program name to the chosen operating system. */
function programmFuerOs(os: Platform, programm: string | null): string {
  if (programm) return programm;
  return os === "windows" ? "lern-mcp.exe" : "lern-mcp";
}

/** Human-readable OS name for instruction headers. */
export function plattformName(os: Platform): string {
  switch (os) {
    case "windows":
      return "Windows";
    case "macos":
      return "macOS";
    case "linux":
      return "Linux";
    case "other":
      return "Andere";
  }
}

/** The finished texts to paste into a client, for this computer, vault and OS. */
export function eintraege(programm: string | null, vault: string, os: Platform): Eintrag[] {
  const befehl = programmFuerOs(os, programm);
  const desktopPfad = claudeDesktopPfad(os);
  const httpBefehl = `${wort(befehl, os)} --vault ${wort(vault, os)} --http ${MCP_ADRESSE}`;
  const claudeCodeBefehl = `claude mcp add --scope user lern -- ${wort(befehl, os)} --vault ${wort(vault, os)}`;
  const claudeAiBefehl = "scripts/server-linux.sh ~/vault";

  return [
    {
      id: "claude-desktop",
      titel: "Claude (Desktop-App)",
      hilfe: "In claude_desktop_config.json einsetzen, dann Claude neu starten.",
      text: JSON.stringify({ mcpServers: { lern: { command: befehl, args: ["--vault", vault] } } }, null, 2),
      schritte: [
        {
          text: "Konfigurationsdatei im Text-Editor öffnen oder anlegen:",
          code: desktopPfad,
          kopierenLabel: "Pfad kopieren",
          tipp:
            os === "windows"
              ? "Tipp: Drücke Win+R und füge den Pfad ein. Falls der Ordner Claude noch nicht existiert, lege ihn an."
              : undefined,
        },
        {
          text: "Den JSON-Block oben in die Datei einfügen (oder den Eintrag „lern“ unter ein bestehendes mcpServers einreihen) und speichern.",
        },
        {
          text: "Claude Desktop neu starten. Das Werkzeug-Symbol in Claude zeigt die Werkzeuge von Brainfog an.",
        },
        {
          text: "Hinweis: Wenn Claude auch Notizen schreiben oder Vorschläge einreichen soll, oben den Schalter „KIs dürfen schreiben“ aktivieren.",
        },
      ],
    },
    {
      id: "claude-code",
      titel: "Claude Code",
      hilfe: "Im Terminal ausführen.",
      text: claudeCodeBefehl,
      schritte: [
        {
          text: "Terminal öffnen.",
        },
        {
          text: "Den oben angezeigten Registrierungsbefehl ausführen.",
        },
        {
          text: "Claude Code starten (claude) und mit dem Befehl /mcp prüfen, ob der Server lern verbunden ist.",
        },
        {
          text: "Hinweis: Schreibaktionen der Brücke erfordern die Freigabe oben unter „KIs dürfen schreiben“.",
        },
      ],
    },
    {
      id: "claude-ai",
      titel: "Claude.ai (Web und Mobil)",
      hilfe: "claude.ai erreicht nur öffentliche HTTPS-Adressen. Der Weg: lern-mcp auf einem Rechner, der immer läuft, Tailscale Funnel davor, Token im Connector.",
      text: claudeAiBefehl,
      schritte: [
        {
          text: "Auf einem Linux-Rechner ausführen, der immer läuft:",
          code: claudeAiBefehl,
          kopierenLabel: "Befehl kopieren",
          tipp: "Das Skript baut lern und lern-mcp, legt ein Token in ~/.config/lern-mcp/token.env ab, startet lern-mcp als systemd-Benutzerdienst auf 127.0.0.1:8765 mit --host <rechner>.<tailnet>.ts.net, gleicht den Vault alle 5 Minuten mit lern sync ab und öffnet Funnel auf Port 443. Die Freigabe zum Schreiben gibt der Nutzer danach in der App auf diesem Rechner.",
        },
        {
          text: "In claude.ai: Einstellungen › Connectors › Add custom connector.",
        },
        {
          text: "URL https://<rechner>.<tailnet>.ts.net/mcp eintragen, Authentifizierung „Keine Anmeldung“, unter „Request headers“ Authorization = Bearer <Token> angeben.",
          tipp: "Das Feld gibt es bei Anthropic als Beta noch nicht für jedes Konto.",
        },
        {
          text: "Die Vorabprüfung meldet „nicht erreichbar“, weil sie ohne Token fragt; „Trotzdem fortfahren“ wählen.",
        },
        {
          text: "Hinweis: Schreibaktionen der Brücke erfordern die Freigabe oben unter „KIs dürfen schreiben“.",
        },
      ],
    },
    {
      id: "http",
      titel: "Andere Clients (Streamable HTTP)",
      hilfe: `Für Clients, die keinen Prozess starten, zum Beispiel Open WebUI. Der Befehl läuft, solange der Client ihn braucht; die Adresse im Client ist http://${MCP_ADRESSE}/mcp. Außerhalb dieses Rechners braucht er einen Token, siehe docs/MCP.md.`,
      text: httpBefehl,
      schritte: [
        {
          text: "Server mit dem obigen Befehl im Terminal starten. Er läuft, solange der Client ihn braucht.",
        },
        {
          text: "Im Client die MCP-Server-Adresse eintragen:",
          code: `http://${MCP_ADRESSE}/mcp`,
          kopierenLabel: "URL kopieren",
        },
        {
          text: "Außerhalb dieses Rechners ist ein Token über die Umgebungsvariable LERN_MCP_TOKEN erforderlich (nicht als Kommandozeilen-Argument), siehe docs/MCP.md.",
        },
      ],
    },
  ];
}

const AKTION: Record<string, string> = {
  neu: "neu",
  geaendert: "geändert",
  geantwortet: "beantwortet",
};

export function aktionText(aktion: string): string {
  return AKTION[aktion] ?? aktion;
}

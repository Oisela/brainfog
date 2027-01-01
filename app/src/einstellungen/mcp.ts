// What the MCP page shows, from data alone, so it can be tested without a window.

import type { Platform } from "../update/release";
import { leseAppSprache, uebersetze, type AppSprache } from "./appSprache";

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
export function plattformName(os: Platform, sprache: AppSprache = leseAppSprache()): string {
  switch (os) {
    case "windows":
      return "Windows";
    case "macos":
      return "macOS";
    case "linux":
      return "Linux";
    case "other":
      return uebersetze(sprache, "Andere", "Other");
  }
}

/** The finished texts to paste into a client, for this computer, vault and OS. */
export function eintraege(
  programm: string | null,
  vault: string,
  os: Platform,
  sprache: AppSprache = leseAppSprache(),
): Eintrag[] {
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const befehl = programmFuerOs(os, programm);
  const desktopPfad = claudeDesktopPfad(os);
  const httpBefehl = `${wort(befehl, os)} --vault ${wort(vault, os)} --http ${MCP_ADRESSE}`;
  const claudeCodeBefehl = `claude mcp add --scope user lern -- ${wort(befehl, os)} --vault ${wort(vault, os)}`;
  const claudeAiBefehl = "scripts/server-linux.sh ~/vault";

  return [
    {
      id: "claude-desktop",
      titel: t("Claude (Desktop-App)", "Claude (Desktop app)"),
      hilfe: t(
        "In claude_desktop_config.json einsetzen, dann Claude neu starten.",
        "Paste into claude_desktop_config.json, then restart Claude.",
      ),
      text: JSON.stringify({ mcpServers: { lern: { command: befehl, args: ["--vault", vault] } } }, null, 2),
      schritte: [
        {
          text: t("Konfigurationsdatei im Text-Editor öffnen oder anlegen:", "Open or create the configuration file in a text editor:"),
          code: desktopPfad,
          kopierenLabel: t("Pfad kopieren", "Copy path"),
          tipp:
            os === "windows"
              ? t(
                  "Tipp: Drücke Win+R und füge den Pfad ein. Falls der Ordner Claude noch nicht existiert, lege ihn an.",
                  "Tip: Press Win+R and paste the path. If the Claude folder does not exist yet, create it.",
                )
              : undefined,
        },
        {
          text: t(
            "Den JSON-Block oben in die Datei einfügen (oder den Eintrag „lern“ unter ein bestehendes mcpServers einreihen) und speichern.",
            "Paste the JSON block above into the file (or add the “lern” entry under an existing mcpServers object) and save.",
          ),
        },
        {
          text: t(
            "Claude Desktop neu starten. Das Werkzeug-Symbol in Claude zeigt die Werkzeuge von Brainfog an.",
            "Restart Claude Desktop. The tools icon in Claude will show Brainfog's tools.",
          ),
        },
        {
          text: t(
            "Hinweis: Wenn Claude auch Notizen schreiben oder Vorschläge einreichen soll, oben den Schalter „KIs dürfen schreiben“ aktivieren.",
            "Note: If Claude should also write notes or submit suggestions, enable “Allow AIs to write” above.",
          ),
        },
      ],
    },
    {
      id: "claude-code",
      titel: "Claude Code",
      hilfe: t("Im Terminal ausführen.", "Run in your terminal."),
      text: claudeCodeBefehl,
      schritte: [
        {
          text: t("Terminal öffnen.", "Open a terminal."),
        },
        {
          text: t("Den oben angezeigten Registrierungsbefehl ausführen.", "Run the registration command shown above."),
        },
        {
          text: t(
            "Claude Code starten (claude) und mit dem Befehl /mcp prüfen, ob der Server lern verbunden ist.",
            "Start Claude Code (claude) and run /mcp to check that the lern server is connected.",
          ),
        },
        {
          text: t(
            "Hinweis: Schreibaktionen der Brücke erfordern die Freigabe oben unter „KIs dürfen schreiben“.",
            "Note: Write actions through the bridge require enabling “Allow AIs to write” above.",
          ),
        },
      ],
    },
    {
      id: "claude-ai",
      titel: t("Claude.ai (Web und Mobil)", "Claude.ai (Web and Mobile)"),
      hilfe: t(
        "claude.ai erreicht nur öffentliche HTTPS-Adressen. Der Weg: lern-mcp auf einem Rechner, der immer läuft, Tailscale Funnel davor, Token im Connector.",
        "claude.ai can only reach public HTTPS addresses. Run lern-mcp on an always-on machine behind Tailscale Funnel and add the token in the connector.",
      ),
      text: claudeAiBefehl,
      schritte: [
        {
          text: t("Auf einem Linux-Rechner ausführen, der immer läuft:", "Run on an always-on Linux machine:"),
          code: claudeAiBefehl,
          kopierenLabel: t("Befehl kopieren", "Copy command"),
          tipp: t(
            "Das Skript baut lern und lern-mcp, legt ein Token in ~/.config/lern-mcp/token.env ab, startet lern-mcp als systemd-Benutzerdienst auf 127.0.0.1:8765 mit --host <rechner>.<tailnet>.ts.net, gleicht den Vault alle 5 Minuten mit lern sync ab und öffnet Funnel auf Port 443. Die Freigabe zum Schreiben gibt der Nutzer danach in der App auf diesem Rechner.",
            "The script builds lern and lern-mcp, stores a token in ~/.config/lern-mcp/token.env, starts lern-mcp as a systemd user service on 127.0.0.1:8765 with --host <host>.<tailnet>.ts.net, syncs the vault every 5 minutes via lern sync, and opens Funnel on port 443. You then enable write access in the app on that machine.",
          ),
        },
        {
          text: t(
            "In claude.ai: Einstellungen › Connectors › Add custom connector.",
            "In claude.ai: Settings › Connectors › Add custom connector.",
          ),
        },
        {
          text: t(
            "URL https://<rechner>.<tailnet>.ts.net/mcp eintragen, Authentifizierung „Keine Anmeldung“, unter „Request headers“ Authorization = Bearer <Token> angeben.",
            "Enter URL https://<host>.<tailnet>.ts.net/mcp, choose “No authentication”, and under “Request headers” set Authorization = Bearer <token>.",
          ),
          tipp: t(
            "Das Feld gibt es bei Anthropic als Beta noch nicht für jedes Konto.",
            "This beta field is not yet available on every Anthropic account.",
          ),
        },
        {
          text: t(
            "Die Vorabprüfung meldet „nicht erreichbar“, weil sie ohne Token fragt; „Trotzdem fortfahren“ wählen.",
            "The pre-check reports “unreachable” because it checks without the token; choose “Continue anyway”.",
          ),
        },
        {
          text: t(
            "Hinweis: Schreibaktionen der Brücke erfordern die Freigabe oben unter „KIs dürfen schreiben“.",
            "Note: Write actions through the bridge require enabling “Allow AIs to write” above.",
          ),
        },
      ],
    },
    {
      id: "http",
      titel: t("Andere Clients (Streamable HTTP)", "Other clients (Streamable HTTP)"),
      hilfe: t(
        `Für Clients, die keinen Prozess starten, zum Beispiel Open WebUI. Der Befehl läuft, solange der Client ihn braucht; die Adresse im Client ist http://${MCP_ADRESSE}/mcp. Außerhalb dieses Rechners braucht er einen Token, siehe docs/MCP.md.`,
        `For clients that do not spawn a process, such as Open WebUI. Keep the command running while the client needs it; use http://${MCP_ADRESSE}/mcp as the address. Outside this machine, a token is required — see docs/MCP.md.`,
      ),
      text: httpBefehl,
      schritte: [
        {
          text: t(
            "Server mit dem obigen Befehl im Terminal starten. Er läuft, solange der Client ihn braucht.",
            "Start the server in a terminal using the command above. Keep it running while the client needs it.",
          ),
        },
        {
          text: t("Im Client die MCP-Server-Adresse eintragen:", "Enter the MCP server address in the client:"),
          code: `http://${MCP_ADRESSE}/mcp`,
          kopierenLabel: t("URL kopieren", "Copy URL"),
        },
        {
          text: t(
            "Außerhalb dieses Rechners ist ein Token über die Umgebungsvariable LERN_MCP_TOKEN erforderlich (nicht als Kommandozeilen-Argument), siehe docs/MCP.md.",
            "Outside this machine, a token via the LERN_MCP_TOKEN environment variable is required (not as a CLI argument) — see docs/MCP.md.",
          ),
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

const AKTION_EN: Record<string, string> = {
  neu: "new",
  geaendert: "edited",
  geantwortet: "answered",
};

export function aktionText(aktion: string, sprache: AppSprache = leseAppSprache()): string {
  return (sprache === "en" ? AKTION_EN : AKTION)[aktion] ?? aktion;
}

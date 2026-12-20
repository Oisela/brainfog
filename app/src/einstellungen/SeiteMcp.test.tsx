// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VaultContext } from "../vault";
import type { BrueckeStatus } from "./befehle";
import { aktionText, claudeDesktopPfad, eintraege, plattformName } from "./mcp";
import { McpAnzeige, SeiteMcp } from "./SeiteMcp";

const AUS: BrueckeStatus = { schreiben: false, programm: "C:\\Programme\\lern-mcp.exe", mitgeliefert: true, letzte: [] };
const JETZT = new Date(2026, 9, 31, 15, 0);

let stand = AUS;
const befehle: string[] = [];

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (befehl: string, args?: { an?: boolean }) => {
    befehle.push(befehl);
    if (befehl === "mcp_status") return stand;
    if (befehl === "mcp_schreiben_setzen") {
      stand = { ...stand, schreiben: args?.an === true };
      return stand;
    }
    throw `unbekannter Befehl ${befehl}`;
  }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("Texte zum Eintragen je OS", () => {
  it("are complete for Windows", () => {
    const karten = eintraege("C:\\Programme\\lern-mcp.exe", "C:\\Users\\a b\\vault", "windows");
    const [desktop, code, ai, http] = karten;
    expect(karten.map((k) => k.id)).toEqual(["claude-desktop", "claude-code", "claude-ai", "http"]);
    expect(karten.find((k) => k.id === "chatgpt")).toBeUndefined();

    expect(JSON.parse(desktop.text)).toEqual({
      mcpServers: { lern: { command: "C:\\Programme\\lern-mcp.exe", args: ["--vault", "C:\\Users\\a b\\vault"] } },
    });
    expect(desktop.schritte[0].code).toBe("%APPDATA%\\Claude\\claude_desktop_config.json");
    expect(desktop.schritte[0].tipp).toContain("Win+R");
    expect(desktop.schritte[1].text).toContain("bestehendes mcpServers");

    expect(code.text).toBe('claude mcp add --scope user lern -- C:\\Programme\\lern-mcp.exe --vault "C:\\Users\\a b\\vault"');
    expect(ai.text).toBe("scripts/server-linux.sh ~/vault");
    expect(http.text).toBe('C:\\Programme\\lern-mcp.exe --vault "C:\\Users\\a b\\vault" --http 127.0.0.1:8765');
  });

  it("are complete for Linux", () => {
    const [desktop, code, ai, http] = eintraege(null, "/home/user/vault", "linux");
    expect(JSON.parse(desktop.text).mcpServers.lern.command).toBe("lern-mcp");
    expect(desktop.schritte[0].code).toBe("~/.config/Claude/claude_desktop_config.json");
    expect(desktop.schritte[0].tipp).toBeUndefined();

    expect(code.text).toBe("claude mcp add --scope user lern -- lern-mcp --vault /home/user/vault");
    expect(ai.text).toBe("scripts/server-linux.sh ~/vault");
    expect(ai.schritte[0].tipp).toContain("127.0.0.1:8765");
    expect(ai.schritte[1].text).toContain("Connectors");
    expect(ai.schritte[2].text).toContain("Keine Anmeldung");
    expect(ai.schritte[2].text).toContain("Request headers");
    expect(ai.schritte[2].tipp).toContain("Beta");
    expect(ai.schritte[3].text).toContain("Trotzdem fortfahren");

    expect(http.text).toBe("lern-mcp --vault /home/user/vault --http 127.0.0.1:8765");
    expect(http.schritte[1].code).toBe("http://127.0.0.1:8765/mcp");
  });

  it("are complete for macOS", () => {
    const [desktop, code] = eintraege(null, "/Users/test/vault", "macos");
    expect(claudeDesktopPfad("macos")).toBe("~/Library/Application Support/Claude/claude_desktop_config.json");
    expect(desktop.schritte[0].code).toBe("~/Library/Application Support/Claude/claude_desktop_config.json");
    expect(JSON.parse(desktop.text).mcpServers.lern.command).toBe("lern-mcp");
    expect(code.text).toBe("claude mcp add --scope user lern -- lern-mcp --vault /Users/test/vault");
  });

  it("uses lern-mcp.exe on Windows when no program is given", () => {
    const [desktop] = eintraege(null, "C:\\vault", "windows");
    expect(JSON.parse(desktop.text).mcpServers.lern.command).toBe("lern-mcp.exe");
  });

  it("names the actions in German and keeps unknown ones", () => {
    expect(aktionText("geaendert")).toBe("geändert");
    expect(aktionText("anders")).toBe("anders");
  });

  it("names the platforms in German and handles unknown systems", () => {
    expect(plattformName("windows")).toBe("Windows");
    expect(plattformName("macos")).toBe("macOS");
    expect(plattformName("linux")).toBe("Linux");
    expect(plattformName("other")).toBe("Andere");
  });

  it("quotes shell metacharacters safely and does not recommend --token", () => {
    const [, codeLinux, , httpLinux] = eintraege("/opt/a'b/lern-mcp", "/home/u/$(id);rm\n/v", "linux");
    expect(codeLinux.text).toBe("claude mcp add --scope user lern -- '/opt/a'\\''b/lern-mcp' --vault '/home/u/$(id);rm/v'");
    expect(httpLinux.text).toBe("'/opt/a'\\''b/lern-mcp' --vault '/home/u/$(id);rm/v' --http 127.0.0.1:8765");
    expect(httpLinux.schritte.map((s) => s.text).join(" ")).not.toContain("--token");
    expect(httpLinux.schritte.map((s) => s.text).join(" ")).toContain("LERN_MCP_TOKEN");

    const [, codeWin] = eintraege("C:\\bin\\lern-mcp.exe", 'C:\\Users\\a"&calc\\vault\\', "windows");
    expect(codeWin.text).toBe('claude mcp add --scope user lern -- C:\\bin\\lern-mcp.exe --vault "C:\\Users\\a\\"&calc\\vault\\\\"');
  });
});

describe("McpAnzeige", () => {
  const anzeige = (s: BrueckeStatus) =>
    renderToString(<McpAnzeige s={s} vault="C:/vault" jetzt={JETZT} laeuft={false} onSchreiben={() => {}} os="windows" />);

  it("says what the bridge may do, with the vault and the program", () => {
    const html = anzeige(AUS);
    expect(html).toContain("aber nichts ändern");
    expect(html).toContain("C:/vault");
    expect(html).toContain("lern-mcp.exe");
    expect(html).toContain("Kommt mit der App");
    expect(anzeige({ ...AUS, mitgeliefert: false })).not.toContain("Kommt mit der App");
    expect(html).toContain('aria-checked="false"');
    expect(html).toContain("Noch nichts");
    expect(anzeige({ ...AUS, schreiben: true })).toContain('aria-checked="true"');
  });

  it("renders collapsible instructions with platform name and no OS switch buttons", () => {
    const html = anzeige(AUS);
    expect(html).toContain("Schritt-für-Schritt-Anleitung (Windows)");
    expect(html).toContain('data-testid="anleitung-claude-desktop"');
    expect(html).not.toContain('aria-pressed=');
    expect(html).not.toContain("data-testid=\"mcp-chatgpt\"");
  });

  it("explains a missing program and lists what was written", () => {
    const html = anzeige({
      schreiben: true,
      programm: null,
      mitgeliefert: false,
      letzte: [
        {
          t: "2026-10-31T09:15:00+01:00",
          geraet: "pc",
          werkzeug: "notiz_schreiben",
          aktion: "geaendert",
          pfad: "notizen/a.md",
          id: null,
          stand: null,
          stand_vorher: null,
          vorher: null,
          client: "Claude Desktop",
        },
      ],
    });
    expect(html).toContain("cargo install --path crates/lern-mcp");
    expect(html).toContain("notizen/a.md");
    expect(html).toContain("geändert, heute 09:15, Claude Desktop");
  });
});

describe("SeiteMcp", () => {
  let ziel: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    stand = AUS;
    befehle.length = 0;
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });
  afterEach(() => {
    act(() => root.unmount());
    ziel.remove();
  });

  it("starts off and switches through the shell", async () => {
    await act(async () => {
      root.render(
        <VaultContext.Provider
          value={{ vault: { root: "C:/vault", id: "v", schema: 1, device: "pc", devices: [], stats: {} }, wechsle: () => {}, fehler: null }}
        >
          <SeiteMcp />
        </VaultContext.Provider>,
      );
    });
    const schalter = () => ziel.querySelector<HTMLButtonElement>('[role="switch"]')!;
    expect(schalter().getAttribute("aria-checked")).toBe("false");
    await act(async () => schalter().click());
    expect(befehle).toContain("mcp_schreiben_setzen");
    expect(schalter().getAttribute("aria-checked")).toBe("true");
    expect(ziel.querySelector('[data-testid="mcp-stand"]')?.textContent).toContain("dürfen in deinen Vault schreiben");
  });

  it("wraps long MCP commands instead of clipping them (#1701)", () => {
    const css = readFileSync("src/ansichten/einstellungen.css", "utf8");
    expect(css).toMatch(/\.mcp-text\s*\{[^}]*white-space:\s*pre-wrap;[^}]*overflow-wrap:\s*anywhere;/);
  });

  it("strips Windows verbatim prefixes from the vault path", async () => {
    await act(async () => {
      root.render(
        <VaultContext.Provider
          value={{
            vault: { root: "\\\\?\\G:\\Vault", id: "v", schema: 1, device: "pc", devices: [], stats: {} },
            wechsle: () => {},
            fehler: null,
          }}
        >
          <SeiteMcp />
        </VaultContext.Provider>,
      );
    });
    expect(ziel.textContent).toContain("G:\\Vault");
    expect(ziel.textContent).not.toContain("\\\\?\\");
  });
});

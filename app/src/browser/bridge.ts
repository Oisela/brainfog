export const BRIDGE_URL_KEY = "brainfog.browser.bridgeUrl";
export const BRIDGE_TOKEN_KEY = "brainfog.browser.bridgeToken";

const BEFEHL_MUSTER = /^[a-z0-9_]+$/;
const IPV4_MUSTER = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const STANDARD_INVOKE_TIMEOUT_MS = 15_000;
const STANDARD_HEALTH_TIMEOUT_MS = 5_000;

export interface BridgeKonfig {
  basisUrl: string;
  token: string;
}

export interface BridgeAufrufOptionen {
  timeoutMs?: number;
  konfig?: Partial<BridgeKonfig>;
}

export interface BridgeStatus {
  verbunden: boolean;
  version?: string;
  fehler?: string;
}

export interface BrowserFaehigkeiten {
  mikroLokal: boolean;
  dateiDialogLokal: boolean;
  fensterSystem: boolean;
  lesen: boolean;
  notizen: boolean;
  gehirn: boolean;
}

export type BridgeFehlerCode =
  | "ungueltiger_befehl"
  | "ungueltige_url"
  | "nicht_autorisiert"
  | "timeout"
  | "offline"
  | "http_fehler"
  | "ungueltige_antwort";

export class BridgeFehler extends Error {
  readonly code: BridgeFehlerCode;
  readonly status?: number;

  constructor(code: BridgeFehlerCode, nachricht: string, status?: number) {
    super(nachricht);
    this.name = "BridgeFehler";
    this.code = code;
    this.status = status;
  }
}

/** Detects whether the app is running inside Tauri rather than a regular browser. */
export function istTauriUmgebung(): boolean {
  return (
    typeof window !== "undefined" &&
    Boolean((window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__)
  );
}

function istTailscaleCgnatIp(hostname: string): boolean {
  const m = IPV4_MUSTER.exec(hostname);
  if (!m) return false;
  const teile = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  if (teile.some((n) => n < 0 || n > 255)) return false;
  return teile[0] === 100 && teile[1] >= 64 && teile[1] <= 127;
}

/** Allows HTTPS, loopback HTTP, Tailscale MagicDNS (*.ts.net), and Tailscale CGNAT (100.64.0.0/10). */
export function istErlaubteBridgeUrl(url: string): boolean {
  const bereinigt = url.trim();
  if (!bereinigt) return false;

  let geparst: URL;
  try {
    geparst = new URL(bereinigt);
  } catch {
    return false;
  }

  // Credentials, queries, and fragments do not belong in a bridge base URL.
  if (geparst.username || geparst.password || geparst.search || geparst.hash) return false;

  const host = geparst.hostname.toLowerCase();
  if (!host) return false;

  if (geparst.protocol === "https:") return true;
  if (geparst.protocol !== "http:") return false;

  if (host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === "::1") {
    return true;
  }
  if (host.endsWith(".ts.net") && host.length > ".ts.net".length && !host.startsWith(".")) {
    return true;
  }
  return istTailscaleCgnatIp(host);
}

function normalisiereBasisUrl(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

function liesSpeicher(speicher: Storage | undefined, schluessel: string): string {
  try {
    return speicher?.getItem(schluessel) ?? "";
  } catch {
    return "";
  }
}

function schreibSpeicher(speicher: Storage | undefined, schluessel: string, wert: string): void {
  try {
    if (!speicher) return;
    if (wert) {
      speicher.setItem(schluessel, wert);
    } else {
      speicher.removeItem(schluessel);
    }
  } catch {
    // Restricted browser storage (e.g. private mode); ignore silently.
  }
}

function standardBasisUrl(): string {
  if (typeof window === "undefined") return "";
  const origin = window.location?.origin ?? "";
  return istErlaubteBridgeUrl(origin) ? normalisiereBasisUrl(origin) : "";
}

/** Reads the bridge URL from localStorage (fallback: current origin if allowed) and token from sessionStorage. */
export function liesBridgeKonfig(): BridgeKonfig {
  const local = typeof localStorage !== "undefined" ? localStorage : undefined;
  const session = typeof sessionStorage !== "undefined" ? sessionStorage : undefined;

  const gespeichert = liesSpeicher(local, BRIDGE_URL_KEY).trim();
  const basisUrl =
    gespeichert && istErlaubteBridgeUrl(gespeichert) ? normalisiereBasisUrl(gespeichert) : standardBasisUrl();
  const token = liesSpeicher(session, BRIDGE_TOKEN_KEY).trim();
  return { basisUrl, token };
}

/** Persists the bridge URL in localStorage and the optional Bearer token strictly in sessionStorage. */
export function speichereBridgeKonfig(konfig: Partial<BridgeKonfig>): BridgeKonfig {
  const local = typeof localStorage !== "undefined" ? localStorage : undefined;
  const session = typeof sessionStorage !== "undefined" ? sessionStorage : undefined;

  if (konfig.basisUrl !== undefined) {
    const bereinigt = normalisiereBasisUrl(konfig.basisUrl);
    if (bereinigt && !istErlaubteBridgeUrl(bereinigt)) {
      throw new BridgeFehler("ungueltige_url", `Nicht erlaubte Bridge-URL: ${konfig.basisUrl}`);
    }
    schreibSpeicher(local, BRIDGE_URL_KEY, bereinigt);
  }

  if (konfig.token !== undefined) {
    // Bearer token stays in sessionStorage only so it never persists across browser sessions.
    schreibSpeicher(session, BRIDGE_TOKEN_KEY, konfig.token.trim());
  }

  return liesBridgeKonfig();
}

function loeseKonfig(ueberschreibung?: Partial<BridgeKonfig>): BridgeKonfig {
  const aktuell = liesBridgeKonfig();
  return {
    basisUrl: ueberschreibung?.basisUrl !== undefined ? normalisiereBasisUrl(ueberschreibung.basisUrl) : aktuell.basisUrl,
    token: ueberschreibung?.token !== undefined ? ueberschreibung.token.trim() : aktuell.token,
  };
}

function erstelleHeader(token: string, mitJsonBody: boolean): Record<string, string> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (mitJsonBody) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

async function fetchMitTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function leseFehlertext(antwort: Response): Promise<string> {
  const roh = (await antwort.text().catch(() => "")).trim();
  if (!roh) return `HTTP ${antwort.status}`;
  try {
    const geparst = JSON.parse(roh) as { error?: unknown; fehler?: unknown; message?: unknown };
    const text = geparst.fehler ?? geparst.error ?? geparst.message;
    if (typeof text === "string" && text.trim()) return text.trim();
  } catch {
    // Plain-text error response.
  }
  return roh;
}

/** Invokes a local Brainfog core command over the HTTP/Tailscale bridge. */
export async function browserInvoke<T>(
  cmd: string,
  args?: Record<string, unknown>,
  optionen?: BridgeAufrufOptionen,
): Promise<T> {
  if (!BEFEHL_MUSTER.test(cmd)) {
    throw new BridgeFehler("ungueltiger_befehl", `Ungültiger Befehlsname: ${cmd}`);
  }

  const konfig = loeseKonfig(optionen?.konfig);
  if (!istErlaubteBridgeUrl(konfig.basisUrl)) {
    throw new BridgeFehler("ungueltige_url", "Keine gültige Bridge-URL konfiguriert.");
  }

  const url = `${konfig.basisUrl}/api/invoke/${encodeURIComponent(cmd)}`;
  const timeoutMs = optionen?.timeoutMs ?? STANDARD_INVOKE_TIMEOUT_MS;

  let antwort: Response;
  try {
    antwort = await fetchMitTimeout(
      url,
      {
        method: "POST",
        headers: erstelleHeader(konfig.token, true),
        body: JSON.stringify(args ?? {}),
      },
      timeoutMs,
    );
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new BridgeFehler("timeout", `Zeitüberschreitung nach ${timeoutMs} ms.`);
    }
    throw new BridgeFehler("offline", "Bridge nicht erreichbar.");
  }

  if (antwort.status === 401 || antwort.status === 403) {
    throw new BridgeFehler("nicht_autorisiert", "Nicht autorisiert (Token prüfen).", antwort.status);
  }

  if (!antwort.ok) {
    const nachricht = await leseFehlertext(antwort);
    throw new BridgeFehler("http_fehler", nachricht, antwort.status);
  }

  if (antwort.status === 204) {
    return undefined as T;
  }

  const text = await antwort.text();
  if (!text.trim()) {
    return undefined as T;
  }

  try {
    return JSON.parse(text) as T;
  } catch {
    throw new BridgeFehler("ungueltige_antwort", "Ungültige JSON-Antwort von der Bridge.");
  }
}

/** Checks bridge reachability via GET <baseUrl>/api/health. */
export async function pruefeBridgeVerbindung(
  konfig?: Partial<BridgeKonfig>,
  timeoutMs: number = STANDARD_HEALTH_TIMEOUT_MS,
): Promise<BridgeStatus> {
  const aufgeloest = loeseKonfig(konfig);
  if (!istErlaubteBridgeUrl(aufgeloest.basisUrl)) {
    return { verbunden: false, fehler: "Keine gültige Bridge-URL konfiguriert." };
  }

  const url = `${aufgeloest.basisUrl}/api/health`;
  let antwort: Response;
  try {
    antwort = await fetchMitTimeout(
      url,
      {
        method: "GET",
        headers: erstelleHeader(aufgeloest.token, false),
      },
      timeoutMs,
    );
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      return { verbunden: false, fehler: "Zeitüberschreitung" };
    }
    return { verbunden: false, fehler: "Bridge nicht erreichbar" };
  }

  if (antwort.status === 401 || antwort.status === 403) {
    return { verbunden: false, fehler: `Nicht autorisiert (${antwort.status})` };
  }

  if (!antwort.ok) {
    return { verbunden: false, fehler: `HTTP ${antwort.status}` };
  }

  try {
    const daten = (await antwort.json()) as { version?: unknown };
    const version = typeof daten?.version === "string" && daten.version.trim() ? daten.version.trim() : undefined;
    return version ? { verbunden: true, version } : { verbunden: true };
  } catch {
    return { verbunden: true };
  }
}

/** Capability matrix distinguishing native desktop features from browser-supported ones. */
export function browserFaehigkeiten(inTauri: boolean = istTauriUmgebung()): BrowserFaehigkeiten {
  return {
    mikroLokal: inTauri,
    dateiDialogLokal: inTauri,
    fensterSystem: inTauri,
    lesen: true,
    notizen: true,
    gehirn: true,
  };
}

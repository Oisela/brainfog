// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BRIDGE_TOKEN_KEY,
  BRIDGE_URL_KEY,
  BridgeFehler,
  browserFaehigkeiten,
  browserInvoke,
  istErlaubteBridgeUrl,
  istTauriUmgebung,
  liesBridgeKonfig,
  pruefeBridgeVerbindung,
  speichereBridgeKonfig,
} from "./bridge";

const originalTauri = (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  vi.restoreAllMocks();
});

afterEach(() => {
  if (originalTauri !== undefined) {
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = originalTauri;
  } else {
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  }
  vi.unstubAllGlobals();
});

describe("istTauriUmgebung", () => {
  it("erkennt Browser- und Tauri-Umgebung zuverlässig", () => {
    expect(istTauriUmgebung()).toBe(false);
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = { invoke: () => {} };
    expect(istTauriUmgebung()).toBe(true);
  });
});

describe("istErlaubteBridgeUrl", () => {
  it("erlaubt HTTPS, Loopback und Tailscale-Ziele", () => {
    const erlaubt = [
      "https://brainfog.example.org",
      "https://pc.tail1234.ts.net:8443",
      "http://localhost",
      "http://localhost:8765",
      "http://127.0.0.1:8765",
      "http://[::1]:8765",
      "http://pc.tail1234.ts.net",
      "http://pc.tail1234.ts.net:8765",
      "http://100.64.0.1:8765",
      "http://100.100.42.7",
      "http://100.127.255.254:9000",
    ];
    for (const url of erlaubt) {
      expect(istErlaubteBridgeUrl(url), url).toBe(true);
    }
  });

  it("lehnt unsichere Protokolle, öffentliches HTTP und fehlgeformte URLs ab", () => {
    const abgelehnt = [
      "",
      "   ",
      "keine-url",
      "javascript:alert(1)",
      "file:///etc/passwd",
      "data:text/html,<h1>hi</h1>",
      "ftp://localhost:21",
      "http://example.com",
      "http://example.com:8765",
      "http://192.168.1.10:8765",
      "http://100.63.255.255:8765",
      "http://100.128.0.1:8765",
      "http://100.64.0.1.evil.example",
      "http://.ts.net",
      "http://user:pass@localhost:8765",
      "https://user:pass@brainfog.example.org",
      "https://brainfog.tail1234.ts.net?token=abc",
      "http://localhost:8765/?foo=bar",
      "https://brainfog.tail1234.ts.net#abschnitt",
      "http://100.64.1.2:8765#top",
    ];
    for (const url of abgelehnt) {
      expect(istErlaubteBridgeUrl(url), url).toBe(false);
    }
  });
});

describe("liesBridgeKonfig / speichereBridgeKonfig", () => {
  it("speichert URL in localStorage und Token ausschließlich in sessionStorage", () => {
    const gespeichert = speichereBridgeKonfig({
      basisUrl: "http://100.64.1.2:8765///",
      token: "  geheim-token  ",
    });

    expect(gespeichert).toEqual({
      basisUrl: "http://100.64.1.2:8765",
      token: "geheim-token",
    });
    expect(localStorage.getItem(BRIDGE_URL_KEY)).toBe("http://100.64.1.2:8765");
    expect(localStorage.getItem(BRIDGE_TOKEN_KEY)).toBeNull();
    expect(sessionStorage.getItem(BRIDGE_TOKEN_KEY)).toBe("geheim-token");
    expect(liesBridgeKonfig()).toEqual(gespeichert);
  });

  it("lehnt unerlaubte URLs beim Speichern ab", () => {
    expect(() => speichereBridgeKonfig({ basisUrl: "http://example.com" })).toThrow(BridgeFehler);
    expect(localStorage.getItem(BRIDGE_URL_KEY)).toBeNull();
  });

  it("nutzt window.location.origin als Fallback, wenn zulässig", () => {
    const konfig = liesBridgeKonfig();
    const origin = window.location.origin;
    if (istErlaubteBridgeUrl(origin)) {
      expect(konfig.basisUrl).toBe(origin.replace(/\/+$/, ""));
    } else {
      expect(konfig.basisUrl).toBe("");
    }
  });

  it("löscht gespeicherte Werte bei leerer Eingabe", () => {
    speichereBridgeKonfig({ basisUrl: "https://brainfog.ts.net", token: "abc" });
    speichereBridgeKonfig({ basisUrl: "", token: "" });
    expect(localStorage.getItem(BRIDGE_URL_KEY)).toBeNull();
    expect(sessionStorage.getItem(BRIDGE_TOKEN_KEY)).toBeNull();
  });
});

describe("browserInvoke", () => {
  it("sendet POST an /api/invoke/<cmd> mit Bearer-Token und parst JSON", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, anzahl: 3 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    speichereBridgeKonfig({ basisUrl: "http://100.64.10.5:8765", token: "tok123" });
    const ergebnis = await browserInvoke<{ ok: boolean; anzahl: number }>("vault_info", { pfad: "/v" });

    expect(ergebnis).toEqual({ ok: true, anzahl: 3 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://100.64.10.5:8765/api/invoke/vault_info");
    expect(init.method).toBe("POST");
    expect(init.body).toBe(JSON.stringify({ pfad: "/v" }));
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok123");
  });

  it("lehnt ungültige Befehlsnamen vor dem Netzaufruf ab", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    for (const schlecht of ["", "../etc", "GrossBuchstabe", "mit-bindestrich", "a/b"]) {
      await expect(
        browserInvoke(schlecht, {}, { konfig: { basisUrl: "http://localhost:8765" } }),
      ).rejects.toMatchObject({ code: "ungueltiger_befehl" });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("meldet 401 als nicht_autorisiert", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("Unauthorized", { status: 401 })));
    await expect(
      browserInvoke("vault_info", {}, { konfig: { basisUrl: "http://localhost:8765" } }),
    ).rejects.toMatchObject({ code: "nicht_autorisiert", status: 401 });
  });

  it("meldet Netzwerkfehler als offline", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await expect(
      browserInvoke("vault_info", {}, { konfig: { basisUrl: "http://localhost:8765" } }),
    ).rejects.toMatchObject({ code: "offline" });
  });

  it("bricht bei Timeout über AbortController ab", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(
        (_url: string, init?: RequestInit) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              const err = new Error("Aborted");
              err.name = "AbortError";
              reject(err);
            });
          }),
      ),
    );

    await expect(
      browserInvoke("vault_info", {}, { konfig: { basisUrl: "http://localhost:8765" }, timeoutMs: 20 }),
    ).rejects.toMatchObject({ code: "timeout" });
  });

  it("meldet 5xx mit JSON-, Klartext- und Whitespace-Body als http_fehler", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ fehler: "Vault gesperrt" }), {
          status: 500,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    await expect(
      browserInvoke("vault_info", {}, { konfig: { basisUrl: "http://localhost:8765" } }),
    ).rejects.toMatchObject({ code: "http_fehler", status: 500, message: "Vault gesperrt" });

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("Dienst überlastet", { status: 503 })));
    await expect(
      browserInvoke("vault_info", {}, { konfig: { basisUrl: "http://localhost:8765" } }),
    ).rejects.toMatchObject({ code: "http_fehler", status: 503, message: "Dienst überlastet" });

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("   \n\t  ", { status: 502 })));
    await expect(
      browserInvoke("vault_info", {}, { konfig: { basisUrl: "http://localhost:8765" } }),
    ).rejects.toMatchObject({ code: "http_fehler", status: 502, message: "HTTP 502" });
  });

  it("meldet 200 mit kaputtem JSON als ungueltige_antwort", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{kaputt", { status: 200 })));
    await expect(
      browserInvoke("vault_info", {}, { konfig: { basisUrl: "http://localhost:8765" } }),
    ).rejects.toMatchObject({ code: "ungueltige_antwort" });
  });
});

describe("pruefeBridgeVerbindung", () => {
  it("meldet verbunden inklusive Version bei /api/health", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ status: "ok", version: "0.8.98" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );

    const status = await pruefeBridgeVerbindung({ basisUrl: "https://brainfog.tail.ts.net" });
    expect(status).toEqual({ verbunden: true, version: "0.8.98" });
  });

  it("meldet getrennt bei ungültiger URL oder Netzwerkfehler", async () => {
    expect(await pruefeBridgeVerbindung({ basisUrl: "http://example.com" })).toMatchObject({
      verbunden: false,
    });

    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Network down")));
    expect(await pruefeBridgeVerbindung({ basisUrl: "http://localhost:8765" })).toEqual({
      verbunden: false,
      fehler: "Bridge nicht erreichbar",
    });
  });
});

describe("browserFaehigkeiten", () => {
  it("trennt Desktop- und Browser-Fähigkeiten sauber", () => {
    expect(browserFaehigkeiten(true)).toEqual({
      mikroLokal: true,
      dateiDialogLokal: true,
      fensterSystem: true,
      lesen: true,
      notizen: true,
      gehirn: true,
    });

    expect(browserFaehigkeiten(false)).toEqual({
      mikroLokal: false,
      dateiDialogLokal: false,
      fensterSystem: false,
      lesen: true,
      notizen: true,
      gehirn: true,
    });
  });
});

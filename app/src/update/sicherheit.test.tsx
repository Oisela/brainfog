// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { gesetzt } = vi.hoisted(() => ({ gesetzt: vi.fn() }));

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
// React 19 drops a state update after unmount without a warning, so only the setter itself can show one.
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return {
    ...react,
    useState: (start: unknown) => {
      const [wert, setze] = react.useState(start);
      return [
        wert,
        (neu: unknown) => {
          gesetzt(neu);
          setze(neu);
        },
      ];
    },
  };
});

import { invoke } from "@tauri-apps/api/core";
import type { ReleaseInfo } from "./release";
import {
  befundQuittieren,
  istAelter,
  resetStartBericht,
  rueckfallQuittieren,
  startBericht,
  startOk,
  useStartBericht,
  vorigeUrl,
  type StartBericht,
} from "./sicherheit";

const bericht: StartBericht = {
  version: "0.5.0",
  schema: 1,
  neue_version: true,
  vorige: { version: "0.4.0", bis: "2026-10-30T08:00:00+01:00", schema: 1 },
  befund: { version: "0.5.0", vault_fehler: "kaputt", neue_fehler: [] },
  schema_sprung: false,
};

let antworten: Record<string, unknown>;
let aufraeumen: (() => void)[] = [];

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  resetStartBericht();
  gesetzt.mockClear();
  antworten = { update_start: bericht, update_befund_quittieren: null, start_ok: null, rueckfall_quittieren: null };
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockImplementation(async (cmd: string) => {
    const a = antworten[cmd];
    if (a instanceof Error) throw a;
    return a;
  });
});

afterEach(() => {
  for (const f of aufraeumen) f();
  aufraeumen = [];
});

const aufrufe = (cmd: string) => vi.mocked(invoke).mock.calls.filter((c) => c[0] === cmd);

function Probe() {
  const b = useStartBericht();
  return <>{b ? (b.befund?.vault_fehler ?? "ohne Befund") : "null"}</>;
}

/** Mounts one subscriber; `ende` unmounts it. */
async function abonniere() {
  const wurzel = document.createElement("div");
  const root = createRoot(wurzel);
  await act(async () => root.render(<Probe />));
  const ende = () => act(() => root.unmount());
  aufraeumen.push(ende);
  return { text: () => wurzel.textContent, ende };
}

describe("startBericht", () => {
  it("runs the check once for parallel and later calls, until the reset", async () => {
    expect(await Promise.all([startBericht(), startBericht()])).toEqual([bericht, bericht]);
    await startBericht();
    expect(aufrufe("update_start")).toHaveLength(1);

    resetStartBericht();
    antworten.update_start = { ...bericht, version: "0.6.0" };
    expect((await startBericht())?.version).toBe("0.6.0");
    expect(aufrufe("update_start")).toHaveLength(2);
  });

  it("gives null instead of rejecting and does not try again", async () => {
    antworten.update_start = new Error("kein Vault");
    expect(await startBericht()).toBeNull();
    expect(await startBericht()).toBeNull();
    expect(aufrufe("update_start")).toHaveLength(1);
  });
});

describe("befundQuittieren and useStartBericht", () => {
  it("hides the finding for every subscriber and for later ones", async () => {
    const a = await abonniere();
    const b = await abonniere();
    expect([a.text(), b.text()]).toEqual(["kaputt", "kaputt"]);

    await act(() => befundQuittieren());
    expect([a.text(), b.text()]).toEqual(["ohne Befund", "ohne Befund"]);
    expect((await abonniere()).text()).toBe("ohne Befund");
    expect(await startBericht()).toEqual({ ...bericht, befund: null });
    expect(aufrufe("update_befund_quittieren")).toHaveLength(1);
    expect(aufrufe("update_start")).toHaveLength(1);
  });

  it("keeps the finding and rejects when the shell could not store it", async () => {
    const a = await abonniere();
    antworten.update_befund_quittieren = new Error("Platte voll");
    await act(() => expect(befundQuittieren()).rejects.toThrow("Platte voll"));
    expect(a.text()).toBe("kaputt");
    expect(await startBericht()).toEqual(bericht);
  });

  it("stays null when the check could not run", async () => {
    antworten.update_start = new Error("kein Vault");
    const a = await abonniere();
    await act(() => befundQuittieren());
    expect(a.text()).toBe("null");
    expect(await startBericht()).toBeNull();
  });

  it("no longer tells an unmounted subscriber, only the others", async () => {
    const weg = await abonniere();
    const da = await abonniere();
    weg.ende();
    gesetzt.mockClear();
    await act(() => befundQuittieren());
    expect(gesetzt).toHaveBeenCalledTimes(1);
    expect(da.text()).toBe("ohne Befund");
  });

  it("sets no state when the check ends after the unmount", async () => {
    let fertig!: (b: StartBericht) => void;
    antworten.update_start = new Promise<StartBericht>((r) => (fertig = r));
    const a = await abonniere();
    a.ende();
    fertig(bericht);
    expect(await startBericht()).toEqual(bericht);
    await Promise.resolve();
    expect(gesetzt).not.toHaveBeenCalled();
  });
});

describe("startOk and rueckfallQuittieren", () => {
  it("reports the start once for parallel and later calls, until the reset", async () => {
    const rueckfall = { von: "0.8.16", nach: "0.8.15" };
    antworten.start_ok = rueckfall;
    expect(await Promise.all([startOk(), startOk()])).toEqual([rueckfall, rueckfall]);
    await startOk();
    expect(aufrufe("start_ok")).toHaveLength(1);

    resetStartBericht();
    antworten.start_ok = null;
    expect(await startOk()).toBeNull();
    expect(aufrufe("start_ok")).toHaveLength(2);
  });

  it("gives null instead of rejecting and does not try again", async () => {
    antworten.start_ok = new Error("weg");
    expect(await startOk()).toBeNull();
    expect(await startOk()).toBeNull();
    expect(aufrufe("start_ok")).toHaveLength(1);
  });

  // RueckfallHinweis relies on the rejection: it must not claim the way back was dealt with.
  it("passes a failed acknowledgement on and can try again", async () => {
    antworten.rueckfall_quittieren = new Error("Platte voll");
    await expect(rueckfallQuittieren()).rejects.toThrow("Platte voll");
    antworten.rueckfall_quittieren = null;
    await rueckfallQuittieren();
    expect(aufrufe("rueckfall_quittieren")).toHaveLength(2);
  });
});

describe("vorigeUrl", () => {
  const neu = "https://github.com/Oisela/brainfog/releases";
  const archiv = "https://github.com/Oisela/lernplattform-releases/releases";
  const release = (windows: string, pageUrl = `${neu}/tag/v0.4.0`): ReleaseInfo[] => [
    { version: "0.4.1", date: null, pageUrl: `${neu}/tag/v0.4.1`, assets: { windows: `${neu}/download/v0.4.1/s.exe` } },
    { version: "0.4.0", date: null, pageUrl, assets: { windows, linux: `${neu}/download/v0.4.0/s.AppImage` } },
  ];
  const releases = release(`${neu}/download/v0.4.0/s.exe`);

  it("takes the installer for the platform, else the release page", () => {
    expect(vorigeUrl("0.4.0", releases, "windows")).toBe(`${neu}/download/v0.4.0/s.exe`);
    expect(vorigeUrl("v0.4.0", releases, "linux")).toBe(`${neu}/download/v0.4.0/s.AppImage`);
    expect(vorigeUrl("0.4.0", releases, "macos")).toBe(`${neu}/tag/v0.4.0`);
  });

  it("falls back to the tag in the archive for a version that is not listed", () => {
    for (const v of ["0.3.1", "v0.3.1", "V0.3.1", " 0.3.1 "]) {
      expect(vorigeUrl(v, releases, "windows"), v).toBe(`${archiv}/tag/v0.3.1`);
    }
  });

  it("refuses anything that is no version", () => {
    for (const v of ["", "latest", "0.4", "../../x", "0.3.1/../../evil", "0.3.1?x=1"]) {
      expect(vorigeUrl(v, releases, "windows"), v).toBeNull();
    }
  });

  it("refuses a listed url outside this project's releases", () => {
    for (const url of ["https://example.com/s.exe", "https://github.com/fremd/x/releases/s.exe", `${neu}/../../x/s.exe`]) {
      expect(vorigeUrl("0.4.0", release(url), "windows"), url).toBeNull();
      expect(vorigeUrl("0.4.0", release(`${neu}/download/v0.4.0/s.exe`, url), "macos"), url).toBeNull();
    }
  });
});

describe("istAelter", () => {
  it("is true only for an older version", () => {
    expect(istAelter("0.4.9", "0.5.0")).toBe(true);
    expect(istAelter("0.9.0", "0.10.0")).toBe(true);
    expect(istAelter("0.5.0-rc.1", "0.5.0")).toBe(true);
    expect(istAelter("0.5.0", "0.5.0")).toBe(false);
    expect(istAelter("v0.5.0", "0.5.0")).toBe(false);
    expect(istAelter("0.6.0", "0.5.0")).toBe(false);
  });

  it("is false when either side is no version", () => {
    expect(istAelter("kaputt", "0.5.0")).toBe(false);
    expect(istAelter("0.4.0", "")).toBe(false);
  });
});

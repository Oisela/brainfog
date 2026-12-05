import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Einstellungen } from "../ansichten/Einstellungen";
import { leseKontext } from "../feedback/kontext";
import { VaultContext } from "../vault";
import { BackupAnzeige, SyncAnzeige } from "./SeiteDaten";
import { FeedbackListe } from "../bau/SeiteFeedback";
import { LernzeitAnzeige } from "./SeiteLernen";
import { SEITE_KEY } from "./seiten";
const FEEDBACKS = [
    {
        id: "01JD0000000000000000000002",
        titel: "Abstände in der Seitenleiste",
        art: "aussehen",
        erstellt: "2026-10-30T09:15:00+01:00",
        ansicht: "einstellungen/darstellung",
        status: "in-arbeit",
        antwort: "Ist dran, kommt mit 0.5.",
        antwort_am: "2026-10-30",
    },
    {
        id: "01JD0000000000000000000001",
        titel: "Knopf zu hoch",
        art: "fehler",
        erstellt: "2026-10-28T10:00:00+01:00",
        ansicht: "lernen",
        status: "erledigt",
        antwort: "Behoben.",
        antwort_am: "2026-10-29",
    },
];
const ANTWORTEN = {
    feedback_liste: FEEDBACKS,
    tagesgrenze_lesen: 60,
    lernzeit_heute: { minuten: 35, grenze_min: 60, erreicht: false },
    faecher_uebersicht: { faecher: [], kaputt: [] },
    tutor_key_da: false,
    backup_status: {
        ordner: "C:/b",
        letztes: null,
        anzahl: 0,
        warnung: true,
        uncommitted: null,
    },
};
vi.mock("@tauri-apps/api/core", () => ({
    invoke: vi.fn(async (befehl) => {
        if (befehl === "sync_status")
            throw "Git ist nicht installiert oder nicht im PATH.";
        if (befehl in ANTWORTEN)
            return ANTWORTEN[befehl];
        throw `unbekannter Befehl ${befehl}`;
    }),
}));
vi.mock("../update/VersionInfo", () => ({ default: () => _jsx("p", { children: "Version v0.0.0" }) }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const JETZT = new Date(2026, 9, 30, 15, 0);
describe("FeedbackListe", () => {
    it("shows open feedback with kind, date, status and answer; done ones in a closed archive", () => {
        const html = renderToString(_jsx(FeedbackListe, { liste: FEEDBACKS, jetzt: JETZT }));
        const [offen, archiv] = html.split('<details class="feedback-archiv"');
        expect(offen).toContain("Abstände in der Seitenleiste");
        expect(offen).toContain("Aussehen");
        expect(offen).toContain("In Arbeit");
        expect(offen).toContain("heute 09:15");
        expect(offen).toContain("Ist dran, kommt mit 0.5.");
        expect(offen).toContain("Antwort der Leitung");
        expect(offen).not.toContain("Knopf zu hoch");
        expect(archiv).toContain("Knopf zu hoch");
        expect(archiv).toContain("Erledigt");
        expect(archiv).not.toMatch(/^[^>]*\bopen\b/);
    });
    it("says when everything is done and when there is nothing yet", () => {
        const fertig = renderToString(_jsx(FeedbackListe, { liste: [FEEDBACKS[1]], jetzt: JETZT }));
        expect(fertig).toContain("Alles abgehakt");
        expect(renderToString(_jsx(FeedbackListe, { liste: [], jetzt: JETZT }))).toContain("Noch keine Feedbacks");
    });
});
describe("Anzeigen", () => {
    it("shows today's learning time quietly", () => {
        const html = renderToString(_jsx(LernzeitAnzeige, { l: { minuten: 35, grenze_min: 60, erreicht: false } }));
        expect(html).toContain("heute 35 von 60 min");
        expect(html).toContain('role="meter"');
        expect(html).not.toContain("Obergrenze erreicht");
        const ohne = renderToString(_jsx(LernzeitAnzeige, { l: { minuten: 5, grenze_min: null, erreicht: false } }));
        expect(ohne).not.toContain("meter");
    });
    it("explains backup and sync state", () => {
        const b = renderToString(_jsx(BackupAnzeige, { s: { ordner: "C:/b", letztes: null, anzahl: 0, warnung: true, uncommitted: 2 }, jetzt: JETZT }));
        expect(b).toContain("Noch kein Backup");
        expect(b).toContain("status-hilfe");
        expect(b).toContain("C:/b");
        const s = renderToString(_jsx(SyncAnzeige, { s: { git: false, remote: false, status: null, konflikte: [] } }));
        expect(s).toContain("kein Git-Repository");
    });
});
describe("Einstellungen als Seiten", () => {
    let ziel;
    let root;
    beforeEach(() => {
        localStorage.clear();
        history.replaceState(null, "", "/");
        ziel = document.createElement("div");
        document.body.appendChild(ziel);
        root = createRoot(ziel);
    });
    afterEach(() => {
        act(() => root.unmount());
        ziel.remove();
    });
    async function zeige() {
        await act(async () => {
            root.render(_jsx(VaultContext.Provider, { value: { vault: { root: "C:/vault", id: "v", schema: 1, device: "pc", devices: [], stats: {} }, wechsle: () => { }, fehler: null }, children: _jsx(Einstellungen, {}) }));
        });
        await act(async () => {
            await new Promise((r) => setTimeout(r, 0));
        });
    }
    const reiter = () => [...ziel.querySelectorAll('[role="tab"]')];
    const gewaehlt = () => reiter().find((r) => r.getAttribute("aria-selected") === "true")?.textContent;
    it("opens the first page, remembers the chosen one in storage and address", async () => {
        await zeige();
        expect(reiter().map((r) => r.textContent)).toEqual(["Darstellung", "Lernen", "Daten", "Dateien", "Sprache", "Schreiben", "Verbindungen", "Tutor", "MCP", "Über"]);
        expect(gewaehlt()).toBe("Darstellung");
        expect(ziel.textContent).toContain("Farbschema");
        expect(ziel.querySelector('[role="switch"]')).not.toBeNull();
        await act(async () => reiter()[2].click());
        await act(async () => {
            await new Promise((r) => setTimeout(r, 0));
        });
        expect(gewaehlt()).toBe("Daten");
        expect(localStorage.getItem(SEITE_KEY)).toBe("daten");
        expect(location.hash).toBe("#einstellungen/daten");
        expect(leseKontext().ansicht).toBe("einstellungen/daten");
        expect(ziel.textContent).toContain("Git ist nicht installiert");
        expect(ziel.textContent).not.toContain("Farbschema");
    });
    it("offers one look: scheme, the switch „Weniger Bewegung“ (off by default) and the reading font (0.8.20, A1)", async () => {
        await zeige();
        const text = ziel.textContent;
        expect(text).not.toContain("Farbwelt");
        expect(text).not.toContain("Lichtbank");
        const knoepfe = (gruppe) => [...ziel.querySelectorAll(`[role="group"][aria-label="${gruppe}"] button`)].map((b) => b.textContent);
        expect(knoepfe("Farbschema")).toEqual(["System", "Hell", "Dunkel"]);
        expect(knoepfe("Textschrift")).toEqual(["Inter", "Atkinson", "Mit Serifen"]);
        const schalter = [...ziel.querySelectorAll('[role="switch"]')].find((b) => b.textContent === "Weniger Bewegung");
        expect(schalter.getAttribute("aria-checked")).toBe("false");
        await act(async () => schalter.click());
        expect(schalter.getAttribute("aria-checked")).toBe("true");
        expect(document.documentElement.dataset.anim).toBe("aus");
        expect(JSON.parse(localStorage.getItem("lern.darstellung")).wenigerBewegung).toBe(true);
        await act(async () => schalter.click());
        expect(document.documentElement.dataset.anim).toBe("an");
    });
    it("starts on the page named in the address and is keyboard operable", async () => {
        history.replaceState(null, "", "/#einstellungen/lernen");
        await zeige();
        expect(gewaehlt()).toBe("Lernen");
        expect(ziel.textContent).toContain("heute 35 von 60 min");
        expect(ziel.querySelector("#tagesgrenze").value).toBe("60");
        // Only the chosen tab is in the tab order.
        expect(reiter().map((r) => r.tabIndex)).toEqual([-1, 0, -1, -1, -1, -1, -1, -1, -1, -1]);
        const liste = ziel.querySelector('[role="tablist"]');
        await act(async () => {
            reiter()[1].focus();
            liste.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
        });
        await act(async () => {
            await new Promise((r) => setTimeout(r, 0));
        });
        expect(gewaehlt()).toBe("Daten");
        expect(document.activeElement?.textContent).toBe("Daten");
        expect(ziel.textContent).toContain("Git ist nicht installiert");
        expect(ziel.textContent).toContain("Noch kein Backup");
        await act(async () => {
            liste.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true }));
        });
        expect(gewaehlt()).toBe("Über");
        expect(ziel.querySelector('[data-testid="vault-pfad"]')?.textContent).toBe("C:/vault");
    });
    it("forgets the page in the address when the settings close", async () => {
        await zeige();
        expect(location.hash).toBe("#einstellungen/darstellung");
        act(() => root.unmount());
        root = createRoot(ziel);
        expect(location.hash).toBe("");
    });
    it("filters tabs when searching in the settings index while keeping the chosen page", async () => {
        await zeige();
        const suche = ziel.querySelector("#esuche");
        expect(suche).not.toBeNull();
        await act(async () => {
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
            setter?.call(suche, "Daten");
            suche.dispatchEvent(new Event("input", { bubbles: true, cancelable: true }));
        });
        // "Darstellung" bleibt als gewählte Seite, "Daten" als Suchtreffer
        expect(reiter().map((r) => r.textContent)).toEqual(["Darstellung", "Daten"]);
    });
    it("keeps tabIndex 0 and aria-selected on the active page even when search filters others", async () => {
        await zeige();
        expect(gewaehlt()).toBe("Darstellung");
        const suche = ziel.querySelector("#esuche");
        await act(async () => {
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
            setter?.call(suche, "Daten");
            suche.dispatchEvent(new Event("input", { bubbles: true, cancelable: true }));
        });
        const sichtbare = reiter();
        expect(sichtbare.map((r) => r.textContent)).toEqual(["Darstellung", "Daten"]);
        expect(sichtbare[0].tabIndex).toBe(0);
        expect(sichtbare[0].getAttribute("aria-selected")).toBe("true");
    });
    it("cycles arrow keys only through visible filtered tabs without opening hidden ones", async () => {
        await zeige();
        expect(gewaehlt()).toBe("Darstellung");
        const suche = ziel.querySelector("#esuche");
        // Filter to "Vault" which matches only "Daten", "Dateien" and "Über"
        await act(async () => {
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
            setter?.call(suche, "Vault");
            suche.dispatchEvent(new Event("input", { bubbles: true, cancelable: true }));
        });
        const sichtbare = reiter();
        // "Darstellung" bleibt als gewählte Seite sichtbar neben den Treffern
        expect(sichtbare.map((r) => r.textContent)).toEqual(["Darstellung", "Daten", "Dateien", "Über"]);
        expect(sichtbare[0].tabIndex).toBe(0);
        const liste = ziel.querySelector('[role="tablist"]');
        await act(async () => {
            sichtbare[0].focus();
            liste.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
        });
        expect(gewaehlt()).toBe("Daten");
        expect(document.activeElement?.textContent).toBe("Daten");
        await act(async () => {
            liste.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
        });
        expect(gewaehlt()).toBe("Dateien");
        await act(async () => {
            liste.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
        });
        expect(gewaehlt()).toBe("Über");
        expect(document.activeElement?.textContent).toBe("Über");
        await act(async () => {
            liste.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
        });
        expect(gewaehlt()).toBe("Daten");
        expect(document.activeElement?.textContent).toBe("Daten");
    });
    it("keeps the chosen page in seiten when filtered out by search, keeping aria-selected and aria-labelledby valid", async () => {
        await zeige();
        expect(gewaehlt()).toBe("Darstellung");
        const suche = ziel.querySelector("#esuche");
        // Filter auf "Sprache", was nur "Sprache" trifft
        await act(async () => {
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
            setter?.call(suche, "Sprache");
            suche.dispatchEvent(new Event("input", { bubbles: true, cancelable: true }));
        });
        const sichtbare = reiter();
        expect(sichtbare.map((r) => r.textContent)).toEqual(["Darstellung", "Sprache"]);
        // Genau ein Reiter hat aria-selected="true"
        const ausgewaehlt = sichtbare.find((r) => r.getAttribute("aria-selected") === "true");
        expect(ausgewaehlt?.id).toBe("tab-darstellung");
        // Das Tabpanel verweist auf die vorhandene Reiter-ID
        const panel = ziel.querySelector("#einstellungen-seite");
        expect(panel.getAttribute("aria-labelledby")).toBe("tab-darstellung");
        expect(ziel.querySelector("#tab-darstellung")).toBe(ausgewaehlt);
    });
    it("shows hint 'Keine Treffer' when search matches nothing", async () => {
        await zeige();
        expect(ziel.textContent).not.toContain("Keine Treffer");
        const suche = ziel.querySelector("#esuche");
        await act(async () => {
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
            setter?.call(suche, "UnbekannterBegriff123");
            suche.dispatchEvent(new Event("input", { bubbles: true, cancelable: true }));
        });
        expect(ziel.textContent).toContain("Keine Treffer");
        const status = ziel.querySelector('[role="status"]');
        expect(status?.textContent).toBe("Keine Treffer");
        // Gewählte Seite bleibt dennoch sichtbar
        expect(gewaehlt()).toBe("Darstellung");
        // Suche leeren entfernt Hinweis wieder
        await act(async () => {
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
            setter?.call(suche, "");
            suche.dispatchEvent(new Event("input", { bubbles: true, cancelable: true }));
        });
        expect(ziel.textContent).not.toContain("Keine Treffer");
    });
    it("does not render the vault states list on page 'Über'", async () => {
        history.replaceState(null, "", "/#einstellungen/ueber");
        await zeige();
        expect(gewaehlt()).toBe("Über");
        expect(ziel.querySelector(".ub-liste")).toBeNull();
        expect(ziel.textContent).toContain("Zu den Vault-Ständen unter Daten …");
    });
    it("scrolls to #e-update and focuses it when clicking the link button on 'Über'", async () => {
        history.replaceState(null, "", "/#einstellungen/ueber");
        await zeige();
        expect(gewaehlt()).toBe("Über");
        const knopf = [...ziel.querySelectorAll("button")].find((b) => b.textContent?.includes("Zu den Vault-Ständen unter Daten"));
        expect(knopf).toBeDefined();
        const scrollSpy = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => { });
        try {
            await act(async () => {
                knopf?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
            });
            await act(async () => {
                await new Promise((r) => setTimeout(r, 10));
            });
            expect(gewaehlt()).toBe("Daten");
            const updateSection = ziel.querySelector("#e-update");
            expect(updateSection).not.toBeNull();
            expect(document.activeElement).toBe(updateSection);
            expect(scrollSpy).toHaveBeenCalled();
        }
        finally {
            scrollSpy.mockRestore();
        }
    });
    it("labels the search input with a label element without duplicate aria-label", async () => {
        await zeige();
        const suche = ziel.querySelector("#esuche");
        expect(suche).not.toBeNull();
        expect(suche.getAttribute("aria-label")).toBeNull();
        const label = ziel.querySelector('label[for="esuche"]');
        expect(label?.textContent).toContain("Einstellungen durchsuchen");
    });
    it("shows the default model and effort section on Einstellungen › Tutor (0.8.22, VB1)", async () => {
        history.replaceState(null, "", "/#einstellungen/tutor");
        await zeige();
        expect(gewaehlt()).toBe("Tutor");
        expect(ziel.querySelector('[data-testid="tutor-modelle"]')).not.toBeNull();
    });
});

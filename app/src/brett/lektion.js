import { Channel, invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { neueId, tauriBrettApi } from "./api";
import { chat, spricht } from "./chat";
import { EINHEIT, KACHEL_ZEIGEN } from "./geometrie";
import { gezeigtesBrett } from "../buehne/zustand";
import { offeneDatei } from "../tutor/frei/api";
import { freiSteuerung } from "../tutor/frei/steuerung";
import { stueckOderVorschau } from "./vorschau";
/** The stream of a turn; while preparing, `gelesen` is a source just read (K4b) and `aktion` live activity (LZ1). */
export function kanal(stueck, gelesen, aktion) {
    const k = new Channel();
    k.onmessage = (m) => {
        if (m.gelesen !== undefined)
            gelesen?.(m.gelesen);
        else if (m.aktion !== undefined)
            aktion?.(m.aktion);
        else
            stueckOderVorschau(m, stueck);
    };
    return k;
}
/** The commands of `app/src-tauri/src/tutor_lektion.rs` (0.7, K4); the rules are in the core. */
export const lektionApi = {
    start: (wo) => invoke("tutor_lektion_start", { datei: wo.datei ?? null, cortex: wo.cortex ?? null }),
    gliederung: (datei) => invoke("tutor_lektion_gliederung", { datei }),
    /** QE2: the model reads the first pages; only on a click, where neither bookmarks nor contents exist. */
    gliederungErkennen: (datei) => invoke("tutor_lektion_gliederung_erkennen", { datei }),
    vorbereiten: (wunsch, kontext, stueck, gelesen, aktion, antwort, vorbereitung, modell) => invoke("tutor_lektion_vorbereiten", {
        wunsch,
        kontext,
        kanal: kanal(stueck, gelesen, aktion),
        rueckfrage: antwort ?? null,
        vorbereitung: vorbereitung ?? null,
        // MW1: his pick for this one lesson; without it the core takes the preparation default.
        modell: modell ?? null,
    }),
    go: (wunsch, plan, chat, vorbereitung) => invoke("tutor_lektion_go", { wunsch, plan, chat, vorbereitung: vorbereitung ?? null }),
    weiter: (brett, nochmal, kontext, stueck) => invoke("tutor_lektion_weiter", { brett, nochmal, kontext, kanal: kanal(stueck) }),
    stand: (brett) => invoke("tutor_lektion_stand", { brett }),
    planFrei: (brett, text) => invoke("tutor_plan_frei", { brett, text }),
    /** 0.8.9, H5: the next step of a played lesson begun without the model; `null` at the end. */
    abschnitt: (brett) => invoke("tutor_lektion_abschnitt", { brett }),
    abschnitte: (plan) => invoke("erklaer_abschnitte", { plan }),
    vorbereitung: (plan, geplant) => invoke("erklaer_stand", { plan, geplant }),
    probenOffen: () => invoke("erklaer_proben_offen"),
};
/** VH1: the runs the core logs; their list, and the way back after a reload or a restart. */
export const vorbereitungApi = {
    stand: (id) => invoke("tutor_vorbereitung_stand", { id }),
    offene: () => invoke("tutor_vorbereitungen"),
    weg: (id) => invoke("tutor_vorbereitung_weg", { id }),
};
/**
 * After a start or a reload (VH1): each run not taken by Go nor put away comes back as its window,
 * put away, so the header shows where it stands (VH2: all of them, not only the newest).
 */
export async function vorbereitungZurueck() {
    const offene = await vorbereitungApi.offene().catch(() => []);
    // Oldest first, so the newest ends up the current one.
    for (const v of [...offene].reverse()) {
        if (lektionFenster.fenster().some((f) => f.wo.wieder?.id === v.id))
            continue;
        const w = (v.wunsch ?? {});
        lektionFenster.oeffne({
            cortex: w.cortex ?? null,
            dateien: w.quellen,
            datei: w.blatt,
            was: w.was,
            seite: "start",
            uebung: v.was === "uebung",
            wieder: v,
        });
        lektionFenster.setzeKlein(true);
    }
}
/** What "Weiter" of a plan asks, as the question in the tutor window; the core writes the real order. */
export const LEKTION_WEITER = "Weiter: der nächste Punkt.";
let eintraege = [];
// The one a call without a key means: the last one opened or brought back.
let aktuell = null;
let laufAnzeigen = [];
let fensterZaehler = 0;
const fensterHoerer = new Set();
const fensterMelde = () => {
    const neu = eintraege.flatMap((e) => (e.lauf ? [{ ...e.lauf, key: e.key, fertig: e.fertig, gesamt: e.gesamt }] : []));
    const gleich = neu.length === laufAnzeigen.length && neu.every((n, i) => JSON.stringify(n) === JSON.stringify(laufAnzeigen[i]));
    if (!gleich)
        laufAnzeigen = neu;
    for (const l of fensterHoerer)
        l();
};
const eintrag = (key) => eintraege.find((e) => e.key === (key ?? aktuell));
const aenderung = (key, f) => {
    const e = eintrag(key);
    if (!e)
        return;
    f(e);
    // A new object per change: `fenster()` is a snapshot for `useSyncExternalStore`.
    eintraege = eintraege.map((x) => (x === e ? { ...e } : x));
    fensterMelde();
};
let fensterListe = [];
const liste = () => {
    fensterListe = eintraege.map((e) => ({ key: e.key, wo: e.wo }));
};
/** The lesson and exercise windows (0.7, A5; VH2: several at once): the head shows them. */
export const lektionFenster = {
    /** The window a call without a key means. */
    zustand: () => eintrag()?.wo ?? null,
    /** The window shown, not put away. */
    gezeigt: () => eintraege.find((e) => !e.klein)?.wo ?? null,
    /** All windows, each with the key it asks its own state by. Same array until one is added or goes. */
    fenster: () => fensterListe,
    abonniere(l) {
        fensterHoerer.add(l);
        return () => void fensterHoerer.delete(l);
    },
    /** A new window, shown; those with a run are put away and go on, those without are done with. */
    oeffne(wo) {
        const schon = wo.wieder && eintraege.find((e) => e.vid === wo.wieder?.id);
        if (schon) {
            this.setzeKlein(false, schon.key);
            return schon.key;
        }
        const key = `fenster-${++fensterZaehler}`;
        eintraege = [
            ...eintraege.filter((e) => e.lauf || e.wo.wieder).map((e) => ({ ...e, klein: true })),
            { key, wo, klein: false, lauf: null, vid: wo.wieder?.id ?? null, fertig: 0, gesamt: 0 },
        ];
        aktuell = key;
        liste();
        fensterMelde();
        return key;
    },
    schliesse(key) {
        const k = key ?? aktuell;
        eintraege = eintraege.filter((e) => e.key !== k);
        if (aktuell === k)
            aktuell = eintraege.at(-1)?.key ?? null;
        liste();
        fensterMelde();
    },
    /** Put away while it prepares (4. 12.): it stays mounted and works on, the header brings it back. */
    klein: (key) => eintrag(key)?.klein ?? false,
    setzeKlein(klein, key) {
        const e = eintrag(key);
        if (!e || e.klein === klein)
            return;
        if (klein)
            return aenderung(e.key, (x) => (x.klein = true));
        // One shown at a time: the one that was shown goes away, or is gone if it never ran.
        eintraege = eintraege.filter((x) => x === e || x.lauf || x.wo.wieder).map((x) => (x === e ? { ...x, klein: false } : { ...x, klein: true }));
        aktuell = e.key;
        liste();
        fensterMelde();
    },
    lauf: (key) => eintrag(key)?.lauf ?? null,
    /** The runs the header lists. Same array until one changes. */
    laeufe: () => laufAnzeigen,
    melde(lauf, key, fortschritt) {
        aenderung(key, (e) => {
            e.lauf = lauf;
            if (fortschritt)
                Object.assign(e, fortschritt);
        });
    },
    /** For tests only. */
    leere() {
        eintraege = [];
        aktuell = null;
        liste();
        fensterMelde();
    },
};
// The `t` of the line last seen: the line he closed without Go stays open in the core.
let imChatGesehen = null;
/**
 * "Mit diesen Quellen" or "Anpassen" in the chat (0.7, A9): on each grown log, the core's open
 * `wb_lektion_start` line opens the lesson window once, unless one is open already. `merken`
 * only notes the line, as on mounting: a line from before a restart opens nothing.
 */
export async function lektionImChat(merken = false, beiOeffnen) {
    const z = await invoke("tutor_lektion_im_chat").catch(() => null);
    const schluessel = z?.t ?? null;
    if (schluessel === imChatGesehen)
        return;
    imChatGesehen = schluessel;
    if (z && !merken && !lektionFenster.gezeigt()) {
        lektionFenster.oeffne({ cortex: z.cortex, dateien: z.dateien, was: z.was, seite: z.seite });
        beiOeffnen?.();
    }
}
/** Listens for `lektionImChat` while the app shell runs, after noting any open line from before. */
export function useLektionImChat(beiOeffnen, api = tauriBrettApi) {
    const beiRef = useRef(beiOeffnen);
    beiRef.current = beiOeffnen;
    useEffect(() => {
        let aus = false;
        let weg;
        const gemerkt = lektionImChat(true);
        api.beiVerlauf(() => void gemerkt.then(() => (aus ? undefined : lektionImChat(false, beiRef.current)))).then((w) => (aus ? w() : (weg = w)), () => { });
        return () => {
            aus = true;
            weg?.();
        };
    }, [api]);
}
// The plan of each board as last read, and the boards whose last "Weiter" failed: the next one
// asks for the same dot again (`nochmal`, K4 M2), as the core wrote that dot already.
const staende = new Map();
const wieder = new Set();
const hoerer = new Set();
const melde = () => hoerer.forEach((l) => l());
export const plan = {
    stand: (brett) => (brett && staende.get(brett)) || null,
    /** The last "Weiter" of this board failed: the next one asks for the same dot again. */
    nochmal: (brett) => wieder.has(brett),
    abonniere(l) {
        hoerer.add(l);
        return () => void hoerer.delete(l);
    },
    async lies(brett) {
        try {
            staende.set(brett, await lektionApi.stand(brett));
        }
        catch {
            // Outside the app or a board without a log: no dots, the board works as before.
            staende.set(brett, null);
        }
        melde();
    },
    /** For tests only. */
    leere() {
        staende.clear();
        wieder.clear();
        melde();
    },
};
/** The dots of board `brett`, read again whenever its events may have grown (a step, a block). */
export function usePlanStand(brett, api = tauriBrettApi) {
    useEffect(() => {
        if (!brett)
            return;
        void plan.lies(brett);
        let aus = false;
        let weg;
        api.beiVerlauf(() => void plan.lies(brett)).then((w) => (aus ? w() : (weg = w)), () => { });
        return () => {
            aus = true;
            weg?.();
        };
    }, [brett, api]);
    return useSyncExternalStore(plan.abonniere, () => plan.stand(brett));
}
/** "Daraus mache ich drei Schritte: 1. … Passt das?" (skills/whiteboard.md): the tutor proposes a plan in free mode. */
export const istVorschlag = (antwort) => /Daraus mache ich\b/i.test(antwort) && /^\s*1[.)]\s/m.test(antwort);
/** The steps of a proposal, its numbered lines without the number, for the tutor window. */
export const vorschlagSchritte = (antwort) => antwort.split("\n").flatMap((z) => {
    const m = /^\s*\d+[.)]\s+(.*)$/.exec(z);
    return m ? [m[1].trim()] : [];
});
const letzteAntwort = () => freiSteuerung.zustand().stand?.verlauf?.at(-1)?.antwort ?? "";
/**
 * What "Weiter" on board `brett` does now: `plan` goes to the next dot of the running plan,
 * `vorschlag` turns the tutor's proposal into the plan first (test point 12), `null` is the
 * whiteboard's own "Weiter" as before.
 */
export function planDran(brett) {
    const s = plan.stand(brett);
    // After the last Weiter the core wrote `wb_plan_ende`; a failed round of the end is asked for again (#643).
    if (s && (!s.fertig || wieder.has(brett)))
        return "plan";
    return istVorschlag(letzteAntwort()) ? "vorschlag" : null;
}
/** Calls `l` when `planDran` may have changed: the plan or the talk moved. */
export function abonniereDran(l) {
    const a = plan.abonniere(l);
    const b = freiSteuerung.abonniere(l);
    return () => {
        a();
        b();
    };
}
/** What the tutor sees beside the order: the board by its ID even before the page reported it (right after Go). */
export function kontext(brett) {
    const sicht = gezeigtesBrett();
    return { ansicht: "tutor", fach: null, blatt: null, brett: sicht?.id === brett ? sicht : { id: brett, schritt: null, schritte: 0 }, datei: offeneDatei(), stift: null };
}
// ---- Playing a prepared lesson (0.8.9, H5) ----
// The preparation built a section per step: a tile and its Drehbuch. „Weiter“ plays it sentence by
// sentence, with no model: the sentence to the tutor bar and the voice, the commands to the tile.
/** How big a section's tile is laid: the size the probe ran at (docs/format/erklaerkachel.md). */
const KACHEL = { b: 960 / EINHEIT, h: 540 / EINHEIT };
/** Between two chapters on the board, in units (rule 6: the next one to the right). */
const ABSTAND = 4;
const abspiele = new Map();
/** The explanation tiles on screen, by tafel: the bridge to send commands through. */
const kacheln = new Map();
const istSchritt = (b) => "schritt" in b;
/** Where the Drehbuch stands after line `bis`: the tile's step and each slider's last value. */
function standBis(d, bis) {
    let schritt = 0;
    const regler = new Map();
    for (const z of d.slice(0, bis + 1))
        for (const b of (z.befehle ?? [])) {
            if (istSchritt(b))
                schritt = b.schritt;
            if ("regler" in b)
                regler.set(b.regler.name, b.regler.wert);
        }
    return { schritt, regler };
}
/**
 * The commands for line `zeile`: without a step of its own the last sentence's marks go first
 * (strikes stay). A jump other than one forward lays the tile's sliders anew, so the values the
 * Drehbuch set before come again right after it (Für H5, items 2 and 4).
 */
export function befehleFuer(d, zeile) {
    const eigene = (d[zeile]?.befehle ?? []);
    const vorher = standBis(d, zeile - 1);
    const aus = eigene.some(istSchritt) ? [] : [{ weg: "fluechtig" }];
    for (const b of eigene) {
        aus.push(b);
        if (istSchritt(b) && b.schritt !== vorher.schritt + 1)
            for (const [name, wert] of vorher.regler)
                aus.push({ regler: { name, wert } });
    }
    return aus;
}
/** What brings a tile that (re)started to where the Drehbuch stands: step, sliders, this sentence's marks. */
export function nachspielen(d, zeile) {
    const { schritt, regler } = standBis(d, zeile);
    const zeichen = (d[zeile]?.befehle ?? []).filter((b) => "zeige" in b);
    return [...(schritt ? [{ schritt }] : []), ...[...regler].map(([name, wert]) => ({ regler: { name, wert } })), ...zeichen];
}
const abschnittVon = (a) => a.abschnitte.find((x) => x.punkt === a.punkt);
const sende = (tafel, befehle) => {
    const b = tafel ? kacheln.get(tafel) : undefined;
    for (const x of befehle)
        b?.befehl(x);
};
function spiele(a) {
    const ab = abschnittVon(a);
    const zeile = ab?.drehbuch[a.zeile];
    if (!ab || !zeile)
        return;
    chat.setze({ satz: zeile.satz });
    void spricht(zeile.satz);
    sende(ab.tafel, befehleFuer(ab.drehbuch, a.zeile));
}
/** The section's tile to the right of all that lies (rule 6), unless it lies there already. */
async function lege(brett, tafel, api) {
    const st = await api.lesen(brett);
    if (st.elemente.some((e) => e.art === "tafel" && e.ziel === tafel))
        return;
    const rechts = Math.max(0, ...st.elemente.map((e) => ("x" in e && "b" in e && typeof e.b === "number" ? e.x + e.b + ABSTAND : 0)));
    await api.anhaengen(brett, { art: "brett_lege", wer: "tutor", element: { art: "tafel", id: neueId(), ziel: tafel, x: rechts, y: 0, ...KACHEL } });
}
export const abspiel = {
    /** After Go: the board plays the sections of the preparation `plan`. */
    beginne(brett, abschnitte) {
        abspiele.set(brett, { abschnitte, punkt: null, zeile: 0, tafel: null });
    },
    /** An explanation tile signs on with its bridge once ready (again after „Neu starten“), off with `null`. */
    kachel(tafel, bruecke, el) {
        if (!bruecke)
            return void kacheln.delete(tafel);
        kacheln.set(tafel, bruecke);
        let gespielt = false;
        for (const a of abspiele.values()) {
            const ab = a.tafel === tafel ? abschnittVon(a) : undefined;
            if (!ab)
                continue;
            gespielt = true;
            sende(tafel, nachspielen(ab.drehbuch, a.zeile));
            // The view glides to the tile Hans speaks about.
            if (el)
                document.dispatchEvent(new CustomEvent(KACHEL_ZEIGEN, { detail: el }));
        }
        // A frame starts at step 0, where every `data-schritt` is hidden: without a sentence about it
        // (after a restart, a section not yet or no longer played) only title and sliders would show (LK1).
        if (!gespielt)
            bruecke.befehl({ ende: true });
    },
    /** The tafel the played lesson on `brett` speaks about now, so "Zum Schritt" finds its tile. */
    tafel: (brett) => abspiele.get(brett)?.tafel ?? null,
    /** For tests only. */
    leere() {
        abspiele.clear();
        kacheln.clear();
    },
};
/**
 * „Weiter“ in a played lesson: the next sentence of the section, else the next step with its
 * tile. `nochmal`: the step has no section, the model explains it; `modell`: the model's next dot
 * of such a step; `ende`: no step left.
 */
async function abspielWeiter(brett, api) {
    const a = abspiele.get(brett);
    const ab = abschnittVon(a);
    if (ab && a.zeile + 1 < ab.drehbuch.length) {
        a.zeile++;
        spiele(a);
        return "gespielt";
    }
    // A step without a section goes dot by dot with the model: `abschnitt` would skip its open parts.
    if (a.punkt !== null && !ab) {
        const st = await lektionApi.stand(brett);
        if (st?.schritte[a.punkt]?.teile.some((t) => t.stand === "kommend"))
            return "modell";
    }
    const s = await lektionApi.abschnitt(brett);
    // Hans leaves the tile: the whiteboard has one mouse (Für H5, item 1).
    sende(a.tafel, [{ maus: false }]);
    if (s === null) {
        abspiele.delete(brett);
        return "ende";
    }
    Object.assign(a, { punkt: s, zeile: 0, tafel: null });
    const neu = abschnittVon(a);
    await plan.lies(brett);
    if (!neu)
        return "nochmal";
    a.tafel = neu.tafel;
    await lege(brett, neu.tafel, api);
    spiele(a);
    return "gespielt";
}
/**
 * "Weiter" of a plan: the next dot, as a round of the free tutor, so the tutor window shows it.
 * Never while a round runs (K4: it would cut that one off and swap the order). A round that failed
 * makes the next "Weiter" ask for the same dot. A proposal the core refuses rejects with its message.
 */
let zieht = false;
export async function planWeiter(brett, api = tauriBrettApi) {
    // `laeuft()` is still false while the proposal becomes the plan (two awaits before `frage`), so a
    // second Enter in that gap would write a second plan and skip step one.
    if (zieht || freiSteuerung.laeuft())
        return;
    zieht = true;
    try {
        if (planDran(brett) === "vorschlag") {
            await lektionApi.planFrei(brett, letzteAntwort());
            await plan.lies(brett);
        }
        let gerufen = false;
        let nochmal = wieder.has(brett);
        if (abspiele.has(brett) && !nochmal) {
            const r = await abspielWeiter(brett, api);
            if (r === "gespielt")
                return;
            nochmal = r === "nochmal";
        }
        const ok = await freiSteuerung.frage(LEKTION_WEITER, kontext(brett), (_f, k, stueck) => {
            gerufen = true;
            return lektionApi.weiter(brett, nochmal, k, stueck);
        });
        if (ok)
            wieder.delete(brett);
        else if (gerufen)
            wieder.add(brett);
        await plan.lies(brett);
    }
    finally {
        zieht = false;
    }
}

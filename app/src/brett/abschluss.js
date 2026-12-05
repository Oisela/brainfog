import { invoke } from "@tauri-apps/api/core";
import { EINHEIT } from "./geometrie";
import { versetzt } from "./stand";
let jetzt = null;
let zuletzt = 0;
const lauscher = new Set();
/** Whether the map is shown is kept here, not in the log; what "Aufräumen" moved is in the log (K5b). */
export const mindmap = {
    zustand: () => jetzt,
    abonniere(l) {
        lauscher.add(l);
        return () => void lauscher.delete(l);
    },
    setze(neu) {
        jetzt = neu;
        for (const l of lauscher)
            l();
    },
};
/**
 * Tidies `brett` up in the core and shows its map; what he had opened stays open.
 * `nurWennAn`: a refresh, which only computes the map (writing on every new state would loop), and
 * an answer arriving after the map was switched off or left is dropped.
 */
export async function raeumeAuf(brett, nurWennAn = false) {
    const nr = ++zuletzt;
    const karte = await invoke(nurWennAn ? "brett_mindmap" : "brett_aufraeumen", { brett });
    // An older answer arriving after a newer one would show the map of an older state.
    if (nr !== zuletzt || (nurWennAn && jetzt?.brett !== brett))
        return;
    mindmap.setze({ brett, karte, auf: jetzt?.brett === brett ? jetzt.auf : [] });
}
/** Moves the board back to before the last tidying up (K5b) and ends the map, also when the core refuses. */
export function alteAnordnung(brett) {
    mindmap.setze(null);
    return invoke("brett_alte_anordnung", { brett });
}
/** The branches folded right now: they hold a discarded tile he has not opened. */
export const zugeklappt = (karte, auf) => karte.aeste.filter((a) => a.ids.some((id) => karte.eingeklappt.includes(id) && !auf.includes(id)));
/** A box of the map (board units) in world pixels. */
export const inPixeln = ([x, y, b, h]) => ({ x: x * EINHEIT, y: y * EINHEIT, b: b * EINHEIT, h: h * EINHEIT });
/** The middle and every branch, also the folded ones no tile shows: what the view has to hold. */
export const kistenDerKarte = (karte) => [["mitte", inPixeln(karte.kiste)], ...karte.aeste.map((a, i) => [`ast-${i}`, inPixeln(a.kiste)])];
/** The board as the map shows it: every branch moved, scribble and folded branches not drawn. `stand` stays as it is. */
export function aufgeraeumt(stand, karte, auf) {
    const weg = new Set([...karte.ausgeblendet, ...zugeklappt(karte, auf).flatMap((a) => a.ids)]);
    const schub = new Map(karte.aeste.flatMap((a) => a.ids.map((id) => [id, a.verschiebung])));
    return {
        ...stand,
        elemente: stand.elemente.filter((e) => !weg.has(e.id)).map((e) => (schub.has(e.id) ? versetzt(e, ...schub.get(e.id)) : e)),
    };
}
/**
 * The sheet a clean solution is saved next to, as the fixed ID of its file: the source of the block
 * that showed tile `kachel` last, else the PDF beside the board (`pdf`); `null` when neither is known.
 */
export function blattVon(verlauf, kachel, pdf) {
    const block = verlauf.filter((e) => e.art === "wb_block" && e.kacheln.includes(kachel)).at(-1);
    return block?.quelle?.datei ?? pdf ?? null;
}
/**
 * The clean solution of a board: only at the close (`wb_plan_ende`, `wb_abschluss`, or a
 * `zusammenfassen` block), never on ordinary calculations during a lesson or exercise (0.7, Z3-A).
 * After `wb_plan_ende`, only a calculation laid afterwards counts as the clean solution.
 */
export function letzteRechnung(stand, verlauf = []) {
    // Ignore closings from an earlier plan once a newer plan started on the same board.
    let ab = 0;
    for (let i = verlauf.length - 1; i >= 0; i--) {
        if (verlauf[i].art === "wb_plan") {
            ab = i + 1;
            break;
        }
    }
    const teil = ab > 0 ? verlauf.slice(ab) : verlauf;
    let endeIdx = -1;
    for (let i = teil.length - 1; i >= 0; i--) {
        if (teil[i].art === "wb_plan_ende") {
            endeIdx = i;
            break;
        }
    }
    const amSchluss = endeIdx >= 0 ||
        teil.some((e) => e.art === "wb_abschluss" || (e.art === "wb_block" && e.erklaerart === "zusammenfassen"));
    if (!amSchluss)
        return null;
    const zusammenfassung = new Set(teil
        .filter((e) => e.art === "wb_block" && e.erklaerart === "zusammenfassen")
        .flatMap((e) => e.kacheln));
    if (endeIdx >= 0) {
        const danach = new Set(teil
            .slice(endeIdx + 1)
            .filter((e) => e.art === "wb_block" && e.erklaerart !== "zusammenfassen")
            .flatMap((e) => e.kacheln));
        return [...stand.elemente].reverse().find((e) => e.art === "rechnung" && danach.has(e.id) && !zusammenfassung.has(e.id))?.id ?? null;
    }
    return [...stand.elemente].reverse().find((e) => e.art === "rechnung" && !zusammenfassung.has(e.id))?.id ?? null;
}
const loesungen = new Map();
const horcher = new Set();
/** Which tile of each board is the clean solution, told by the layer above the tiles that has the stand. */
export const schoeneLoesung = {
    zustand: (brett) => loesungen.get(brett) ?? null,
    abonniere(l) {
        horcher.add(l);
        return () => void horcher.delete(l);
    },
    setze(brett, kachel) {
        if (loesungen.get(brett) === kachel)
            return;
        loesungen.set(brett, kachel);
        for (const l of horcher)
            l();
    },
};
/**
 * Saves the clean solution next to its sheet, as Markdown or as PDF (K5c); returns where. The core
 * takes the sheet of an exercise on the board, else `blatt` (K5f).
 */
export const loesungSpeichern = (brett, kachel, blatt, pdf = false) => invoke(pdf ? "loesung_pdf_speichern" : "loesung_speichern", { brett, kachel, blatt });
/** After these the tutor went on or the board was opened anew: the closing is no longer what stands. */
const DANACH = new Set(["wb_block", "wb_frage", "wb_geoeffnet"]);
/** The `wb_abschluss` that closes the board's log so far; computed, never stored. */
export function letzterAbschluss(verlauf) {
    for (let i = verlauf.length - 1; i >= 0; i--) {
        if (verlauf[i].art === "wb_abschluss")
            return verlauf[i];
        if (DANACH.has(verlauf[i].art))
            return null;
    }
    return null;
}
/** A proposal can only belong to the latest plan on the board. */
export function latestProposal(history) {
    const newestFirst = [...history].reverse();
    const start = newestFirst.findIndex((event) => event.art === "wb_plan");
    const plan = newestFirst[start]?.plan;
    if (typeof plan !== "string")
        return null;
    const timeline = newestFirst.slice(0, start);
    const end = timeline.findIndex((event) => event.art === "wb_plan_ende" && event.plan === plan);
    if (end < 0)
        return null;
    const closing = timeline.slice(0, end);
    const proposal = closing.find((event) => event.art === "wb_abschluss_vorschlag" && event.plan === plan);
    if (!proposal)
        return null;
    return {
        plan,
        revision: JSON.stringify(proposal),
        decided: closing.some((event) => event.art === "wb_abschluss_entschieden" && event.plan === plan),
    };
}
export const readClosingProposal = (board) => invoke("abschluss_vorschlag", { brett: board });
export const confirmClosing = (board, plan, decision) => invoke("abschluss_entscheiden", { brett: board, plan, entscheidung: decision });
/** Titles of the five parts of a summary (`bretter/arten.rs`, `zusammenfassen`), as in the design (`lehren/`, Zusammenfassen). */
export const ZUSAMMENFASSUNG = {
    weg: "Der Weg heute",
    formeln: "Formeln zum Mitnehmen",
    erkenntnisse: "Erkenntnisse",
    falsch: "Das lief falsch",
    gedankenbild: "Gedankenbild, das geholfen hat",
};
/** The way of a summary written `A → B → C` as its stations; one with ✗ in front is the dead end. `null`: fewer than two, no line. */
export function wegStationen(text) {
    const roh = [];
    let start = 0;
    let mathe = false;
    for (let i = 0; i < text.length; i++) {
        if (text[i] === "$" && text[i - 1] !== "\\") {
            mathe = !mathe;
            if (text[i + 1] === "$")
                i++;
        }
        else if (text[i] === "→" && !mathe) {
            roh.push(text.slice(start, i));
            start = i + 1;
        }
    }
    roh.push(text.slice(start));
    const teile = roh.map((t) => t.trim());
    if (teile.length < 2 || teile.some((t) => !t))
        return null;
    return teile.map((t) => (t.startsWith("✗") ? { text: t.slice(1).trim(), sackgasse: true } : { text: t, sackgasse: false }));
}

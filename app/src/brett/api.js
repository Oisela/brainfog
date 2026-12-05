import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useState } from "react";
/** The shell's event with the new state of the watched board, see `brett::EREIGNIS` in the shell. */
export const BRETT_EREIGNIS = "brett";
/** The shell's event when the whiteboard's `wb_…` events may have grown, see `brett::VERLAUF_EREIGNIS` in the shell. */
export const VERLAUF_EREIGNIS = "wb";
export const tauriBrettApi = {
    liste: () => invoke("bretter_liste"),
    lesen: (id) => invoke("brett_lesen", { id }),
    anlegen: (titel) => invoke("brett_anlegen", { titel }),
    anhaengen: (id, ereignis) => invoke("brett_anhaengen", { id, ereignis }),
    wache: (id) => invoke("brett_wache", { id }),
    bei: (bei) => listen(BRETT_EREIGNIS, (e) => bei(e.payload)),
    verlauf: (id) => invoke("wb_verlauf", { id }),
    beiVerlauf: (bei) => listen(VERLAUF_EREIGNIS, () => bei()),
};
/**
 * Writes what happened at a whiteboard (0.6): one `wb_…` event as in docs/format/whiteboard.md,
 * with `brett`, `cortex` and `datei` where it has them. A refused event rejects with the core's message.
 */
export const protokolliere = (ereignis) => invoke("wb_protokoll", { ereignis });
/**
 * The feedback button (0.7, I1): at a tile with `kachel`, in the tutor window without; a `text` of
 * only spaces means no sentence. The core logs
 * the judgement and keeps the rule for the kind of the block (`null` after „gut“ without a
 * sentence: no rule, only the history); it rejects with its reason.
 */
export const feedbackKnopf = (brett, kachel, gut, betrifft, text) => invoke("wb_feedback_knopf", { brett, kachel, gut, betrifft, text });
export const whiteboardsListe = () => invoke("whiteboards_liste");
/** `cortex` empty: a whiteboard without a Cortex (0.8.11, B5). */
export const whiteboardAnlegen = (cortex) => invoke("whiteboard_anlegen", { cortex });
export const whiteboardOeffnen = (id) => invoke("whiteboard_oeffnen", { id });
/** Moves the whiteboard to the bin, see `whiteboards::loeschen` in the core. */
export const whiteboardLoeschen = (id) => invoke("whiteboard_loeschen", { id });
export const whiteboardUmbenennen = (id, titel) => invoke("whiteboard_umbenennen", { id, titel });
export const whiteboardEinsortieren = (id, cortex) => invoke("whiteboard_einsortieren", { id, cortex });
/** Title and Markdown text of a `lektion` tile (0.6, I3); rejects when missing or kept back. */
export const brettLektion = (id) => invoke("brett_lektion", { id });
/** The solution sheet of a tile `loesungsblatt` as it stands (0.8.21, A1). */
export const loesungsblattLesen = (id) => invoke("loesungsblatt_lesen", { id });
/** His note with LaTeX at line `zeile` of the sheet (0.8.21, A2b); gives the sheet as written. */
export const loesungsblattNotiz = (id, zeile, text) => invoke("loesungsblatt_notiz", { id, zeile, text });
/** Changes his own note, `null` takes it away (0.8.21, A2b). */
export const loesungsblattNotizAendern = (id, notiz, text) => invoke("loesungsblatt_notiz_aendern", { id, notiz, text });
/** A pasted picture as base64 (0.7, I4): the core stores it under `anhang/wb/` and gives its path. */
export const brettBildAblegen = (bild) => invoke("brett_bild_ablegen", { bild });
export const brettKarteAnlegen = (id, x, y, von) => invoke("brett_karte_anlegen", { id, x, y, von });
const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/** A new ULID for an element or a connection: 48 bits of milliseconds, 80 random bits. */
export function neueId(jetzt = Date.now()) {
    let zeit = "";
    for (let i = 0, t = jetzt; i < 10; i++, t = Math.floor(t / 32))
        zeit = CROCKFORD[t % 32] + zeit;
    const zufall = crypto.getRandomValues(new Uint8Array(16));
    return zeit + Array.from(zufall, (b) => CROCKFORD[b % 32]).join("");
}
/**
 * The state of board `id`, kept up to date while it is shown: a line appended by the tutor, a sync
 * or the app itself comes in through the shell's watch. The watch ends when `id` changes or the
 * component goes away.
 */
export function useBrett(api, id) {
    const [stand, setStand] = useState(null);
    const [fehler, setFehler] = useState(null);
    useEffect(() => {
        let aus = false;
        let hoeren;
        setStand(null);
        setFehler(null);
        (async () => {
            const weg = await api.bei((s) => s.id === id && !aus && setStand(s));
            if (aus)
                return weg();
            hoeren = weg;
            // Watch first, then read: a line appended in between is in the read or comes as an event.
            await api.wache(id);
            const s = await api.lesen(id);
            if (!aus)
                setStand(s);
        })().catch((e) => !aus && setFehler(String(e)));
        return () => {
            aus = true;
            hoeren?.();
            void api.wache(null).catch(() => { });
        };
    }, [api, id]);
    return { stand, fehler };
}
/**
 * The `wb_…` events of whiteboard `id`, read again whenever the shell says they may have grown;
 * `[]` without a board or when they cannot be read (outside the app), so what shows them stays away.
 */
export function useVerlauf(id, api = tauriBrettApi) {
    const [takt, setTakt] = useState(0);
    const [verlauf, setVerlauf] = useState(null);
    useEffect(() => {
        let aus = false;
        let weg;
        api.beiVerlauf(() => setTakt((t) => t + 1)).then((w) => (aus ? w() : (weg = w)), () => { });
        return () => {
            aus = true;
            weg?.();
        };
    }, [api]);
    useEffect(() => {
        if (!id)
            return;
        let aus = false;
        api.verlauf(id).then((v) => aus || setVerlauf({ id, v }), () => aus || setVerlauf({ id, v: [] }));
        return () => {
            aus = true;
        };
    }, [api, id, takt]);
    return id && verlauf?.id === id ? verlauf.v : KEIN;
}
const KEIN = [];

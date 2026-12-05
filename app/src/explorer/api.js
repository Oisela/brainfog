import { Channel, invoke } from "@tauri-apps/api/core";
import { hoereBildAbwurf, koepfe } from "../api";
import { whiteboardsListe } from "../brett/api";
import { oeffneBrett } from "../tutor/Hineinspringen";
/** Sent on `window` when files were read in (first start, later the sync): the tree loads again. */
export const DATEIEN_GEAENDERT = "lern:dateien-geaendert";
/** Commands of `app/src-tauri/src/dateien.rs`; rules live in `lern_core::dateien`. */
export const explorerApi = {
    vaults: () => invoke("dateien_vaults"),
    baum: (vault) => invoke("dateien_baum", { vault }),
    lesen: (vault, datei) => invoke("dateien_lesen", { vault, datei }),
    /** `stand` as in `pdfSchreiben` of ../api. */
    pdfSchreiben: (vault, datei, daten, stand) => invoke("dateien_pdf_schreiben", daten, { headers: koepfe({ vault, datei, stand }) }),
    pdfNotizen: (vault, datei) => invoke("dateien_pdf_notizen", { vault, datei }),
    pdfNotizSetzen: (vault, datei, seite, x, y, text) => invoke("dateien_pdf_notiz_setzen", { vault, datei, seite, x, y, text }),
    textLesen: (vault, datei) => invoke("dateien_text_lesen", { vault, datei }),
    /** The whiteboards the file of a `.whiteboard` points at (EX2): title and Cortex for the preview. */
    whiteboards: () => whiteboardsListe(),
    /** Opens the whiteboard on the page Tutor as it was left (EX2). */
    brettOeffnen: (id) => oeffneBrett(id),
    lektion: (vault, datei) => invoke("dateien_lektion", { vault, datei }),
    /** `vorher`: the text last read or written; the core refuses if the disk holds something else. */
    textSchreiben: (vault, datei, vorher, text) => invoke("dateien_text_schreiben", { vault, datei, vorher, text }),
    notizAnlegen: (vault, pfad) => invoke("dateien_notiz_anlegen", { vault, pfad }),
    ordnerAnlegen: (vault, pfad) => invoke("dateien_ordner_anlegen", { vault, pfad }),
    geoeffnet: (vault, datei) => invoke("dateien_geoeffnet", { vault, datei }),
    /** `beimStart`: nobody watches, the core checks `sync::auto_sperre` before the memory step. */
    abgleichen: (beimStart, stand = () => { }) => {
        const kanal = new Channel();
        kanal.onmessage = stand;
        return invoke("dateien_abgleichen", { beimStart, kanal });
    },
    vorschlaege: (vault) => invoke("dateien_vorschlaege", { vault }),
    uebernehmen: (vault, datei, art, cortex) => invoke("dateien_vorschlag_uebernehmen", { vault, datei, art, cortex }),
    einordnen: (vault, datei, art, cortex) => invoke("dateien_einordnen", { vault, datei, art, cortex }),
    /** `ordner`: only the files directly in it; `null`: the whole Datei-Vault. Gives how many were filed. */
    alleZustimmen: (vault, ordner) => invoke("dateien_alle_zustimmen", { vault, ordner }),
    verschieben: (vault, datei, nach) => invoke("dateien_verschieben", { vault, datei, nach }),
    /** Copies a file from outside (an absolute path) into `ordner`; gives its new ID. */
    hineinlegen: (vault, quelle, ordner) => invoke("dateien_hineinlegen", { vault, quelle, ordner }),
    /** Files dropped on the window from the system's file manager, with the point; returns the undo. */
    abwurf: (melde) => hoereBildAbwurf((a) => {
        if (a.art === "da")
            melde(a.pfade, a.x, a.y);
    }),
    /** Where `[[ziel]]` in file `von` leads (same name without `.md`, the same folder first); `null`: nowhere. */
    verweis: (vault, von, ziel) => invoke("dateien_verweis", { vault, von, ziel }),
    /** The Markdown files whose links lead to `datei`. */
    rueckverweise: (vault, datei) => invoke("dateien_rueckverweise", { vault, datei }),
};

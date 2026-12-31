import { Channel, invoke } from "@tauri-apps/api/core";
import { hoereBildAbwurf, koepfe, type PdfDateiMeta } from "../api";
import type { CortexAngaben } from "../../../typen/CortexAngaben";
import type { CortexAuffrischenErgebnis } from "../../../typen/CortexAuffrischenErgebnis";
import type { CortexDurchsicht } from "../../../typen/CortexDurchsicht";
import type { CortexLage } from "../../../typen/CortexLage";
import type { Datei } from "../../../typen/Datei";
import type { DateiVault } from "../../../typen/DateiVault";
import type { Abgleich } from "../../../typen/Abgleich";
import type { Notiz as PdfNotiz } from "../../../typen/PdfNotiz";
import type { QuellenRang } from "../../../typen/QuellenRang";
import type { Vorschlag } from "../../../typen/Vorschlag";
import { whiteboardsListe, type BrettLektion } from "../brett/api";
import { quellenRangSetzen } from "../cortex/befehle";
import { oeffneBrett } from "../tutor/Hineinspringen";
import type { Whiteboard } from "../../../typen/Whiteboard";

/** What the Explorer shows of one Datei-Vault (`Baum` in `app/src-tauri/src/dateien.rs`). */
export interface Baum {
  dateien: Datei[];
  /** Every folder on disk, also empty ones. */
  ordner: string[];
  /** Top-level folders that are a Cortex. */
  cortex: string[];
  /** Folders (`""` the root) whose files may be moved. */
  verschieben: string[];
  /** PDF source rank per active Cortex that matches a single subject (`lern_core::quellenrang`). */
  quellen_rang?: Record<string, QuellenRang>;
}

/** Where a running sync is (`Abgleichstand` in `app/src-tauri/src/dateien.rs`). */
export interface AbgleichSchritt {
  schritt: string;
  /** Files read and on disk while `schritt` is `einlesen`, else 0. */
  fertig: number;
  gesamt: number;
}

/** Sent on `window` when files were read in (first start, later the sync): the tree loads again. */
export const DATEIEN_GEAENDERT = "lern:dateien-geaendert";

/** Commands of `app/src-tauri/src/dateien.rs`; rules live in `lern_core::dateien`. */
export const explorerApi = {
  vaults: () => invoke<DateiVault[]>("dateien_vaults"),
  cortexe: () => invoke<string[]>("dateien_cortexe"),
  baum: (vault: string) => invoke<Baum>("dateien_baum", { vault }),
  lesen: (vault: string, datei: string) => invoke<ArrayBuffer>("dateien_lesen", { vault, datei }),
  meta: (vault: string, datei: string) => invoke<PdfDateiMeta>("dateien_meta", { vault, datei }),
  /** `stand` as in `pdfSchreiben` of ../api. */
  pdfSchreiben: (vault: string, datei: string, daten: Uint8Array, stand: string) =>
    invoke<void>("dateien_pdf_schreiben", daten, { headers: koepfe({ vault, datei, stand }) }),
  pdfNotizen: (vault: string, datei: string) => invoke<PdfNotiz[]>("dateien_pdf_notizen", { vault, datei }),
  pdfNotizSetzen: (vault: string, datei: string, seite: number, x: number, y: number, text: string) =>
    invoke<[PdfNotiz, string | null]>("dateien_pdf_notiz_setzen", { vault, datei, seite, x, y, text }),
  pdfNotizBearbeiten: (vault: string, datei: string, notiz: string, text: string) =>
    invoke<[PdfNotiz, string | null]>("dateien_pdf_notiz_bearbeiten", { vault, datei, notiz, text }),
  pdfNotizLoeschen: (vault: string, datei: string, notiz: string) =>
    invoke<void>("dateien_pdf_notiz_loeschen", { vault, datei, notiz }),
  textLesen: (vault: string, datei: string) => invoke<string>("dateien_text_lesen", { vault, datei }),
  /** The whiteboards the file of a `.whiteboard` points at (EX2): title and Cortex for the preview. */
  whiteboards: (): Promise<Whiteboard[]> => whiteboardsListe(),
  /** Opens the whiteboard on the page Tutor as it was left (EX2). */
  brettOeffnen: (id: string): Promise<void> => oeffneBrett(id),
  lektion: (vault: string, datei: string) => invoke<BrettLektion>("dateien_lektion", { vault, datei }),
  /** `vorher`: the text last read or written; the core refuses if the disk holds something else. */
  textSchreiben: (vault: string, datei: string, vorher: string, text: string) =>
    invoke<void>("dateien_text_schreiben", { vault, datei, vorher, text }),
  notizAnlegen: (vault: string, pfad: string) => invoke<string>("dateien_notiz_anlegen", { vault, pfad }),
  ordnerAnlegen: (vault: string, pfad: string) => invoke<void>("dateien_ordner_anlegen", { vault, pfad }),
  geoeffnet: (vault: string, datei: string) => invoke<void>("dateien_geoeffnet", { vault, datei }),
  /** Opens a known local file inside the Datei-Vault in the OS default application (#2417). */
  externOeffnen: (vault: string, datei: string) => invoke<void>("dateien_extern_oeffnen", { vault, datei }),
  /** Reveals a known local file inside the Datei-Vault in the OS file manager (FB2549). */
  imOrdnerAnzeigen: (vault: string, datei: string) => invoke<void>("dateien_im_ordner_anzeigen", { vault, datei }),
  /** `beimStart`: nobody watches, the core checks `sync::auto_sperre` before the memory step. */
  abgleichen: (beimStart: boolean, stand: (s: AbgleichSchritt) => void = () => {}) => {
    const kanal = new Channel<AbgleichSchritt>();
    kanal.onmessage = stand;
    return invoke<Abgleich>("dateien_abgleichen", { beimStart, kanal });
  },
  vorschlaege: (vault: string) => invoke<Vorschlag[]>("dateien_vorschlaege", { vault }),
  uebernehmen: (vault: string, datei: string, art: string, cortex: string | null) =>
    invoke<void>("dateien_vorschlag_uebernehmen", { vault, datei, art, cortex }),
  einordnen: (vault: string, datei: string, art: string, cortex: string | null) =>
    invoke<void>("dateien_einordnen", { vault, datei, art, cortex }),
  /** `ordner`: only the files directly in it; `null`: the whole Datei-Vault. Gives how many were filed. */
  alleZustimmen: (vault: string, ordner: string | null) => invoke<number>("dateien_alle_zustimmen", { vault, ordner }),
  verschieben: (vault: string, datei: string, nach: string) => invoke<void>("dateien_verschieben", { vault, datei, nach }),
  /** Copies a file from outside (an absolute path) into `ordner`; gives its new ID. */
  hineinlegen: (vault: string, quelle: string, ordner: string) => invoke<string>("dateien_hineinlegen", { vault, quelle, ordner }),
  /** Downloads one pending ("kommt noch") file from Google Drive; Google Docs export as sibling `.pdf`. Returns the downloaded file's ID. */
  herunterladen: (vault: string, datei: string) => invoke<string>("dateien_herunterladen", { vault, datei }),
  /** Files dropped on the window from the system's file manager, with the point; returns the undo. */
  abwurf: (melde: (pfade: string[], x: number, y: number) => void) =>
    hoereBildAbwurf((a) => {
      if (a.art === "da") melde(a.pfade, a.x, a.y);
    }),
  /** Where `[[ziel]]` in file `von` leads (same name without `.md`, the same folder first); `null`: nowhere. */
  verweis: (vault: string, von: string, ziel: string) => invoke<string | null>("dateien_verweis", { vault, von, ziel }),
  /** The Markdown files whose links lead to `datei`. */
  rueckverweise: (vault: string, datei: string) => invoke<Datei[]>("dateien_rueckverweise", { vault, datei }),
  /** NO6: whether a folder is a Cortex, lies in one or can become one (the core decides). */
  cortexLage: (vault: string, ordner: string) => invoke<CortexLage>("cortex_lage", { vault, ordner }),
  /** NO6: the look-through by rules; the stored answers when it was set up before. */
  cortexDurchsehen: (vault: string, ordner: string) => invoke<CortexDurchsicht>("cortex_durchsehen", { vault, ordner }),
  /** NO6: stores the answers and makes the folder a Cortex. */
  cortexEinrichten: (vault: string, ordner: string, angaben: CortexAngaben) => invoke<unknown>("cortex_einrichten", { vault, ordner, angaben }),
  /** NO6: takes the Cortex away; files, its answers and the learning state stay. */
  cortexEntfernen: (vault: string, ordner: string) => invoke<void>("cortex_entfernen", { vault, ordner }),
  /** WF6: scans the Cortex folder on disk for new files and merges them without overwriting manual roles. */
  cortexAuffrischen: (vault: string, ordner: string) =>
    invoke<CortexAuffrischenErgebnis>("cortex_auffrischen", { vault, ordner }),
  /** Updates a subject's PDF source order and optional `hauptskriptum` (`lern_core::quellenrang`). */
  quellenRangSetzen: (fach: string, quellen: string[], hauptskriptum: string | null) =>
    quellenRangSetzen(fach, quellen, hauptskriptum),
  /** Sets or clears `hauptskriptum` directly on a Cortex that has no matching `Fach` (FB3468). */
  cortexHauptskriptumSetzen: (vault: string, ordner: string, datei: string | null) =>
    invoke<QuellenRang>("cortex_hauptskriptum_setzen", { vault, ordner, datei }),
};

export type ExplorerApi = typeof explorerApi;

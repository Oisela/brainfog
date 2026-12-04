// @vitest-environment happy-dom
import { EditorView } from "@codemirror/view";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BEISPIEL } from "../beispiel";
import "./Notiz";
import "../../notizen/SeitenEditor";
import { BrettAbspielen } from "../BrettAbspielen";
import { werkzeug } from "../werkzeug";
import type { BrettLiegend } from "../../../../typen/BrettLiegend";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke, isTauri: () => false }));
vi.mock("../../ansichten/PdfFenster", () => ({
  PdfFenster: ({ datei, lesen }: { datei: string; lesen: () => Promise<ArrayBuffer> }) => (
    <button onClick={() => void lesen()}>{datei}</button>
  ),
}));

const NOTIZ = { kennung: "01JF0000000000000000000001", pfad: "Optik/Notiz.md", da: true };
const PDF = { kennung: "01JF0000000000000000000002", pfad: "Optik/blatt3.pdf", da: true };
const KARTE: BrettLiegend = { art: "notiz", id: "Karte", ziel: NOTIZ.kennung, x: 2, y: 2, b: 26, h: 14, wer: "ich" };
const STAND = { ...BEISPIEL, elemente: [KARTE] };
const aendern = async () => STAND;
const TEXT = "# Optik\n\n- Ein Versuch\n\n$x^2$\n\n[[blatt3.pdf]]";

let ort: HTMLDivElement;
let root: Root;
let text: string;
const karte = () => ort.querySelector<HTMLElement>('[data-id="Karte"]')!;
const editor = () => EditorView.findFromDOM(karte().querySelector(".cm-editor") as HTMLElement)!;
const raum = () => ort.querySelector(".brett-raum")!;
const rad = (ziel: Element) => {
  const e = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 50 });
  ziel.dispatchEvent(e);
  return e.defaultPrevented;
};
const waehle = () => act(async () => {
  for (const type of ["pointerdown", "pointerup"]) {
    karte().dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1 }));
  }
});

beforeEach(async () => {
  text = TEXT;
  invoke.mockReset().mockImplementation(async (befehl, args) => {
    if (befehl === "brett_kachel_datei") return ["vault", NOTIZ];
    if (befehl === "dateien_baum") return { dateien: [NOTIZ, PDF] };
    if (befehl === "dateien_text_lesen") return text;
    if (befehl === "brett_notiz_schreiben") {
      expect(args.vorher).toBe(text);
      text = args.text;
    }
    if (befehl === "dateien_verweis") return PDF.kennung;
    return null;
  });
  werkzeug.leere();
  werkzeug.setze("schieben");
  ort = document.createElement("div");
  document.body.append(ort);
  root = createRoot(ort);
  await act(async () => root.render(<BrettAbspielen stand={STAND} aendern={aendern} />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  ort.remove();
});

it("setzt die Notiz, scrollt nach der Auswahl und speichert beim Verlassen des Editors", async () => {
  expect(ort.querySelector(".cm-h1")?.textContent).toBe("Optik");
  expect(karte().querySelector(".katex")).not.toBeNull();
  expect(karte().querySelector(".cm-listenpunkt")).not.toBeNull();
  expect(editor().state.readOnly).toBe(true);
  await act(async () => karte().querySelector(".cm-formel-bild")!.dispatchEvent(
    new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }),
  ));
  expect(karte().querySelector(".katex")).not.toBeNull();
  expect(karte().querySelector(".cm-quelle")).toBeNull();
  await act(async () => expect(rad(editor().contentDOM)).toBe(true));
  await waehle();
  await act(async () => expect(rad(editor().contentDOM)).toBe(false));

  await act(async () => ort.querySelector<HTMLButtonElement>('button[aria-label="Bearbeiten"]')!.click());
  expect(document.activeElement).toBe(editor().contentDOM);
  expect(editor().state.readOnly).toBe(false);
  await act(async () => editor().dispatch({ changes: { from: TEXT.length, insert: "\nEin neuer Satz." } }));
  await act(async () => raum().dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 2 })));
  expect(editor().state.readOnly).toBe(true);
  expect(invoke).toHaveBeenCalledWith("brett_notiz_schreiben", {
    brett: STAND.id, kachel: KARTE.id, vorher: TEXT, text: TEXT + "\nEin neuer Satz.",
  });

  await act(async () => karte().dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
  expect(editor().state.readOnly).toBe(false);
  await act(async () => {
    const view = editor();
    const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    // CodeMirror can consume Escape to clear a selection or close its completion menu.
    view.contentDOM.addEventListener("keydown", (e) => e.preventDefault(), { once: true });
    view.contentDOM.dispatchEvent(esc);
  });
  expect(editor().state.readOnly).toBe(true);
  expect(karte().querySelector(".cm-quelle")).toBeNull();
});

it("öffnet ein verlinktes PDF mit der Datei-Kennung aus demselben Vault", async () => {
  expect(karte().querySelector(".cm-verweis")?.textContent).toBe("blatt3.pdf");
  await act(async () => (karte().querySelector(".cm-verweis") as HTMLElement).click());
  const pdf = [...document.querySelectorAll("button")].find((el) => el.textContent === PDF.pfad)!;
  await act(async () => pdf.click());
  expect(invoke).toHaveBeenCalledWith("dateien_verweis", { vault: "vault", von: NOTIZ.kennung, ziel: "blatt3.pdf" });
  expect(invoke).toHaveBeenCalledWith("dateien_lesen", { vault: "vault", datei: PDF.kennung });
});

// @vitest-environment happy-dom
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it, vi } from "vitest";
import { liveOptionen, liveVorschau } from "./live-vorschau";
import { matheSyntax } from "./mathe";
const ID = "01JF0000000000000000000000";
describe("live preview in a real editor view", () => {
    let view = null;
    afterEach(() => {
        view?.destroy();
        view = null;
    });
    function ansicht(doc, onLink = vi.fn()) {
        view = new EditorView({
            parent: document.body,
            state: EditorState.create({
                doc,
                extensions: [markdown({ base: markdownLanguage, extensions: matheSyntax }), liveOptionen.of({ titelVon: () => undefined, onLink }), liveVorschau()],
            }),
        });
        return view;
    }
    it("puts the cursor into the source when a formula is clicked", () => {
        const v = ansicht("Erste Zeile\nEs gilt $E = mc^2$ immer.");
        const bild = v.dom.querySelector(".cm-formel-bild");
        expect(bild.querySelector(".katex")).not.toBeNull();
        bild.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
        expect(v.state.selection.main.head).toBe("Erste Zeile\nEs gilt $".length);
        expect(v.dom.querySelector(".cm-formel-bild")).toBeNull();
    });
    it("puts the cursor on the first line of a clicked block", () => {
        const v = ansicht("Davor\n\n$$\n  a = b\n$$");
        v.dom.querySelector(".cm-formel-block").dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
        expect(v.state.selection.main.head).toBe("Davor\n\n$$\n  ".length);
    });
    it("follows a clicked link without moving the cursor", () => {
        const onLink = vi.fn();
        const v = ansicht(`Erste\nSiehe [[${ID}-bloch|Bloch]].`, onLink);
        const link = v.dom.querySelector(".cm-verweis");
        expect(link.textContent).toBe("Bloch");
        link.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
        link.click();
        expect(onLink).toHaveBeenCalledWith(ID);
        expect(v.state.selection.main.head).toBe(0);
    });
});

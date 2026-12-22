// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import {
  findeKuerzelKonflikte,
  istTextEingabeAktiv,
  normalisiereKuerzel,
  passtKuerzel,
  type KuerzelEintrag,
} from "./kuerzelSchutz";

afterEach(() => {
  document.body.innerHTML = "";
});

function keyEvent(
  key: string,
  mods: Partial<KeyboardEventInit> = {},
): KeyboardEvent {
  return new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    composed: true,
    ...mods,
  });
}

describe("istTextEingabeAktiv", () => {
  it("recognizes text-like input types and ignores non-text controls", () => {
    for (const type of ["", "text", "search", "email", "password", "number", "url", "tel", "range"]) {
      const input = document.createElement("input");
      if (type) input.type = type;
      document.body.appendChild(input);
      expect(istTextEingabeAktiv(input), `input[type=${type || "default"}]`).toBe(true);
    }

    for (const type of ["button", "checkbox", "radio", "submit", "reset", "hidden", "file", "image"]) {
      const input = document.createElement("input");
      input.type = type;
      document.body.appendChild(input);
      expect(istTextEingabeAktiv(input), `input[type=${type}]`).toBe(false);
    }
  });

  it("recognizes textarea and select", () => {
    const textarea = document.createElement("textarea");
    const select = document.createElement("select");
    document.body.append(textarea, select);

    expect(istTextEingabeAktiv(textarea)).toBe(true);
    expect(istTextEingabeAktiv(select)).toBe(true);
  });

  it("recognizes contentEditable values and ancestor inheritance, respecting contenteditable=false", () => {
    for (const wert of ["true", "", "plaintext-only"]) {
      const host = document.createElement("div");
      host.setAttribute("contenteditable", wert);
      const child = document.createElement("span");
      const text = document.createTextNode("Hallo");
      child.appendChild(text);
      host.appendChild(child);
      document.body.appendChild(host);

      expect(istTextEingabeAktiv(host), `contenteditable="${wert}"`).toBe(true);
      expect(istTextEingabeAktiv(child), `child of contenteditable="${wert}"`).toBe(true);
      expect(istTextEingabeAktiv(text), `text node in contenteditable="${wert}"`).toBe(true);
    }

    const host = document.createElement("div");
    host.setAttribute("contenteditable", "true");
    const gesperrt = document.createElement("span");
    gesperrt.setAttribute("contenteditable", "false");
    const kindInGesperrt = document.createElement("b");
    gesperrt.appendChild(kindInGesperrt);
    host.appendChild(gesperrt);
    document.body.appendChild(host);

    expect(istTextEingabeAktiv(gesperrt)).toBe(false);
    expect(istTextEingabeAktiv(kindInGesperrt)).toBe(false);
  });

  it("recognizes ARIA text roles on the element and its descendants", () => {
    for (const role of ["textbox", "combobox", "searchbox"]) {
      const box = document.createElement("div");
      box.setAttribute("role", role);
      const inner = document.createElement("span");
      box.appendChild(inner);
      document.body.appendChild(box);

      expect(istTextEingabeAktiv(box), `role=${role}`).toBe(true);
      expect(istTextEingabeAktiv(inner), `child of role=${role}`).toBe(true);
    }

    const roleBtn = document.createElement("div");
    roleBtn.setAttribute("role", "button");
    document.body.appendChild(roleBtn);
    expect(istTextEingabeAktiv(roleBtn)).toBe(false);
  });

  it("recognizes CodeMirror editors (.cm-editor and .cm-content)", () => {
    const editor = document.createElement("div");
    editor.className = "cm-editor";
    const content = document.createElement("div");
    content.className = "cm-content";
    const line = document.createElement("div");
    line.className = "cm-line";
    content.appendChild(line);
    editor.appendChild(content);
    document.body.appendChild(editor);

    expect(istTextEingabeAktiv(editor)).toBe(true);
    expect(istTextEingabeAktiv(content)).toBe(true);
    expect(istTextEingabeAktiv(line)).toBe(true);

    const standalone = document.createElement("div");
    standalone.className = "cm-content";
    document.body.appendChild(standalone);
    expect(istTextEingabeAktiv(standalone)).toBe(true);
  });

  it("recognizes inputs inside Shadow DOM via KeyboardEvent composedPath and shadowRoot.activeElement", () => {
    const host = document.createElement("div");
    const shadow = host.attachShadow({ mode: "open" });
    const innerInput = document.createElement("input");
    shadow.appendChild(innerInput);
    document.body.appendChild(host);

    // Event crossing shadow boundary: target is retargeted to host, composedPath exposes innerInput.
    let erkanntImWindow: boolean | null = null;
    const lauscher = (e: KeyboardEvent) => {
      erkanntImWindow = istTextEingabeAktiv(e);
    };
    window.addEventListener("keydown", lauscher);
    innerInput.dispatchEvent(keyEvent("h"));
    window.removeEventListener("keydown", lauscher);
    expect(erkanntImWindow).toBe(true);

    // Focusing inside shadow DOM exposes activeElement on shadowRoot.
    innerInput.focus();
    expect(istTextEingabeAktiv(host)).toBe(true);

    // Non-input inside shadow DOM stays false.
    const hostBtn = document.createElement("div");
    const shadowBtn = hostBtn.attachShadow({ mode: "open" });
    const innerBtn = document.createElement("button");
    shadowBtn.appendChild(innerBtn);
    document.body.appendChild(hostBtn);

    let btnErkannt: boolean | null = null;
    const btnLauscher = (e: KeyboardEvent) => {
      btnErkannt = istTextEingabeAktiv(e);
    };
    window.addEventListener("keydown", btnLauscher);
    innerBtn.dispatchEvent(keyEvent("h"));
    window.removeEventListener("keydown", btnLauscher);
    expect(btnErkannt).toBe(false);
    innerBtn.focus();
    expect(istTextEingabeAktiv(hostBtn)).toBe(false);
  });

  it("returns false for buttons, divs, body, null, and events on non-inputs", () => {
    const button = document.createElement("button");
    const div = document.createElement("div");
    document.body.append(button, div);

    expect(istTextEingabeAktiv(button)).toBe(false);
    expect(istTextEingabeAktiv(div)).toBe(false);
    expect(istTextEingabeAktiv(document.body)).toBe(false);
    expect(istTextEingabeAktiv(null)).toBe(false);
    expect(istTextEingabeAktiv(undefined)).toBe(false);

    let ergebnis: boolean | null = null;
    const lauscher = (e: KeyboardEvent) => {
      ergebnis = istTextEingabeAktiv(e);
    };
    button.addEventListener("keydown", lauscher);
    button.dispatchEvent(keyEvent("Enter"));
    expect(ergebnis).toBe(false);
  });

  it("handles DOM elements with a native target property (<a>, <form>) inside and outside text inputs", () => {
    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    const linkInEditable = document.createElement("a");
    linkInEditable.href = "#";
    editable.appendChild(linkInEditable);

    const cm = document.createElement("div");
    cm.className = "cm-editor";
    const linkInCm = document.createElement("a");
    linkInCm.href = "#";
    const formInCm = document.createElement("form");
    cm.append(linkInCm, formInCm);

    const linkAussen = document.createElement("a");
    linkAussen.href = "#";
    const formAussen = document.createElement("form");
    document.body.append(editable, cm, linkAussen, formAussen);

    expect(istTextEingabeAktiv(linkInEditable)).toBe(true);
    expect(istTextEingabeAktiv(linkInCm)).toBe(true);
    expect(istTextEingabeAktiv(formInCm)).toBe(true);
    expect(istTextEingabeAktiv(linkAussen)).toBe(false);
    expect(istTextEingabeAktiv(formAussen)).toBe(false);
  });
});

describe("normalisiereKuerzel", () => {
  it("normalizes key casing, Space/Escape aliases, and canonical modifier order", () => {
    expect(normalisiereKuerzel({ taste: "F", shift: true, ctrl: true })).toBe("ctrl+shift+f");
    expect(normalisiereKuerzel({ taste: "f", ctrl: true, shift: true })).toBe("ctrl+shift+f");
    expect(normalisiereKuerzel({ taste: "k", alt: true, meta: true, ctrl: true, shift: true })).toBe(
      "ctrl+meta+alt+shift+k",
    );
    expect(normalisiereKuerzel({ taste: " " })).toBe("space");
    expect(normalisiereKuerzel({ taste: "Space" })).toBe("space");
    expect(normalisiereKuerzel({ taste: "Spacebar", alt: true })).toBe("alt+space");
    expect(normalisiereKuerzel({ taste: "Esc" })).toBe("escape");
    expect(normalisiereKuerzel({ taste: "Escape" })).toBe("escape");
    expect(normalisiereKuerzel({ taste: "ArrowUp", alt: true })).toBe("alt+arrowup");
  });
});

describe("passtKuerzel", () => {
  it("matches exact modifier combinations and normalized keys", () => {
    const eintrag: KuerzelEintrag = {
      id: "fokus",
      kontext: "global",
      taste: "F",
      ctrl: true,
      shift: true,
      beschreibung: "Fokus-Modus umschalten",
    };

    expect(passtKuerzel(keyEvent("f", { ctrlKey: true, shiftKey: true }), eintrag)).toBe(true);
    expect(passtKuerzel(keyEvent("F", { ctrlKey: true, shiftKey: true }), eintrag)).toBe(true);
    expect(passtKuerzel(keyEvent("f", { ctrlKey: true }), eintrag)).toBe(false);
    expect(passtKuerzel(keyEvent("f", { ctrlKey: true, shiftKey: true, altKey: true }), eintrag)).toBe(false);
    expect(passtKuerzel(keyEvent("f", { metaKey: true, shiftKey: true }), eintrag)).toBe(false);
  });

  it("matches Space key regardless of ' ' or 'Space' representation", () => {
    const weiter = { taste: "Space" };
    expect(passtKuerzel(keyEvent(" "), weiter)).toBe(true);
    expect(passtKuerzel(keyEvent("Space"), { taste: " " })).toBe(true);
  });

  it("blocks shortcuts inside active inputs unless erlaubtInEingabe is true", () => {
    const input = document.createElement("input");
    document.body.appendChild(input);

    const gesperrt: KuerzelEintrag = {
      id: "hinweis",
      kontext: "lektion",
      taste: "h",
      beschreibung: "Hinweis anzeigen",
    };
    const erlaubt: KuerzelEintrag = {
      id: "tutor",
      kontext: "global",
      taste: "t",
      alt: true,
      erlaubtInEingabe: true,
      beschreibung: "Tutor-Leiste umschalten",
    };

    let trefferGesperrt: boolean | null = null;
    let trefferErlaubt: boolean | null = null;
    input.addEventListener("keydown", (e) => {
      if (e.key === "h") trefferGesperrt = passtKuerzel(e, gesperrt);
      if (e.key === "t") trefferErlaubt = passtKuerzel(e, erlaubt);
    });

    input.dispatchEvent(keyEvent("h"));
    input.dispatchEvent(keyEvent("t", { altKey: true }));

    expect(trefferGesperrt).toBe(false);
    expect(trefferErlaubt).toBe(true);
  });

  it("ignores IME composition events and empty shortcut definitions", () => {
    expect(passtKuerzel({ key: "k", ctrlKey: false, metaKey: false, altKey: true, shiftKey: false, isComposing: true }, { taste: "k", alt: true })).toBe(false);
    expect(passtKuerzel(keyEvent(""), { taste: "" })).toBe(false);
  });
});

describe("findeKuerzelKonflikte", () => {
  it("reports duplicate shortcuts in the same context including normalized aliases", () => {
    const eintraege: KuerzelEintrag[] = [
      { id: "a", kontext: "lektion", taste: " ", beschreibung: "Weiter" },
      { id: "b", kontext: "lektion", taste: "Space", beschreibung: "Pause" },
      { id: "c", kontext: "global", taste: "K", alt: true, beschreibung: "Marke 1" },
      { id: "d", kontext: "global", taste: "k", alt: true, beschreibung: "Marke 2" },
    ];

    const konflikte = findeKuerzelKonflikte(eintraege);
    expect(konflikte).toHaveLength(2);
    expect(konflikte[0]).toMatchObject({
      kuerzel: "space",
      art: "gleicher-kontext",
      erster: eintraege[0],
      zweiter: eintraege[1],
    });
    expect(konflikte[1]).toMatchObject({
      kuerzel: "alt+k",
      art: "gleicher-kontext",
      erster: eintraege[2],
      zweiter: eintraege[3],
    });
  });

  it("allows the same shortcut in distinct non-global contexts", () => {
    const eintraege: KuerzelEintrag[] = [
      { id: "lektion-weiter", kontext: "lektion", taste: "Space", beschreibung: "Nächster Schritt" },
      { id: "wiederholen-aufdecken", kontext: "wiederholen", taste: " ", beschreibung: "Antwort aufdecken" },
      { id: "lektion-1", kontext: "lektion", taste: "1", beschreibung: "Option 1" },
      { id: "wiederholen-1", kontext: "wiederholen", taste: "1", beschreibung: "Note 1" },
    ];

    expect(findeKuerzelKonflikte(eintraege)).toEqual([]);
  });

  it("flags global vs. local collisions by default and allows disabling them", () => {
    const eintraege: KuerzelEintrag[] = [
      { id: "global-esc", kontext: "global", taste: "Escape", beschreibung: "Fokus-Modus beenden" },
      { id: "wiederholen-esc", kontext: "wiederholen", taste: "Esc", beschreibung: "Runde beenden" },
    ];

    const mitGlobal = findeKuerzelKonflikte(eintraege);
    expect(mitGlobal).toHaveLength(1);
    expect(mitGlobal[0]).toMatchObject({
      kuerzel: "escape",
      art: "global-kollision",
      erster: eintraege[0],
      zweiter: eintraege[1],
    });

    expect(findeKuerzelKonflikte(eintraege, { pruefeGlobalKollision: false })).toEqual([]);
  });

  it("returns no false positives for a conflict-free app registry", () => {
    const eintraege: KuerzelEintrag[] = [
      { id: "nav-home", kontext: "global", taste: "1", ctrl: true, beschreibung: "Home" },
      { id: "nav-tutor", kontext: "global", taste: "2", ctrl: true, beschreibung: "Tutor" },
      { id: "fokus", kontext: "global", taste: "f", ctrl: true, shift: true, beschreibung: "Fokus" },
      { id: "feedback", kontext: "global", taste: "m", ctrl: true, shift: true, beschreibung: "Feedback" },
      { id: "tutor-leiste", kontext: "global", taste: "t", alt: true, erlaubtInEingabe: true, beschreibung: "Tutor-Leiste" },
      { id: "lektion-hinweis", kontext: "lektion", taste: "h", beschreibung: "Hinweis" },
      { id: "lektion-hinweis-alt", kontext: "lektion", taste: "h", alt: true, erlaubtInEingabe: true, beschreibung: "Hinweis im Feld" },
      { id: "wiederholen-bearbeiten", kontext: "wiederholen", taste: "e", beschreibung: "Karte bearbeiten" },
    ];

    expect(findeKuerzelKonflikte(eintraege)).toEqual([]);
  });
});

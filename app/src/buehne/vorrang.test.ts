// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { istBeschaeftigt, liestNur, merkeTun, RUHE_MS, verliertText } from "./vorrang";

describe("buehne/vorrang", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    merkeTun(Number.NEGATIVE_INFINITY);
  });

  it("marks learner busy within RUHE_MS after merkeTun and idle once RUHE_MS passed", () => {
    expect(istBeschaeftigt(10_000)).toBe(false);
    merkeTun(10_000);
    expect(istBeschaeftigt(10_000 + RUHE_MS - 1)).toBe(true);
    expect(istBeschaeftigt(10_000 + RUHE_MS)).toBe(false);
  });

  it("liestNur detects elements inside [data-ruhig] and ignores non-elements", () => {
    document.body.innerHTML = `<div data-ruhig><span id="drin">PDF</span></div><button id="draussen">Ok</button>`;
    expect(liestNur(document.getElementById("drin"))).toBe(true);
    expect(liestNur(document.getElementById("draussen"))).toBe(false);
    expect(liestNur(null)).toBe(false);
    expect(liestNur(window)).toBe(false);
  });

  it("istBeschaeftigt counts only visible, active, unsent textareas and data-entwurf inputs", () => {
    document.body.innerHTML = `
      <textarea id="leer">   </textarea>
      <textarea id="gesendet" data-gesendet>Schon weg</textarea>
      <textarea id="deaktiviert" disabled>Gesperrt</textarea>
      <textarea id="nurlesen" readonly>Fest</textarea>
      <div hidden><textarea id="versteckt">Geheim</textarea></div>
      <input id="normal" value="Kein Entwurf" />
    `;
    expect(istBeschaeftigt(0)).toBe(false);

    const entwurf = document.createElement("input");
    entwurf.setAttribute("data-entwurf", "");
    entwurf.value = "Frage an Tutor";
    document.body.append(entwurf);
    expect(istBeschaeftigt(0)).toBe(true);

    entwurf.remove();
    expect(istBeschaeftigt(0)).toBe(false);
  });

  it("verliertText flags unsent fields in matching containers unless marked data-bewahrt", () => {
    document.body.innerHTML = `
      <section class="ansicht"><textarea id="a">Antwort</textarea></section>
      <section class="spieler"><textarea id="b" data-bewahrt>Gesichert</textarea></section>
    `;
    expect(verliertText([".spieler"])).toBe(false);
    expect(verliertText([".andere"])).toBe(false);
    expect(verliertText([".ansicht"])).toBe(true);
  });
});

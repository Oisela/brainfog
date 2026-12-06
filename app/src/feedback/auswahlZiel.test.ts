// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { auswahlZiel } from "./FeedbackSymbol";
import { OHNE_AUSWAHL_LEISTE } from "./markierung";

afterEach(() => {
  document.body.innerHTML = "";
});

function waehle(html: string, von: string, bis: string): Selection {
  document.body.innerHTML = html;
  const a = document.getElementById(von)!.firstChild!;
  const b = document.getElementById(bis)!.firstChild!;
  const r = document.createRange();
  r.setStart(a, 0);
  r.setEnd(b, b.textContent!.length);
  const sel = document.getSelection()!;
  sel.removeAllRanges();
  sel.addRange(r);
  return sel;
}

describe("auswahlZiel", () => {
  it("offers the toolbar for a plain selection", () => {
    const sel = waehle('<p><span id="a">Die Zeit</span> <span id="b">haben</span></p>', "a", "b");
    expect(auswahlZiel(sel)?.text).toBe("Die Zeit haben");
  });

  it("offers none where the coach has a word repaired (UI5)", () => {
    const sel = waehle(`<p><span id="a" ${OHNE_AUSWAHL_LEISTE}="">dnn</span> <span id="b">mit</span></p>`, "a", "a");
    expect(auswahlZiel(sel)).toBeNull();
  });
});

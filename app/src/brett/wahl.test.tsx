// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { Wahl } from "./LektionFenster";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The chip is a flex box: text and formulas as direct children became flex items and lost the
// spaces between them ("Ja,uundvsindC¹", T6m). They sit in one inline span now.
it("Antwortknöpfe mit Formeln behalten die Leerzeichen (T6m)", async () => {
  const box = document.createElement("div");
  document.body.appendChild(box);
  const root = createRoot(box);
  await act(async () =>
    root.render(
      <Wahl titel="Frage" werte={[["0", "Ja, $u$ und $v$ sind $C^1$"]]} wert="0" onWahl={() => {}} />,
    ),
  );
  const chip = box.querySelector("label.lektion-chip")!;
  const kinder = Array.from(chip.children).map((k) => k.tagName);
  expect(kinder).toEqual(["INPUT", "SPAN"]);
  expect(chip.querySelector(":scope > span")!.textContent).toMatch(/^Ja, .+ und .+ sind /);
  await act(async () => root.unmount());
  box.remove();
});

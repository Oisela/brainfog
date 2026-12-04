import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { Markdown } from "./Markdown";

describe("Markdown", () => {
  it("shows titles from titelVon, also with a titelStand", () => {
    const titel: Record<string, string> = { "thema-a": "Erster Hauptsatz" };
    const html = renderToString(
      <Markdown text="Siehe [[thema-a]]." titelVon={(id) => titel[id]} titelStand={1} />,
    );
    expect(html).toContain("Erster Hauptsatz");
  });
});

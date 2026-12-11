import React from "react";

/**
 * Turns "θ_t = 30°" into text with a real subscript. Labels inside an SVG cannot use KaTeX, and
 * a bare underscore reads like a typo to a learner. One character after "_" is the index.
 * "svg" returns tspans for a <text>, "html" returns <sub>.
 * Inside a flex container (a pill) wrap the result in one span: otherwise every text run becomes
 * its own flex item, which drops the spaces around the index and its lowering.
 */
export function mitIndex(text: string, art: "svg" | "html" = "svg"): React.ReactNode {
  const teile = text.split(/_([A-Za-z0-9])/);
  if (teile.length === 1) return text;
  const aus: React.ReactNode[] = [teile[0]];
  for (let i = 1; i < teile.length; i += 2) {
    const index = teile[i];
    const danach = teile[i + 1] ?? "";
    if (art === "html") {
      aus.push(<sub key={i}>{index}</sub>, danach);
    } else {
      // The index is drawn at 72 % size, so 0.3em down there equals 0.216em of the base size:
      // the text after it has to move up by exactly that to sit on the baseline again.
      aus.push(
        <tspan key={`i${i}`} dy="0.3em" fontSize="72%">
          {index}
        </tspan>,
      );
      if (danach) aus.push(<tspan key={`t${i}`} dy="-0.216em">{danach}</tspan>);
    }
  }
  return <>{aus}</>;
}

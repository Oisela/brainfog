import denkt from "./hans/denkt.webp";
import froh from "./hans/froh.webp";
import neutral from "./hans/neutral.webp";
import schlaeft from "./hans/schlaeft.webp";
import spricht from "./hans/spricht.webp";
import verwirrt from "./hans/verwirrt.webp";
import zeigt from "./hans/zeigt.webp";

/** Hans Geiger's poses (drawn 3. 12., cut out small): what the tutor does shows in the chicken. */
export const HANS_POSEN = { denkt, froh, neutral, schlaeft, spricht, verwirrt, zeigt } as const;
export type HansPose = keyof typeof HANS_POSEN;

export function HansBild({ pose }: { pose: HansPose }) {
  return <img className="hans-pose" src={HANS_POSEN[pose]} alt="" aria-hidden="true" data-pose={pose} />;
}

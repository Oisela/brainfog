import { useContext } from "react";
import { fuelle, type Plaetze } from "../design/steckplatz";
import { gezeigtesBrett } from "../buehne/zustand";
import { FeedbackKnopf, frei } from "./FeedbackKnopf";
import { RahmenKontext } from "./karten";

// The feedback button (0.7, I1) at the top right of every tile and in the tutor window.

function AnDerKachel({ el, brett }: Plaetze["kachel"]) {
  const gerahmt = useContext(RahmenKontext);
  // Own pen strokes and text are his, not the tutor's way of showing. An arrow ends at a tile, so
  // any corner of it lies on that tile (review of PR 555); its block has the button in the tutor window.
  if (el.wer === "ich" || el.art === "pfeil") return null;
  return <FeedbackKnopf brett={() => brett} kachel={el.id} aussen={frei(el, gerahmt)} />;
}

function ImTutorFenster(_: Plaetze["hinten"]) {
  return <FeedbackKnopf brett={() => gezeigtesBrett()?.id ?? null} kachel={null} />;
}

fuelle("kachel", AnDerKachel);
fuelle("hinten", ImTutorFenster);

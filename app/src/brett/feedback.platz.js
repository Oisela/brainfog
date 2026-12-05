import { jsx as _jsx } from "react/jsx-runtime";
import { useContext } from "react";
import { fuelle } from "../design/steckplatz";
import { FeedbackKnopf, frei } from "./FeedbackKnopf";
import { RahmenKontext } from "./karten";
// The feedback button (0.7, I1) at the top right of every tile. In the tutor window there is none any
// more: the round button of the head stands for it (3. 12.).
function AnDerKachel({ el, brett }) {
    const gerahmt = useContext(RahmenKontext);
    // Own pen strokes and text are his, not the tutor's way of showing. An arrow ends at a tile, so
    // any corner of it lies on that tile (review of PR 555); its block has the button in the tutor window.
    if (el.wer === "ich" || el.art === "pfeil")
        return null;
    return _jsx(FeedbackKnopf, { brett: () => brett, kachel: el.id, aussen: frei(el, gerahmt) });
}
fuelle("kachel", AnDerKachel);

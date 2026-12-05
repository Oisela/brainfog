// The fonts of the solution sheet as data URLs, for its PDF pictures (0.8.21, A1b): the app's CSP
// lets the page fetch no font file (connect-src), so html-to-image gets them inlined. Loaded only
// with the first PDF (dynamic import of loesungsblatt-pdf), about 200 KB. Fonts under OFL-1.1
// (STIX Two, Inter, KaTeX), unchanged.
import ams from "katex/dist/fonts/KaTeX_AMS-Regular.woff2?inline";
import mainBold from "katex/dist/fonts/KaTeX_Main-Bold.woff2?inline";
import mainItalic from "katex/dist/fonts/KaTeX_Main-Italic.woff2?inline";
import main from "katex/dist/fonts/KaTeX_Main-Regular.woff2?inline";
import mathItalic from "katex/dist/fonts/KaTeX_Math-Italic.woff2?inline";
import size1 from "katex/dist/fonts/KaTeX_Size1-Regular.woff2?inline";
import size2 from "katex/dist/fonts/KaTeX_Size2-Regular.woff2?inline";
import size3 from "katex/dist/fonts/KaTeX_Size3-Regular.woff2?inline";
import size4 from "katex/dist/fonts/KaTeX_Size4-Regular.woff2?inline";
import inter from "../../design/schriften/inter-latin-opsz-normal.woff2?inline";
import stix from "../../design/schriften/stix-two-text-latin-wght-normal.woff2?inline";
import stixGriechisch from "../../design/schriften/stix-two-text-greek-wght-normal.woff2?inline";
const schrift = (familie, url, mehr = "") => `@font-face{font-family:"${familie}";src:url(${url}) format("woff2");${mehr}}`;
export const SCHRIFTEN = [
    schrift("KaTeX_AMS", ams),
    schrift("KaTeX_Main", main),
    schrift("KaTeX_Main", mainBold, "font-weight:bold;"),
    schrift("KaTeX_Main", mainItalic, "font-style:italic;"),
    schrift("KaTeX_Math", mathItalic, "font-style:italic;"),
    schrift("KaTeX_Size1", size1),
    schrift("KaTeX_Size2", size2),
    schrift("KaTeX_Size3", size3),
    schrift("KaTeX_Size4", size4),
    schrift("Inter", inter, "font-weight:100 900;"),
    schrift("STIX Two Text", stix, "font-weight:400 700;"),
    schrift("STIX Two Text", stixGriechisch, "font-weight:400 700;unicode-range:U+0370-03FF;"),
].join("\n");

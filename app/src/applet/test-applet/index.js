import { parseMeta } from "../protokoll";
import codeUrl from "./applet.js?url&no-inline";
import meta from "./meta.json";
/** Synthetic spring pendulum, same `meta.json` as `applets/test-feder` in docs/beispiel. */
export const testFeder = { meta: parseMeta(meta), codeUrl };

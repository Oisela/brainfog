export interface YoutubeVideo {
  id: string;
  /** Start in seconds, from `t=` or `start=`. */
  sekunde: number;
}

const HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtube-nocookie.com", "www.youtube-nocookie.com"]);
const ID = /^[\w-]{11}$/;
/** As long as an ID, but embedded playlists and channels, not videos. */
const KEINE_ID = new Set(["videoseries", "live_stream"]);
const MAX_SEKUNDE = 359_999;

function dauer(roh: string | null): number {
  const m = roh && /^(?:(\d{1,3})h)?(?:(\d{1,4})m)?(?:(\d{1,6})s?)?$/.exec(roh);
  const s = m ? Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0) : 0;
  return s <= MAX_SEKUNDE ? s : 0;
}

/** The video a YouTube address names, `null` for every other page; only YouTube's own hosts count. */
export function youtubeVideo(roh: string): YoutubeVideo | null {
  let url: URL;
  try {
    url = new URL(roh.trim());
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.port) return null;
  const teile = url.pathname.split("/").filter(Boolean);
  let id: string | null | undefined;
  if (/^(?:www\.)?youtu\.be$/.test(url.hostname)) id = teile.length === 1 ? teile[0] : null;
  else if (!HOSTS.has(url.hostname)) return null;
  else if (teile.length === 1 && teile[0] === "watch") id = url.searchParams.get("v");
  else if (teile.length === 2 && ["shorts", "embed", "live", "v"].includes(teile[0])) id = teile[1];
  if (!id || !ID.test(id) || KEINE_ID.has(id)) return null;
  const q = url.searchParams;
  return { id, sekunde: dauer(q.get("t") ?? q.get("start") ?? /^#t=(\w+)$/.exec(url.hash)?.[1] ?? null) };
}

/** The ordinary page at that second: what a note links to and the browser opens. */
export const videoUrl = (id: string, sekunde = 0) => `https://www.youtube.com/watch?v=${id}${sekunde > 0 ? `&t=${Math.floor(sekunde)}s` : ""}`;

/** YouTube's player without the page around it, in privacy-enhanced mode. */
export const spielerUrl = (id: string, sekunde = 0) =>
  `https://www.youtube-nocookie.com/embed/${id}?rel=0&playsinline=1${sekunde > 0 ? `&start=${Math.floor(sekunde)}` : ""}`;

export function istSpieler(roh: string): boolean {
  try {
    return new URL(roh).hostname === "www.youtube-nocookie.com";
  } catch {
    return false;
  }
}

/** `1:23`, from an hour on `1:02:03`. */
export function zeitText(sekunde: number): string {
  const s = Math.max(0, Math.floor(sekunde));
  const zwei = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(s / 3600);
  const m = Math.floor(s / 60) % 60;
  return h ? `${h}:${zwei(m)}:${zwei(s % 60)}` : `${m}:${zwei(s % 60)}`;
}

/** What he typed as a time (`83`, `1:23`, `1:02:03`) in seconds, `null` if it is none. */
export function liesZeit(roh: string): number | null {
  const m = /^(?:(?:(\d{1,2}):)?(\d{1,3}):)?(\d{1,6})$/.exec(roh.trim());
  if (!m || (m[2] !== undefined && Number(m[3]) > 59) || (m[1] !== undefined && Number(m[2]) > 59)) return null;
  const s = Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3]);
  return s <= MAX_SEKUNDE ? s : null;
}

/** A time the page reported: foreign, so only a sensible number counts. */
export const gueltigeSekunde = (roh: unknown): number | null =>
  typeof roh === "number" && Number.isFinite(roh) && roh >= 0 && roh <= MAX_SEKUNDE ? Math.floor(roh) : null;

/** The title without what YouTube hangs on it; empty while the page has none of its own. */
export const videoTitel = (roh: string | undefined) => (roh ?? "").replace(/(?:^|\s+-\s+)YouTube$/, "").trim();

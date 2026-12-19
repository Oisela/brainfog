import { invoke } from "@tauri-apps/api/core";

// Shapes of `app/src-tauri/src/liveblick.rs` (serde, snake_case).
export type Quelle = "fenster" | "bereich" | "blatt" | "boox";
export type LiveStatus = "still" | "schreibt" | "neu_bereit" | "pause";
export type Modus = "zuruf" | "aufmerksam";

export interface QuelleInfo {
  quelle: Quelle;
  verfuegbar: boolean;
  hinweis: string | null;
}

export interface LiveStand {
  quelle: Quelle | null;
  status: LiveStatus;
  pausiert: boolean;
}

export interface Blickbild {
  png_base64: string | null;
  zeile: string;
}

export const liveblickQuellen = () => invoke<QuelleInfo[]>("liveblick_quellen");
export const liveblickStarten = (quelle: Quelle) => invoke<LiveStand>("liveblick_starten", { quelle });
export const liveblickStoppen = () => invoke<void>("liveblick_stoppen");
export const liveblickStatus = () => invoke<LiveStand>("liveblick_status");
export const liveblickPause = (pausiert: boolean) => invoke<LiveStand>("liveblick_pause", { pausiert });
export const liveblickFrame = (pngBase64: string, vertikalDrehen = false) =>
  invoke<LiveStand>("liveblick_frame", { pngBase64, vertikalDrehen });
export const liveblickSchauen = () => invoke<Blickbild>("liveblick_schauen");
export const liveblickFensterOeffnen = (art: "liveblick" | "schreibblatt") =>
  invoke<void>("liveblick_fenster_oeffnen", { art });

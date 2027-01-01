import { leseAppSprache, uebersetze } from "../einstellungen/appSprache";
import { podcastFortschrittSpeichern } from "./api";
import { TEMPI, type PodcastFolge } from "./typen";

export interface AudioElementLike {
  src?: string;
  srcObject?: MediaProvider | null;
  currentTime: number;
  duration: number;
  playbackRate: number;
  paused: boolean;
  play(): Promise<void>;
  pause(): void;
  load?(): void;
  addEventListener(event: string, listener: () => void): void;
  removeEventListener(event: string, listener: () => void): void;
}

export interface PodcastPlayerZustand {
  fach: string | null;
  folge: PodcastFolge | null;
  audioUrl: string | null;
  laeuft: boolean;
  positionS: number;
  dauerS: number;
  tempo: number;
  fehler: string | null;
}

interface StoreOptionen {
  audioErstellen?: (url: string) => AudioElementLike;
  positionSpeichern?: (fach: string, slug: string, gehoertS: number) => Promise<void>;
}

const LEER: PodcastPlayerZustand = {
  fach: null,
  folge: null,
  audioUrl: null,
  laeuft: false,
  positionS: 0,
  dauerS: 0,
  tempo: 1,
  fehler: null,
};

function klemmeTempo(tempo: number): number {
  if (!Number.isFinite(tempo)) return 1;
  return Math.max(0.75, Math.min(2.0, tempo));
}

function revokeBlobUrl(url: string | null): void {
  if (url?.startsWith("blob:") && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
    URL.revokeObjectURL(url);
  }
}

function stoppeMediaTracks(srcObject: MediaProvider | null | undefined): void {
  if (srcObject && "getTracks" in srcObject && typeof srcObject.getTracks === "function") {
    for (const track of srcObject.getTracks()) track.stop();
  }
}

export function createPodcastPlayerStore(optionen: StoreOptionen = {}) {
  const audioErstellen = optionen.audioErstellen ?? ((url: string) => new Audio(url));
  const positionSpeichern =
    optionen.positionSpeichern ??
    ((fach: string, slug: string, gehoertS: number) =>
      podcastFortschrittSpeichern(fach, slug, gehoertS).catch(() => {}));

  let state: PodcastPlayerZustand = { ...LEER };
  let audio: AudioElementLike | null = null;
  let aktiveUrl: string | null = null;
  let epoche = 0;
  let zuletztGespeichert = -1;
  const hoerer = new Set<() => void>();

  const benachrichtige = () => {
    for (const cb of hoerer) cb();
  };

  const setze = (teil: Partial<PodcastPlayerZustand>) => {
    state = { ...state, ...teil };
    benachrichtige();
  };

  const speichereJetzt = (pos: number) => {
    if (!state.fach || !state.folge) return;
    zuletztGespeichert = pos;
    void positionSpeichern(state.fach, state.folge.slug, pos);
  };

  const aufTimeUpdate = () => {
    if (!audio) return;
    const pos = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
    const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : state.dauerS;
    setze({ positionS: pos, dauerS: dur });
    if (Math.abs(pos - zuletztGespeichert) >= 5) {
      speichereJetzt(pos);
    }
  };

  const aufPlay = () => {
    if (!audio) return;
    setze({ laeuft: true, fehler: null });
  };
  const aufPause = () => {
    if (!audio) return;
    setze({ laeuft: false });
    speichereJetzt(state.positionS);
  };
  const aufEnded = () => {
    if (!audio) return;
    setze({ laeuft: false, positionS: state.dauerS });
    speichereJetzt(state.dauerS);
  };
  const aufError = () => {
    if (!audio) return;
    setze({
      laeuft: false,
      fehler: uebersetze(
        leseAppSprache(),
        "Die Audio-Datei konnte nicht abgespielt werden.",
        "The audio file could not be played.",
      ),
    });
  };

  const loeseAudio = () => {
    epoche++;
    const alteUrl = aktiveUrl;
    aktiveUrl = null;
    if (audio) {
      const alt = audio;
      audio = null;
      alt.removeEventListener("timeupdate", aufTimeUpdate);
      alt.removeEventListener("play", aufPlay);
      alt.removeEventListener("pause", aufPause);
      alt.removeEventListener("ended", aufEnded);
      alt.removeEventListener("error", aufError);
      alt.pause();
      if ("srcObject" in alt && alt.srcObject) {
        stoppeMediaTracks(alt.srcObject);
        alt.srcObject = null;
      }
      if ("src" in alt) {
        alt.src = "";
      }
      alt.load?.();
    }
    revokeBlobUrl(alteUrl);
  };

  async function oeffnen(
    fach: string,
    folge: PodcastFolge,
    audioUrl: string | null,
    autoPlay = false,
  ) {
    const startPos =
      folge.dauer_s > 0 && folge.gehoert_s < folge.dauer_s ? Math.max(0, folge.gehoert_s) : 0;
    if (state.folge?.slug === folge.slug && state.fach === fach && state.audioUrl === audioUrl) {
      setze({ folge, dauerS: folge.dauer_s || state.dauerS });
      if (autoPlay && !state.laeuft) await abspielen();
      return;
    }

    loeseAudio();
    aktiveUrl = audioUrl;
    zuletztGespeichert = startPos;
    setze({
      fach,
      folge,
      audioUrl,
      laeuft: false,
      positionS: startPos,
      dauerS: folge.dauer_s || 0,
      fehler: null,
    });

    if (audioUrl) {
      const a = audioErstellen(audioUrl);
      a.playbackRate = state.tempo;
      a.currentTime = startPos;
      a.addEventListener("timeupdate", aufTimeUpdate);
      a.addEventListener("play", aufPlay);
      a.addEventListener("pause", aufPause);
      a.addEventListener("ended", aufEnded);
      a.addEventListener("error", aufError);
      audio = a;
      if (autoPlay) await abspielen();
    }
  }

  async function abspielen() {
    if (!audio) {
      setze({
        fehler: uebersetze(
          leseAppSprache(),
          "Für diese Folge ist noch kein Audio vorhanden.",
          "No audio is available for this episode yet.",
        ),
      });
      return;
    }
    const meinAudio = audio;
    const meineEpoche = epoche;
    try {
      await meinAudio.play();
      if (epoche !== meineEpoche || audio !== meinAudio) {
        meinAudio.pause();
        return;
      }
      setze({ laeuft: true, fehler: null });
    } catch {
      if (epoche !== meineEpoche || audio !== meinAudio) return;
      setze({
        laeuft: false,
        fehler: uebersetze(
          leseAppSprache(),
          "Wiedergabe konnte nicht gestartet werden.",
          "Playback could not be started.",
        ),
      });
    }
  }

  function pausieren() {
    if (audio) audio.pause();
    setze({ laeuft: false });
    speichereJetzt(state.positionS);
  }

  function umschalten() {
    if (state.laeuft) pausieren();
    else void abspielen();
  }

  function springeZu(sekunden: number) {
    const max = state.dauerS > 0 ? state.dauerS : Math.max(0, sekunden);
    const ziel = Math.max(0, Math.min(max, Number.isFinite(sekunden) ? sekunden : 0));
    if (audio) audio.currentTime = ziel;
    setze({ positionS: ziel });
    speichereJetzt(ziel);
  }

  function versetze(deltaS: number) {
    springeZu(state.positionS + deltaS);
  }

  function tempoSetzen(tempo: number) {
    const geklemmt = klemmeTempo(tempo);
    if (audio) audio.playbackRate = geklemmt;
    setze({ tempo: geklemmt });
  }

  function naechstesTempo() {
    const idx = TEMPI.findIndex((t) => Math.abs(t - state.tempo) < 0.01);
    const next = TEMPI[(idx + 1) % TEMPI.length];
    tempoSetzen(next);
  }

  function aktualisiereFolge(folge: PodcastFolge) {
    if (state.folge?.slug === folge.slug) {
      setze({ folge, dauerS: folge.dauer_s || state.dauerS });
    }
  }

  function schliessen() {
    if (state.folge) speichereJetzt(state.positionS);
    loeseAudio();
    state = { ...LEER, tempo: state.tempo };
    benachrichtige();
  }

  return {
    zustand: () => state,
    abonniere: (cb: () => void) => {
      hoerer.add(cb);
      return () => {
        hoerer.delete(cb);
      };
    },
    oeffnen,
    abspielen,
    pausieren,
    umschalten,
    springeZu,
    versetze,
    tempoSetzen,
    naechstesTempo,
    aktualisiereFolge,
    schliessen,
  };
}

export const podcastPlayer = createPodcastPlayerStore();

import { invoke } from "@tauri-apps/api/core";
import type {
  DrehungGrad,
  Ecken,
  FotoErgebnis,
  FrameAuftrag,
  FrameErgebnis,
  KameraFehlerHinweis,
  KameraKalibrierungStand,
  KameraProfil,
} from "./typen";

export function kameraFreigabeSetzen(erlaubt: boolean): Promise<boolean> {
  return invoke<boolean>("kamera_freigabe_setzen", { erlaubt });
}

export function kameraKalibrierungLaden(
  kameraId?: string | null,
): Promise<KameraKalibrierungStand> {
  return invoke<KameraKalibrierungStand>("kamera_kalibrierung_laden", {
    kameraId: kameraId ?? null,
  });
}

export function kameraKalibrierungSpeichern(profil: KameraProfil): Promise<KameraProfil> {
  return invoke<KameraProfil>("kamera_kalibrierung_speichern", { profil });
}

export function kameraFrameVerarbeiten(auftrag: FrameAuftrag): Promise<FrameErgebnis> {
  return invoke<FrameErgebnis>("kamera_frame_verarbeiten", { auftrag });
}

export function kameraFotoSpeichern(optionen?: {
  bildBase64?: string | null;
  ecken?: Ecken | null;
  kontrastAn?: boolean | null;
  drehungGrad?: DrehungGrad | null;
  spiegeln?: boolean | null;
  fach?: string | null;
}): Promise<FotoErgebnis> {
  return invoke<FotoErgebnis>("kamera_foto_speichern", {
    bildBase64: optionen?.bildBase64 ?? null,
    ecken: optionen?.ecken ?? null,
    kontrastAn: optionen?.kontrastAn ?? null,
    drehungGrad: optionen?.drehungGrad ?? null,
    spiegeln: optionen?.spiegeln ?? null,
    fach: optionen?.fach ?? null,
  });
}

export function kameraFilterZuruecksetzen(): Promise<void> {
  return invoke<void>("kamera_filter_zuruecksetzen");
}

export function kameraFehlerHinweis(fehlerCode: string): Promise<KameraFehlerHinweis> {
  return invoke<KameraFehlerHinweis>("kamera_fehler_hinweis", { fehlerCode });
}

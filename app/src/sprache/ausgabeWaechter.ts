/** Minimal device shape returned by `navigator.mediaDevices.enumerateDevices()`. */
export interface AudioGeraetInfo {
  deviceId: string;
  kind: string;
  label?: string;
  groupId?: string;
}

export interface MediaDevicesLike {
  enumerateDevices(): Promise<readonly AudioGeraetInfo[]>;
  addEventListener(type: "devicechange", listener: () => void): void;
  removeEventListener(type: "devicechange", listener: () => void): void;
}

const nurAusgaenge = (geraete: readonly AudioGeraetInfo[]) =>
  geraete.filter((g) => g.kind === "audiooutput");

/**
 * Compares two `enumerateDevices()` snapshots and returns `true` when an `audiooutput` device
 * was removed or the `"default"` output switched to a different label/group. Adding a new device
 * returns `false`.
 */
export function ausgabeGeaendert(
  vorher: readonly AudioGeraetInfo[],
  nachher: readonly AudioGeraetInfo[],
): boolean {
  const alt = nurAusgaenge(vorher);
  const neu = nurAusgaenge(nachher);
  if (alt.length === 0 && neu.length === 0) return false;
  if (neu.length < alt.length) return true;

  const altDefault = alt.find((g) => g.deviceId === "default");
  const neuDefault = neu.find((g) => g.deviceId === "default");
  if (altDefault && neuDefault) {
    if (altDefault.label && neuDefault.label && altDefault.label !== neuDefault.label) return true;
    if (altDefault.groupId && neuDefault.groupId && altDefault.groupId !== neuDefault.groupId) return true;
  }

  const neuIds = new Set(neu.filter((g) => g.deviceId).map((g) => g.deviceId));
  for (const g of alt) {
    if (g.deviceId && !neuIds.has(g.deviceId)) return true;
  }

  // Opaque WebViews may leave `deviceId` empty; compare remaining labels/groups as a multiset.
  const restNeu = new Map<string, number>();
  for (const g of neu) {
    if (g.deviceId) continue;
    const key = `${g.label ?? ""}\0${g.groupId ?? ""}`;
    restNeu.set(key, (restNeu.get(key) ?? 0) + 1);
  }
  for (const g of alt) {
    if (g.deviceId) continue;
    const key = `${g.label ?? ""}\0${g.groupId ?? ""}`;
    const n = restNeu.get(key) ?? 0;
    if (n <= 0) return true;
    restNeu.set(key, n - 1);
  }

  return false;
}

/**
 * Watches `navigator.mediaDevices` `"devicechange"` events and calls `onTrennung` whenever an
 * `audiooutput` device disappears, the default output switches, or re-enumeration fails
 * (fail-safe: silence beats leaking audio onto built-in speakers).
 */
export function starteAusgabeWaechter(
  onTrennung: () => void,
  quelle?: MediaDevicesLike | null,
): () => void {
  const media =
    quelle !== undefined
      ? quelle
      : typeof navigator !== "undefined"
        ? (navigator.mediaDevices as unknown as MediaDevicesLike | undefined)
        : undefined;
  if (
    !media ||
    typeof media.enumerateDevices !== "function" ||
    typeof media.addEventListener !== "function" ||
    typeof media.removeEventListener !== "function"
  ) {
    return () => {};
  }

  let aktiv = true;
  let epoche = 0;
  let vorher: readonly AudioGeraetInfo[] | null = null;
  let initial: Promise<void> | null = media
    .enumerateDevices()
    .then(
      (liste) => {
        if (aktiv && epoche === 0) vorher = liste;
      },
      () => {},
    )
    .finally(() => {
      initial = null;
    });

  const beiWechsel = () => {
    if (!aktiv) return;
    const mein = ++epoche;
    void (async () => {
      if (initial) await initial;
      if (!aktiv || mein !== epoche) return;
      let nachher: readonly AudioGeraetInfo[];
      try {
        nachher = await media.enumerateDevices();
      } catch {
        if (aktiv && mein === epoche) onTrennung();
        return;
      }
      if (!aktiv || mein !== epoche) return;
      const alt = vorher;
      vorher = nachher;
      if (alt !== null && ausgabeGeaendert(alt, nachher)) {
        onTrennung();
      }
    })();
  };

  media.addEventListener("devicechange", beiWechsel);
  return () => {
    aktiv = false;
    epoche++;
    media.removeEventListener("devicechange", beiWechsel);
  };
}

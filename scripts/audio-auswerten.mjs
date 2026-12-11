#!/usr/bin/env node
// Zero-dependency audio analysis, WAV fallback generator, live-latenz.jsonl evaluator,
// and WebDriver runner for scripts/audio-volltest.sh (v0.8.33, CW-T2).
//
// CLI usage:
//   node scripts/audio-auswerten.mjs wav <ziel.wav> [--dauer 1.5] [--freq 440]
//   node scripts/audio-auswerten.mjs pcm <datei.raw|wav> [--rate 16000]
//   node scripts/audio-auswerten.mjs barge-in <datei.raw|wav> [--einspiel-ms 1000] [--rate 16000]
//   node scripts/audio-auswerten.mjs latenz <live-latenz.jsonl>
//   node scripts/audio-auswerten.mjs bericht --aus <ordner> --daten <json-datei>
//   node scripts/audio-auswerten.mjs lauf --port <p> --app <bin> --aus <ordner> \
//     --mikro-bus <sink> --kopfhoerer-mon <src> --daten-dir <dir> \
//     --wav-diktat <wav> --wav-bargein <wav> [--vault <dir>] [--espeak 1|0]

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { basisUrl, wdAnfrage } from "./wd.mjs";

export const STANDARD_RATE = 16000;
export const STANDARD_SCHWELLE = 0.01;
export const STANDARD_FENSTER_MS = 50;

/** Extracts raw 16-bit signed LE mono PCM bytes from a raw PCM or standard RIFF/WAV buffer. */
export function extrahierePcm(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 2) return Buffer.alloc(0);
  if (buf.length >= 44 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WAVE") {
    let offset = 12;
    while (offset + 8 <= buf.length) {
      const id = buf.toString("ascii", offset, offset + 4);
      const size = buf.readUInt32LE(offset + 4);
      const start = offset + 8;
      if (id === "data") return buf.subarray(start, Math.min(buf.length, start + size));
      offset = start + size + (size % 2);
    }
  }
  return buf;
}

/** Generates 16-bit LE mono PCM samples with speech-like amplitude modulation (non-zero RMS). */
export function erzeugeSprachPcm({
  dauerSek = 1.5,
  frequenzHz = 220,
  abtastrate = STANDARD_RATE,
  amplitude = 0.45,
} = {}) {
  const n = Math.max(1, Math.round(dauerSek * abtastrate));
  const pcm = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    const t = i / abtastrate;
    // Syllable-like 4 Hz envelope + harmonic voice-band tones so level meters and VAD trigger reliably.
    const huellkurve = 0.65 + 0.35 * Math.sin(2 * Math.PI * 4 * t);
    const welle =
      0.6 * Math.sin(2 * Math.PI * frequenzHz * t) +
      0.28 * Math.sin(2 * Math.PI * frequenzHz * 2 * t) +
      0.12 * Math.sin(2 * Math.PI * frequenzHz * 3 * t);
    const wert = Math.max(-1, Math.min(1, welle * huellkurve * amplitude));
    pcm.writeInt16LE(Math.round(wert * 32767), i * 2);
  }
  return pcm;
}

/** Wraps raw 16-bit signed LE mono PCM into a standard 44-byte RIFF/WAV buffer. */
export function packeWav(pcm, abtastrate = STANDARD_RATE) {
  const kopf = Buffer.alloc(44);
  const dataSize = pcm.length;
  kopf.write("RIFF", 0, "ascii");
  kopf.writeUInt32LE(36 + dataSize, 4);
  kopf.write("WAVE", 8, "ascii");
  kopf.write("fmt ", 12, "ascii");
  kopf.writeUInt32LE(16, 16); // PCM chunk size
  kopf.writeUInt16LE(1, 20); // PCM format
  kopf.writeUInt16LE(1, 22); // mono
  kopf.writeUInt32LE(abtastrate, 24);
  kopf.writeUInt32LE(abtastrate * 2, 28); // byte rate
  kopf.writeUInt16LE(2, 32); // block align
  kopf.writeUInt16LE(16, 34); // bits per sample
  kopf.write("data", 36, "ascii");
  kopf.writeUInt32LE(dataSize, 40);
  return Buffer.concat([kopf, pcm]);
}

/** Writes a synthetic 16-bit mono PCM WAV file and returns its path and byte length. */
export function erzeugeSprachWav(pfad, opts = {}) {
  const rate = opts.abtastrate ?? STANDARD_RATE;
  const wav = packeWav(erzeugeSprachPcm(opts), rate);
  fs.mkdirSync(path.dirname(path.resolve(pfad)), { recursive: true });
  fs.writeFileSync(pfad, wav);
  return { pfad, bytes: wav.length, abtastrate: rate };
}

/** Computes RMS, peak, duration, windowed RMS profile and first-audible-sound onset (ms). */
export function wertePcmAus(
  buf,
  { abtastrate = STANDARD_RATE, schwelle = STANDARD_SCHWELLE, fensterMs = STANDARD_FENSTER_MS } = {},
) {
  const pcm = extrahierePcm(buf);
  const samples = Math.floor(pcm.length / 2);
  if (samples === 0) {
    return { samples: 0, dauerMs: 0, rms: 0, peak: 0, ersterTonMs: null, fenster: [] };
  }
  const fensterGroesse = Math.max(1, Math.round((abtastrate * fensterMs) / 1000));
  let sumSq = 0;
  let peak = 0;
  const fenster = [];
  let ersterTonMs = null;

  for (let start = 0; start < samples; start += fensterGroesse) {
    const ende = Math.min(samples, start + fensterGroesse);
    let fSq = 0;
    for (let i = start; i < ende; i++) {
      const s = pcm.readInt16LE(i * 2) / 32768;
      const abs = Math.abs(s);
      if (abs > peak) peak = abs;
      fSq += s * s;
      sumSq += s * s;
    }
    const fRms = Math.sqrt(fSq / (ende - start));
    const zeitMs = Math.round((start * 1000) / abtastrate);
    fenster.push({ zeitMs, rms: Number(fRms.toFixed(5)) });
    if (ersterTonMs === null && fRms > schwelle) {
      ersterTonMs = zeitMs;
    }
  }

  return {
    samples,
    dauerMs: Math.round((samples * 1000) / abtastrate),
    rms: Number(Math.sqrt(sumSq / samples).toFixed(5)),
    peak: Number(peak.toFixed(5)),
    ersterTonMs,
    fenster,
  };
}

/** Evaluates a barge-in monitor recording: audio was active before `einspielMs` and drops after. */
export function werteBargeInAus(
  buf,
  {
    einspielMs = 1000,
    abtastrate = STANDARD_RATE,
    schwelle = STANDARD_SCHWELLE,
    fensterMs = STANDARD_FENSTER_MS,
    abfallFaktor = 0.25,
  } = {},
) {
  const aus = wertePcmAus(buf, { abtastrate, schwelle, fensterMs });
  const vorher = aus.fenster.filter((f) => f.zeitMs < einspielMs);
  const nachher = aus.fenster.filter((f) => f.zeitMs >= einspielMs);
  const mittel = (arr) => (arr.length ? arr.reduce((s, f) => s + f.rms, 0) / arr.length : 0);

  const rmsVorher = Number(mittel(vorher).toFixed(5));
  const rmsNachher = Number(mittel(nachher).toFixed(5));
  const zielSchwelle = Math.max(schwelle, rmsVorher * abfallFaktor);

  let abfallMs = null;
  for (const f of nachher) {
    if (f.rms <= zielSchwelle) {
      abfallMs = f.zeitMs - einspielMs;
      break;
    }
  }
  const abgefallen = rmsVorher > schwelle && abfallMs !== null;
  const status = abgefallen ? "ok" : rmsVorher > schwelle ? "fehler" : "nicht_geprueft";
  return {
    ok: abgefallen,
    status,
    rmsVorher,
    rmsNachher,
    abfallMs,
    einspielMs,
    dauerMs: aus.dauerMs,
  };
}

function medianUndMax(werte) {
  const sauber = werte.filter((v) => typeof v === "number" && Number.isFinite(v)).sort((a, b) => a - b);
  if (sauber.length === 0) return { anzahl: 0, median_ms: null, max_ms: null };
  const mid = Math.floor(sauber.length / 2);
  const med = sauber.length % 2 === 1 ? sauber[mid] : Math.round((sauber[mid - 1] + sauber[mid]) / 2);
  return { anzahl: sauber.length, median_ms: med, max_ms: sauber[sauber.length - 1] };
}

/** Evaluates `<LERN_APP_DATEN>/live-latenz.jsonl` using exact `LiveRunde` field names from live_log.rs. */
export function werteLiveLatenzAus(pfadOderInhalt, { istText = false } = {}) {
  let text = "";
  if (istText) {
    text = String(pfadOderInhalt ?? "");
  } else if (pfadOderInhalt && fs.existsSync(pfadOderInhalt)) {
    text = fs.readFileSync(pfadOderInhalt, "utf8");
  }

  const runden = [];
  for (const zeile of text.split(/\r?\n/)) {
    const t = zeile.trim();
    if (!t) continue;
    try {
      const obj = JSON.parse(t);
      if (obj && typeof obj === "object") runden.push(obj);
    } catch {
      // Ignore corrupt lines, matching crates/lern-core/src/live_log.rs.
    }
  }

  const felder = [
    "erkennung_fertig_ms",
    "erstes_token_ms",
    "quittung_ms",
    "ton_hoerbar_ms",
  ];
  const kennzahlen = {};
  for (const f of felder) {
    kennzahlen[f] = medianUndMax(runden.map((r) => r[f]));
  }

  const unterlaeufe = runden.reduce((s, r) => s + (Number(r.unterlaeufe) || 0), 0);
  const unterlauf_ms = runden.reduce((s, r) => s + (Number(r.unterlauf_ms) || 0), 0);
  const abbrueche = {};
  for (const r of runden) {
    if (typeof r.abgebrochen_durch === "string" && r.abgebrochen_durch) {
      abbrueche[r.abgebrochen_durch] = (abbrueche[r.abgebrochen_durch] || 0) + 1;
    }
  }

  return {
    runden: runden.length,
    kennzahlen,
    unterlaeufe,
    unterlauf_ms,
    abbrueche,
    letzteRunde: runden.length ? runden[runden.length - 1] : null,
  };
}

/** Checks whether dictation output contains expected German words (case- and punctuation-insensitive). */
export function pruefeDiktatText(erwartet, erhalten) {
  const norm = (s) =>
    String(s ?? "")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]+/gu, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 3);
  const soll = [...new Set(norm(erwartet))];
  const ist = new Set(norm(erhalten));
  const treffer = soll.filter((w) => ist.has(w));
  const verhaeltnis = soll.length ? Number((treffer.length / soll.length).toFixed(2)) : 0;
  return {
    ok: soll.length > 0 && treffer.length > 0,
    treffer,
    erwartetWoerter: soll,
    verhaeltnis,
  };
}

/** Builds structured JSON report for audio-volltest. */
export function erstelleAudioBericht({
  schritte = [],
  latenz = null,
  espeakVerfuegbar = false,
  gestartet = new Date().toISOString(),
  beendet = new Date().toISOString(),
} = {}) {
  const bestanden = schritte.filter((s) => s.status === "ok").length;
  const fehlgeschlagen = schritte.filter((s) => s.status === "fehler").length;
  const nichtGeprueft = schritte.filter((s) => s.status === "nicht_geprueft").length;
  const dauerSek = Math.max(0, Number(((Date.parse(beendet) - Date.parse(gestartet)) / 1000).toFixed(1)) || 0);
  return {
    ok: fehlgeschlagen === 0,
    gestartet,
    beendet,
    dauerSek,
    espeakVerfuegbar,
    zusammenfassung: {
      gesamt: schritte.length,
      bestanden,
      fehlgeschlagen,
      nichtGeprueft,
    },
    schritte,
    latenz,
  };
}

/** Formats audio-bericht.json as readable German Markdown. */
export function formatiereAudioBerichtMd(b) {
  const z = b.zusammenfassung;
  const zeilen = [
    `# Audio-Loopback-Test Bericht (${b.ok ? "BESTANDEN" : "FEHLGESCHLAGEN"})`,
    "",
    `- **Status:** ${b.ok ? "OK" : "FEHLER"} (${z.bestanden} bestanden, ${z.nichtGeprueft} nicht geprüft, ${z.fehlgeschlagen} fehlgeschlagen)`,
    `- **Dauer:** ${b.dauerSek} s`,
    `- **Sprach-Synthese (\`espeak-ng\`):** ${b.espeakVerfuegbar ? "verfügbar" : "Fallback (synthetische PCM-WAV)"}`,
    "",
    "## Prüfschritte",
    "",
    "| Schritt | Status | Dauer (ms) | Detail |",
    "|---|---|---:|---|",
    ...b.schritte.map(
      (s) =>
        `| ${s.name} | ${s.status} | ${s.dauerMs ?? "–"} | ${String(s.detail ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ")} |`,
    ),
  ];

  if (b.latenz) {
    const k = b.latenz.kennzahlen || {};
    const fmt = (x) => (x && x.median_ms !== null ? `${x.median_ms} ms (max ${x.max_ms} ms, n=${x.anzahl})` : "–");
    zeilen.push(
      "",
      "## Live-Latenz (`live-latenz.jsonl`)",
      "",
      `- **Runden:** ${b.latenz.runden}`,
      `- **erkennung_fertig_ms:** ${fmt(k.erkennung_fertig_ms)}`,
      `- **erstes_token_ms:** ${fmt(k.erstes_token_ms)}`,
      `- **quittung_ms:** ${fmt(k.quittung_ms)}`,
      `- **ton_hoerbar_ms:** ${fmt(k.ton_hoerbar_ms)}`,
      `- **unterlaeufe:** ${b.latenz.unterlaeufe} (${b.latenz.unterlauf_ms} ms)`,
    );
  }
  return zeilen.join("\n") + "\n";
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

function spieleWavAb(wavPfad, device) {
  return new Promise((resolve, reject) => {
    const p = spawn("paplay", [`--device=${device}`, wavPfad], { stdio: "ignore" });
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`paplay Beendigungscode ${code}`))));
  });
}

/** Builds `parec` CLI flags with low latency so short 400 ms test tones flush before SIGTERM. */
export function baueParecArgs(monitorSource, rate = STANDARD_RATE) {
  return [
    `--device=${monitorSource}`,
    "--format=s16le",
    `--rate=${rate}`,
    "--channels=1",
    "--latency-msec=20",
  ];
}

function starteMitschnitt(monitorSource, zielDatei, rate = STANDARD_RATE) {
  const out = fs.createWriteStream(zielDatei);
  const proc = spawn("parec", baueParecArgs(monitorSource, rate), {
    stdio: ["ignore", "pipe", "ignore"],
  });
  proc.stdout.pipe(out);
  return {
    stopp: () =>
      new Promise((resolve) => {
        proc.once("close", () => out.end(resolve));
        proc.kill("SIGTERM");
        setTimeout(() => {
          try {
            proc.kill("SIGKILL");
          } catch {
            // already exited
          }
          resolve();
        }, 1500);
      }),
  };
}

async function warteBedingung(exec, ausdruck, was, { pauseFn = pause, timeoutMs = 15000, args = [] } = {}) {
  const ende = Date.now() + timeoutMs;
  while (Date.now() < ende) {
    if (await exec(`return !!(${ausdruck});`, ...args).catch(() => false)) return;
    await pauseFn(200);
  }
  throw new Error(`Zeitüberschreitung: ${was}`);
}

/** Waits until the test vault is loaded and the header navigation shell is mounted. */
export async function warteAufVault(exec, { vault = "", pauseFn = pause, timeoutMs = 30000 } = {}) {
  await warteBedingung(exec, 'document.readyState === "complete"', "Seite geladen", { pauseFn, timeoutMs });
  if (vault) {
    await exec(
      `localStorage.setItem("lern.letzterVault", arguments[0]);
       localStorage.setItem("lern.darstellung", JSON.stringify({ thema: "hell", wenigerBewegung: true }));
       window.__vorReload = true;
       location.reload();`,
      vault,
    );
    await warteBedingung(
      exec,
      `!window.__vorReload && document.querySelector('.shell') && document.querySelector('header.kopfzeile button[aria-label="Einstellungen"]')`,
      "Vault geladen",
      { pauseFn, timeoutMs },
    );
  } else {
    await warteBedingung(
      exec,
      `document.querySelector('.shell') && document.querySelector('header.kopfzeile button[aria-label="Einstellungen"]')`,
      "Vault geladen",
      { pauseFn, timeoutMs },
    );
  }
  await pauseFn(300);
}

/** Switches to a top-level view via its icon-only header button's `aria-label`. */
export async function oeffneAnsicht(exec, titel, ansichtId, pauseFn = pause, timeoutMs = 8000) {
  const sel = `header.kopfzeile button[aria-label=${JSON.stringify(titel)}]`;
  await warteBedingung(exec, "document.querySelector(arguments[0])", `Kopfzeilen-Knopf ${titel}`, {
    pauseFn,
    timeoutMs,
    args: [sel],
  });
  await exec("document.querySelector(arguments[0]).click();", sel);
  await warteBedingung(exec, "document.querySelector(arguments[0])", `Ansicht ${titel}`, {
    pauseFn,
    timeoutMs,
    args: [`.shell[data-ansicht=${JSON.stringify(ansichtId)}]`],
  });
  await pauseFn(300);
}

/** Opens Einstellungen -> Tutor & Stimme and waits until device controls are mounted. */
export async function oeffneEinstellungenTutor(exec, pauseFn = pause, timeoutMs = 8000) {
  await oeffneAnsicht(exec, "Einstellungen", "einstellungen", pauseFn, timeoutMs);
  await warteBedingung(exec, `document.querySelector('[data-testid="einstellungen-tutor"]')`, "Einstellungen › Tutor", {
    pauseFn,
    timeoutMs,
  });
  await exec(`document.querySelector('[data-testid="einstellungen-tutor"]').click();`);
  await warteBedingung(
    exec,
    `document.querySelector('[data-testid="geraet-pegel"]') && document.querySelector('[data-testid="geraet-testton"]')`,
    "Mikrofon-Pegel & Testton in Einstellungen › Tutor",
    { pauseFn, timeoutMs },
  );
  await pauseFn(300);
}

/** Runs all 4 audio loopback checks against a running tauri-driver session. */
async function fuehreLaufAus(opts) {
  const gestartet = new Date().toISOString();
  const basis = basisUrl(opts.port);
  const schritte = [];

  const session = await wdAnfrage(basis, "POST", "/session", {
    capabilities: { alwaysMatch: { "tauri:options": { application: opts.app } } },
  });
  const sid = session.sessionId;
  const exec = (script, ...args) => wdAnfrage(basis, "POST", `/session/${sid}/execute/sync`, { script, args });
  const execAsync = (script, ...args) => wdAnfrage(basis, "POST", `/session/${sid}/execute/async`, { script, args });

  try {
    await warteAufVault(exec, { vault: opts.vault });

    // 1. Gerätewahl & Mikrofon-Pegel (Einstellungen › Tutor & Stimme › Mikrofon und Ausgabe)
    {
      const t0 = Date.now();
      try {
        await oeffneEinstellungenTutor(exec);

        let maxPegel = 0;
        const abspiel = spieleWavAb(opts.wavDiktat, opts.mikroBus);
        let laeuft = true;
        abspiel.then(
          () => {
            laeuft = false;
          },
          () => {
            laeuft = false;
          },
        );
        const frist = Date.now() + 4000;
        while ((laeuft || Date.now() < t0 + 1800) && Date.now() < frist) {
          const val = await exec(
            "const el = document.querySelector('[data-testid=\"geraet-pegel\"]'); return el ? Number(el.getAttribute('aria-valuenow') || 0) / 100 : 0;",
          );
          if (val > maxPegel) maxPegel = val;
          await pause(80);
        }
        await abspiel;
        const pegelFehler = await exec(
          "return document.querySelector('[data-testid=\"geraet-pegel-fehler\"]')?.textContent?.trim() || '';",
        );
        const ok = maxPegel > 0.05;
        schritte.push({
          name: "1. Gerätewahl & Mikrofon-Pegel",
          status: ok ? "ok" : "fehler",
          dauerMs: Date.now() - t0,
          detail: `maxPegel=${maxPegel.toFixed(3)} (Schwelle > 0.05)${pegelFehler ? ` · Fehler: ${pegelFehler}` : ""}`,
          messwerte: { maxPegel: Number(maxPegel.toFixed(4)) },
        });
      } catch (e) {
        schritte.push({
          name: "1. Gerätewahl & Mikrofon-Pegel",
          status: "fehler",
          dauerMs: Date.now() - t0,
          detail: e.message,
        });
      }
    }

    // 2. Diktat-Input (check local speech model first; never crash if model is missing in test vault)
    let modellDa = false;
    {
      const t0 = Date.now();
      try {
        const stand = await execAsync(`
          const done = arguments[arguments.length - 1];
          const inv = window.__TAURI_INTERNALS__?.invoke;
          if (!inv) return done({ ok: false, fehler: "Tauri invoke fehlt" });
          inv("sprache_stand").then((s) => done({ ok: true, stand: s }), (e) => done({ ok: false, fehler: String(e) }));
        `);
        modellDa = Boolean(stand?.ok && stand?.stand?.modell_da);
        if (!modellDa) {
          schritte.push({
            name: "2. Diktat-Input",
            status: "nicht_geprueft",
            dauerMs: Date.now() - t0,
            detail: "nicht geprüft: Modell fehlt",
          });
        } else {
          await oeffneAnsicht(exec, "Tutor", "tutor");
          const diktatStart = Date.now();
          const geklickt = await exec(`
            const k = document.querySelector('[data-testid="diktat-knopf"]');
            if (!k || k.disabled) return false;
            k.click();
            return true;
          `);
          if (!geklickt) throw new Error("Diktat-Knopf nicht aktiv");
          await pause(250);
          await spieleWavAb(opts.wavDiktat, opts.mikroBus);
          await pause(300);
          await exec("document.querySelector('[data-testid=\"diktat-knopf\"]')?.click();");
          await pause(1200);
          const text = await exec(`
            const feld = document.querySelector('textarea, input[type="text"]');
            const vorschau = document.querySelector('[data-testid="diktat-vorschau"]');
            return (feld?.value || vorschau?.textContent || "").trim();
          `);
          const dauerMs = Date.now() - diktatStart;
          if (!opts.espeak) {
            schritte.push({
              name: "2. Diktat-Input",
              status: "nicht_geprueft",
              dauerMs,
              detail: `nicht geprüft: espeak-ng fehlt (Fallback-WAV abgespielt, Text: "${text}")`,
            });
          } else {
            const match = pruefeDiktatText("Hallo Brainfog dies ist ein deutscher Sprachtest", text);
            schritte.push({
              name: "2. Diktat-Input",
              status: match.ok ? "ok" : "fehler",
              dauerMs,
              detail: `Text="${text}" (Treffer: ${match.treffer.join(", ") || "keine"})`,
              messwerte: { dauerMs, ...match },
            });
          }
        }
      } catch (e) {
        schritte.push({
          name: "2. Diktat-Input",
          status: "fehler",
          dauerMs: Date.now() - t0,
          detail: e.message,
        });
      }
    }

    // 3. Output & Live-Delays (capture monitor of brainfog_test_kopfhoerer + live-latenz.jsonl)
    {
      const t0 = Date.now();
      const rawPfad = path.join(opts.aus, "kopfhoerer-output.raw");
      try {
        await oeffneEinstellungenTutor(exec);
        const mitschnitt = starteMitschnitt(opts.kopfhoererMon, rawPfad);
        try {
          await pause(150);
          const testtonOk = await exec(`
            const k = document.querySelector('[data-testid="geraet-testton"]');
            if (!k || k.disabled) return false;
            k.scrollIntoView({ block: "center" });
            k.click();
            return true;
          `);
          if (!testtonOk) throw new Error("Testton-Knopf nicht gefunden/aktiv");
          await pause(1600);
        } finally {
          await mitschnitt.stopp();
        }

        const pcm = wertePcmAus(fs.readFileSync(rawPfad));
        const geraetFehler = await exec(
          "return document.querySelector('[data-testid=\"geraet-fehler\"]')?.textContent?.trim() || '';",
        );
        const ok = pcm.rms > 0 && pcm.ersterTonMs !== null;
        schritte.push({
          name: "3. Output & Live-Delays",
          status: ok ? "ok" : "fehler",
          dauerMs: Date.now() - t0,
          detail: `RMS=${pcm.rms}, Peak=${pcm.peak}, ersterTonMs=${pcm.ersterTonMs ?? "–"}${geraetFehler ? ` · Fehler: ${geraetFehler}` : ""}`,
          messwerte: { rms: pcm.rms, peak: pcm.peak, ersterTonMs: pcm.ersterTonMs, dauerMs: pcm.dauerMs },
        });
      } catch (e) {
        schritte.push({
          name: "3. Output & Live-Delays",
          status: "fehler",
          dauerMs: Date.now() - t0,
          detail: e.message,
        });
      }
    }

    // 4. Reinreden (Barge-In)
    {
      const t0 = Date.now();
      if (!modellDa) {
        schritte.push({
          name: "4. Reinreden (Barge-In)",
          status: "nicht_geprueft",
          dauerMs: Date.now() - t0,
          detail: "nicht geprüft: Live-Modus ohne lokales Modell/Verbindung im Test-Vault nicht aktiv",
        });
      } else {
        const rawPfad = path.join(opts.aus, "bargein-monitor.raw");
        try {
          await oeffneAnsicht(exec, "Tutor", "tutor");
          const liveGestartet = await exec(`
            const k = document.querySelector('[aria-label*="Live"], [data-testid="live-knopf"]');
            if (!k || k.disabled) return false;
            k.click();
            return true;
          `);
          if (!liveGestartet) {
            schritte.push({
              name: "4. Reinreden (Barge-In)",
              status: "nicht_geprueft",
              dauerMs: Date.now() - t0,
              detail: "nicht geprüft: Live-Knopf im Test-Vault nicht bereit",
            });
          } else {
            const mitschnitt = starteMitschnitt(opts.kopfhoererMon, rawPfad);
            try {
              await pause(1000);
              await spieleWavAb(opts.wavBargein, opts.mikroBus);
              await pause(1500);
            } finally {
              await mitschnitt.stopp();
            }
            await exec("document.querySelector('[aria-label*=\"Live\"], [data-testid=\"live-knopf\"]')?.click();").catch(() => {});

            const bi = werteBargeInAus(fs.readFileSync(rawPfad), { einspielMs: 1000 });
            const detail =
              bi.status === "ok"
                ? `rmsVorher=${bi.rmsVorher}, rmsNachher=${bi.rmsNachher}, abfallMs=${bi.abfallMs}`
                : bi.status === "fehler"
                  ? `Pegel nach Reinreden nicht abgefallen (rmsVorher=${bi.rmsVorher}, rmsNachher=${bi.rmsNachher})`
                  : `kein Tutor-Ton vor Reinreden messbar (rmsVorher=${bi.rmsVorher}, rmsNachher=${bi.rmsNachher})`;
            schritte.push({
              name: "4. Reinreden (Barge-In)",
              status: bi.status,
              dauerMs: Date.now() - t0,
              detail,
              messwerte: bi,
            });
          }
        } catch (e) {
          schritte.push({
            name: "4. Reinreden (Barge-In)",
            status: "fehler",
            dauerMs: Date.now() - t0,
            detail: e.message,
          });
        }
      }
    }
  } finally {
    await wdAnfrage(basis, "DELETE", `/session/${sid}`).catch(() => {});
  }

  const latenz = werteLiveLatenzAus(path.join(opts.datenDir, "live-latenz.jsonl"));
  const bericht = erstelleAudioBericht({
    schritte,
    latenz,
    espeakVerfuegbar: Boolean(opts.espeak),
    gestartet,
    beendet: new Date().toISOString(),
  });
  fs.mkdirSync(opts.aus, { recursive: true });
  fs.writeFileSync(path.join(opts.aus, "audio-bericht.json"), JSON.stringify(bericht, null, 2) + "\n");
  fs.writeFileSync(path.join(opts.aus, "audio-bericht.md"), formatiereAudioBerichtMd(bericht));
  console.log(JSON.stringify(bericht.zusammenfassung));
  if (!bericht.ok) process.exit(1);
}

function parseFlag(args, name, standard = undefined) {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : standard;
}

async function main() {
  const [befehl, ...rest] = process.argv.slice(2);
  switch (befehl) {
    case "wav": {
      const ziel = rest[0];
      if (!ziel) throw new Error("wav benötigt <ziel.wav>");
      const dauerSek = Number(parseFlag(rest, "dauer", 1.5));
      const frequenzHz = Number(parseFlag(rest, "freq", 220));
      console.log(JSON.stringify(erzeugeSprachWav(ziel, { dauerSek, frequenzHz })));
      break;
    }
    case "pcm": {
      const datei = rest[0];
      if (!datei) throw new Error("pcm benötigt <datei.raw|wav>");
      const abtastrate = Number(parseFlag(rest, "rate", STANDARD_RATE));
      const res = wertePcmAus(fs.readFileSync(datei), { abtastrate });
      console.log(JSON.stringify({ ...res, fenster: undefined, fensterAnzahl: res.fenster.length }));
      break;
    }
    case "barge-in": {
      const datei = rest[0];
      if (!datei) throw new Error("barge-in benötigt <datei.raw|wav>");
      const einspielMs = Number(parseFlag(rest, "einspiel-ms", 1000));
      const abtastrate = Number(parseFlag(rest, "rate", STANDARD_RATE));
      console.log(JSON.stringify(werteBargeInAus(fs.readFileSync(datei), { einspielMs, abtastrate })));
      break;
    }
    case "latenz": {
      const datei = rest[0];
      if (!datei) throw new Error("latenz benötigt <live-latenz.jsonl>");
      console.log(JSON.stringify(werteLiveLatenzAus(datei)));
      break;
    }
    case "bericht": {
      const aus = parseFlag(rest, "aus");
      const daten = parseFlag(rest, "daten");
      if (!aus || !daten) throw new Error("bericht benötigt --aus <ordner> --daten <json-datei>");
      const roh = JSON.parse(fs.readFileSync(daten, "utf8"));
      const b = erstelleAudioBericht(roh);
      fs.mkdirSync(aus, { recursive: true });
      fs.writeFileSync(path.join(aus, "audio-bericht.json"), JSON.stringify(b, null, 2) + "\n");
      fs.writeFileSync(path.join(aus, "audio-bericht.md"), formatiereAudioBerichtMd(b));
      console.log(JSON.stringify(b.zusammenfassung));
      break;
    }
    case "lauf": {
      await fuehreLaufAus({
        port: Number(parseFlag(rest, "port", 4444)),
        app: parseFlag(rest, "app"),
        vault: parseFlag(rest, "vault", ""),
        aus: parseFlag(rest, "aus"),
        mikroBus: parseFlag(rest, "mikro-bus", "brainfog_test_mikro_bus"),
        kopfhoererMon: parseFlag(rest, "kopfhoerer-mon", "brainfog_test_kopfhoerer.monitor"),
        datenDir: parseFlag(rest, "daten-dir"),
        wavDiktat: parseFlag(rest, "wav-diktat"),
        wavBargein: parseFlag(rest, "wav-bargein"),
        espeak: parseFlag(rest, "espeak", "0") === "1",
      });
      break;
    }
    default:
      console.log("Aufruf: node scripts/audio-auswerten.mjs <wav|pcm|barge-in|latenz|bericht|lauf> [...]");
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((e) => {
    console.error(`audio-auswerten Fehler: ${e.message}`);
    process.exit(1);
  });
}

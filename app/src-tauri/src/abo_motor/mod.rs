//! The free tutor on the Claude subscription (feature `abo-motor`): each question starts the local
//! `claude` CLI once, non-interactively. The CLI brings only the tool loop. It is the same tutor as
//! on an API key (0.6, T1): the same system text from the skills, the same tools (`lern-mcp --rolle
//! tutor` offers the catalog of `lern_core::skills` and nothing of the bridge), and the conversation
//! comes from the log of the chat, not from a session of the CLI, so a chat goes on over whichever
//! connection is set. A published build leaves the feature out and this file with it.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, ExitStatus, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use lern_core::bretter::arten;
use lern_core::bretter::begleit::Begleit;
use lern_core::bretter::fachgrenze::Fachgrenze;
use lern_core::dialog::{Bitte, Wahl};
use lern_core::korrektur::Foto;
use lern_core::modellmeldung::melde;
use lern_core::skills;
use lern_core::Vault;
use lern_ki_http::{
    anfrage_aus, gespraech, Anfrage, Antwort as ApiAntwort, Austausch, HttpFehler, PanelStand,
    StopGrund, Transport, Werkzeugaufruf, FREI_MAX_TOKENS, FREI_OHNE_ANTWORT, FREI_ZU_LANG,
    LEHR_MAX_TOKENS, LEHR_MODELL,
};
use serde_json::{json, Value};
use tauri::ipc::Channel;
use tauri::Manager;

use crate::tutor::{TutorState, TutorStueck};
use crate::tutor_frei::{gemessen, merke_mit_aufruf, FreiErgebnis, ABGEBROCHEN};

mod strom;
#[cfg(all(test, unix))]
mod tests;

use strom::Strom;

const NICHT_GEFUNDEN: &str = "Claude Code (`claude`) ist auf diesem Rechner nicht zu finden. Installier es oder stell unter Einstellungen › Verbindungen auf den API-Schlüssel um.";
const NICHT_ANGEMELDET: &str = "Claude Code ist nicht angemeldet. Starte einmal `claude` im Terminal und melde dich mit /login an.";
const LIMIT: &str = "Das Limit des Claude-Abos ist erreicht.";
const OHNE_LERN_MCP: &str = "`lern-mcp` ist nicht zu finden; ohne die Brücke hat der Tutor keine Werkzeuge. Siehe Einstellungen › MCP.";
const MCP_KAPUTT: &str = "Claude Code konnte `lern-mcp` nicht starten. Siehe Einstellungen › MCP.";

/// How long `claude` may say nothing before it counts as hung. Generous: a tool call is silent too.
const STILLE: Duration = Duration::from_secs(10 * 60);

/// How long `claude` may take to exit on its own after its output ended, before its group is ended.
const ENDE: Duration = Duration::from_secs(5);

/// What would make `claude` bill the API or reach another provider instead of the subscription.
/// The subscription tutor shows 0 $ and has no budget lock, so none of these may reach it. Names
/// from the CLI 2.1.322; its login (`CLAUDE_CODE_OAUTH_*`) and the model defaults stay.
const FREMDE_ABRECHNUNG: &[&str] = &[
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
    "ANTHROPIC_BASE_URL",
    "ANTHROPIC_API_HOST",
    "ANTHROPIC_UNIX_SOCKET",
    "CLAUDE_CODE_API_KEY_FILE_DESCRIPTOR",
    "CLAUDE_CODE_USE_BEDROCK",
    "CLAUDE_CODE_USE_VERTEX",
    "CLAUDE_CODE_USE_FOUNDRY",
    "CLAUDE_CODE_USE_GATEWAY",
    "CLAUDE_CODE_USE_MANTLE",
    "CLAUDE_CODE_USE_ANTHROPIC_AWS",
    "CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD",
    "AWS_BEARER_TOKEN_BEDROCK",
    "ANTHROPIC_BEDROCK_BASE_URL",
    "ANTHROPIC_BEDROCK_MANTLE_BASE_URL",
    "ANTHROPIC_VERTEX_BASE_URL",
    "ANTHROPIC_FOUNDRY_API_KEY",
    "ANTHROPIC_FOUNDRY_AUTH_TOKEN",
    "ANTHROPIC_FOUNDRY_BASE_URL",
    "ANTHROPIC_AWS_API_KEY",
    "ANTHROPIC_AWS_BASE_URL",
    "ANTHROPIC_GOOGLE_CLOUD_BASE_URL",
];

fn claude_namen(windows: bool) -> &'static [&'static str] {
    if windows {
        &["claude.exe", "claude.cmd", "claude"]
    } else {
        &["claude"]
    }
}

fn claude_kandidaten(home: Option<&Path>, appdata: Option<&Path>, windows: bool) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let namen = claude_namen(windows);
    if let Some(h) = home {
        for ordner in [".local/bin", ".claude/local"] {
            for name in namen {
                out.push(h.join(ordner).join(name));
            }
        }
    }
    if windows {
        if let Some(a) = appdata {
            for name in ["claude.cmd", "claude.exe"] {
                out.push(a.join("npm").join(name));
            }
        }
    }
    out
}

/// `claude` from `PATH`, else from where its installer puts it: started from the desktop menu the
/// app gets the session's `PATH`, which lacks `~/.local/bin` (0.6.1), and on Windows `npm` puts
/// `claude.cmd` under `%APPDATA%\npm`.
fn claude_programm_fuer(
    path: Option<&std::ffi::OsStr>,
    home: Option<&Path>,
    appdata: Option<&Path>,
    windows: bool,
) -> PathBuf {
    let namen = claude_namen(windows);
    let im_path = path.and_then(|p| {
        std::env::split_paths(p)
            .find_map(|d| namen.iter().map(|n| d.join(n)).find(|pfad| pfad.is_file()))
    });
    if let Some(treffer) = im_path {
        // On Windows `.cmd` shims need the resolved path so `CreateProcessW` finds them.
        return if windows { treffer } else { "claude".into() };
    }
    claude_kandidaten(home, appdata, windows)
        .into_iter()
        .find(|p| p.is_file())
        .unwrap_or_else(|| "claude".into())
}

#[cfg(test)]
fn claude_programm(path: Option<&std::ffi::OsStr>, home: Option<&Path>) -> PathBuf {
    claude_programm_fuer(path, home, None, cfg!(windows))
}

/// `claude` with the app's environment minus [`FREMDE_ABRECHNUNG`], without a console window.
fn claude() -> Command {
    let home = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from);
    let appdata = cfg!(windows)
        .then(|| std::env::var_os("APPDATA").map(PathBuf::from))
        .flatten();
    let mut c = Command::new(claude_programm_fuer(
        std::env::var_os("PATH").as_deref(),
        home.as_deref(),
        appdata.as_deref(),
        cfg!(windows),
    ));
    for v in FREMDE_ABRECHNUNG {
        c.env_remove(v);
    }
    lern_core::sync::ohne_konsole(&mut c);
    c
}

/// Mitspielen (0.8, N3): without it the API holds back each parameter of a tool call until it is
/// generated whole (`block`, then all `elemente`), so a new block could only play once complete.
/// With it the CLI sets `eager_input_streaming` on every tool.
const FEIN_STREAMEN: &str = "CLAUDE_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING";

/// The CLI for a question of the free tutor, whose `brett_block` plays while it is written.
fn frei_befehl() -> Command {
    let mut c = claude();
    c.env(FEIN_STREAMEN, "1");
    c
}

/// How the CLI names the bridge; its tools are then `mcp__lern__…`.
const SERVER: &str = "lern";

#[derive(Debug, Default)]
pub struct AboState {
    /// Running children keyed by monotonic run ID, with a flag whether `beenden` was already called.
    kinder: Mutex<HashMap<u64, (Child, bool)>>,
    naechste_id: AtomicU64,
    /// Monotonic counter incremented by `abbrechen()`. Runs snapshot this on start so earlier
    /// cancels do not abort new runs while `abbrechen()` stops every currently running child.
    abbruch_gen: AtomicU64,
}

impl AboState {
    /// Ends all running `claude` processes for real, with everything they started.
    /// Repeated clicks are idempotent so `taskkill` on Windows is never serialized behind earlier clicks.
    pub fn abbrechen(&self) {
        self.abbruch_gen.fetch_add(1, Ordering::SeqCst);
        for (k, beendet) in self
            .kinder
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .values_mut()
        {
            if !*beendet {
                *beendet = true;
                beenden(k);
            }
        }
    }

    fn abbruch_stand(&self) -> u64 {
        self.abbruch_gen.load(Ordering::SeqCst)
    }

    fn abgebrochen_seit(&self, basis: u64) -> bool {
        self.abbruch_gen.load(Ordering::SeqCst) != basis
    }

    fn registriere(&self, kind: Child) -> u64 {
        let id = self.naechste_id.fetch_add(1, Ordering::SeqCst) + 1;
        self.kinder
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(id, (kind, false));
        id
    }

    fn entferne(&self, id: u64) -> Option<(Child, bool)> {
        self.kinder
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&id)
    }

    fn beende_lauf(&self, id: u64) {
        if let Some((k, beendet)) = self
            .kinder
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get_mut(&id)
        {
            if !*beendet {
                *beendet = true;
                beenden(k);
            }
        }
    }
}

/// Ensures a registered child is always removed, terminated and reaped even on early return or panic.
struct LaufGuard<'a> {
    zustand: &'a AboState,
    id: u64,
}

impl Drop for LaufGuard<'_> {
    fn drop(&mut self) {
        if let Some((mut k, beendet)) = self.zustand.entferne(self.id) {
            if !beendet {
                beenden(&mut k);
            }
            let _ = k.wait();
        }
    }
}

#[cfg(unix)]
fn gueltige_gruppe(pid: u32) -> Option<i32> {
    i32::try_from(pid).ok().filter(|&g| g > 1)
}

/// A child of `claude` holding its pipes would keep the read waiting, so the whole group goes.
fn beenden(k: &mut Child) {
    #[cfg(unix)]
    if let Some(gruppe) = gueltige_gruppe(k.id()) {
        // SAFETY: a plain signal to the group `lauf` made for this child, not yet reaped.
        unsafe {
            libc::kill(-gruppe, libc::SIGKILL);
        }
    }
    // Windows has no process groups: `taskkill /T` takes the children (`lern-mcp`) along.
    // 0x08000000 = CREATE_NO_WINDOW, else a console flashes up.
    #[cfg(windows)]
    let _ = std::os::windows::process::CommandExt::creation_flags(
        Command::new("taskkill").args(["/T", "/F", "/PID", &k.id().to_string()]),
        0x0800_0000,
    )
    .output();
    let _ = k.kill();
}

/// Only `lern-mcp` on the open vault, as the tutor: the tools and the view of the tutor with an API
/// key (`docs/format/tutor-werkzeuge.md`), nothing of the bridge.
/// The kind and how exact his question `auftrag` asks for ([`arten::aus_auftrag`],
/// [`arten::genauigkeit_aus_auftrag`]) are held by the role for the first block.
#[allow(clippy::too_many_arguments)]
pub fn mcp_konfig(
    lern_mcp: &Path,
    vault: &Path,
    auftrag: &str,
    seit_ms: Option<i64>,
    ohne_buehne: bool,
    kein_zeige_pdf: bool,
    begleit: Option<&Begleit>,
    offene_datei: Option<&str>,
    grenze: &Fachgrenze,
    wahl: &[skills::Skill],
) -> String {
    let mut args: Vec<String> = vec![
        "--vault".into(),
        vault.to_string_lossy().into(),
        "--rolle".into(),
        "tutor".into(),
    ];
    if let Some(e) = arten::aus_auftrag(auftrag) {
        args.extend(["--art".into(), e.key.into()]);
    }
    if let Some(g) = arten::genauigkeit_aus_auftrag(auftrag) {
        let key = serde_json::to_value(g).unwrap_or_default();
        args.extend([
            "--genauigkeit".into(),
            key.as_str().unwrap_or_default().into(),
        ]);
    }
    if let Some(ms) = seit_ms {
        args.extend(["--seit".into(), ms.to_string()]);
    }
    if ohne_buehne {
        args.push("--ohne-buehne".into());
    } else if kein_zeige_pdf {
        args.push("--kein-zeige-pdf".into());
    }
    if let Some(b) = begleit {
        args.extend([
            "--begleit".into(),
            serde_json::to_string(b).unwrap_or_default(),
        ]);
    }
    if let Some(d) = offene_datei.map(str::trim).filter(|s| !s.is_empty()) {
        args.extend(["--offene-datei".into(), d.into()]);
    }
    if let Some(c) = &grenze.aktiv {
        args.push(format!("--cortex={c}"));
        args.extend(
            grenze
                .erlaubt
                .iter()
                .map(|e| format!("--cortex-erlaubt={e}")),
        );
        if grenze.streng {
            args.push("--cortex-streng".into());
        }
    }
    for s in wahl {
        args.extend(["--skill".into(), s.name.to_string()]);
    }
    json!({"mcpServers": {SERVER: {
        "command": lern_mcp.to_string_lossy(),
        "args": args,
    }}})
    .to_string()
}

/// Holds a temporary file passed to `claude` by path (`--system-prompt-file`, `--mcp-config`)
/// instead of a large inline CLI argument (Windows limits: 8,191 chars for `cmd.exe`,
/// 32,767 chars for `CreateProcessW`, os error 206).
pub(crate) struct TempDatei(PathBuf);

impl TempDatei {
    pub(crate) fn schreiben(art: &str, endung: &str, inhalt: &str) -> std::io::Result<Self> {
        let pfad =
            std::env::temp_dir().join(format!("brainfog-{art}-{}.{endung}", lern_core::Id::new()));
        let mut opts = std::fs::OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut file = opts.open(&pfad)?;
        let datei = Self(pfad);
        file.write_all(inhalt.as_bytes())?;
        file.flush()?;
        Ok(datei)
    }

    pub(crate) fn pfad(&self) -> &Path {
        &self.0
    }
}

impl Drop for TempDatei {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

/// Temporary files for one free/exercise CLI run; both are removed when dropped.
pub(crate) struct CliDateien {
    #[cfg_attr(not(test), allow(dead_code))]
    pub(crate) system: TempDatei,
    // Held for its `Drop` guard so the temp file stays alive while `claude` runs.
    #[allow(dead_code)]
    pub(crate) mcp: TempDatei,
}

/// The whole call except the conversation, which goes in on stdin: a question starting with `-` must
/// never read as a switch. `aufwand` is the effort of the tutor window, as on the API (0.7, K8).
pub fn argumente(
    modell: &str,
    aufwand: &str,
    mcp_datei: &Path,
    system_datei: &Path,
) -> Vec<String> {
    let system_pfad = system_datei.to_string_lossy();
    let mcp_pfad = mcp_datei.to_string_lossy();
    [
        "-p",
        "--output-format",
        "stream-json",
        "--verbose",
        "--include-partial-messages",
        "--model",
        modell,
        "--effort",
        aufwand,
        "--system-prompt-file",
        &system_pfad,
        "--mcp-config",
        &mcp_pfad,
        "--strict-mcp-config",
        // No built-in tool: no shell, no files, no web. The bridge is all it has.
        "--tools",
        "",
        "--allowedTools",
        "mcp__lern",
        // Whatever is not allowed above is refused, nobody is asked.
        "--permission-mode",
        "dontAsk",
        // No settings, hooks or CLAUDE.md, neither the user's nor any above the working folder.
        "--setting-sources",
        "",
        "--disable-slash-commands",
        // The chat is in the log of the vault; a session of the CLI would be a second memory.
        "--no-session-persistence",
    ]
    .map(String::from)
    .into()
}

/// One question as the CLI gets it: the arguments, and the conversation for stdin. System text and
/// history are those of the tutor with an API key (`frei_zug`); only the tools reach the model
/// another way, through `mcp`.
#[cfg(test)]
#[allow(clippy::too_many_arguments)]
pub(crate) fn vorbereitet(
    modell: &str,
    aufwand: &str,
    mcp: &str,
    wahl: &[skills::Skill],
    kontext: &str,
    nutzer: &skills::NutzerGedaechtnis,
    redemenge: &str,
    verlauf: &[Austausch],
    frage: &str,
    bilder: &[Foto],
) -> std::io::Result<(Vec<String>, String, CliDateien)> {
    vorbereitet_mit_zusatz(
        modell, aufwand, mcp, wahl, kontext, nutzer, redemenge, "", "", None, verlauf, frage,
        bilder,
    )
}

/// Like [`vorbereitet`], placing stable script context (`system_skript_kontext`) and deterministic
/// guardrails (`system_zusatz`) into the cached `--system-prompt-file` while placing per-turn view
/// context (`kontext`) and `# Didaktik-Regie` (`didaktik`) into the current user turn on stdin so
/// `--system-prompt-file` stays byte-identical across turns for prompt caching.
#[cfg(test)]
#[allow(clippy::too_many_arguments)]
pub(crate) fn vorbereitet_mit_zusatz(
    modell: &str,
    aufwand: &str,
    mcp: &str,
    wahl: &[skills::Skill],
    kontext: &str,
    nutzer: &skills::NutzerGedaechtnis,
    redemenge: &str,
    system_skript_kontext: &str,
    system_zusatz: &str,
    didaktik: Option<&lern_core::didaktik_policy::DidaktikState>,
    verlauf: &[Austausch],
    frage: &str,
    bilder: &[Foto],
) -> std::io::Result<(Vec<String>, String, CliDateien)> {
    let (args, eingabe, dateien, _, _, _) = vorbereitet_mit_bericht(
        modell,
        aufwand,
        mcp,
        wahl,
        false,
        false,
        kontext,
        nutzer,
        redemenge,
        system_skript_kontext,
        system_zusatz,
        didaktik,
        verlauf,
        frage,
        bilder,
        "",
    )?;
    Ok((args, eingabe, dateien))
}

/// Builds the CLI history slice, per-exchange hashes and G5 candidates for the subscription path.
/// Synthetic `datei_austausch` stays out of G5 (it is accounted in G4), but its hash is appended
/// to `verlauf_hashes` so `vergleiche_prompt_cache` mirrors `praefix_balken[Verlauf]` 1:1.
fn abo_verlauf_mit_datei(
    mut verlauf: Vec<Austausch>,
    datei_austausch: Option<Austausch>,
) -> (
    Vec<Austausch>,
    Vec<String>,
    Vec<lern_core::assembler_abgleich::KandidatEintrag>,
) {
    let (mut verlauf_hashes, verlauf_kand) =
        lern_core::assembler_abgleich::baue_verlauf_buchhaltung(
            verlauf
                .iter()
                .map(|a| (a.frage.as_str(), a.antwort.as_str())),
        );
    if let Some(d) = datei_austausch {
        if !d.frage.trim().is_empty() {
            let komb = format!("{}\0{}", d.frage, d.antwort);
            verlauf_hashes.push(lern_core::assembler_abgleich::sha256_hex(komb.as_bytes()));
        }
        verlauf.push(d);
    }
    (verlauf, verlauf_hashes, verlauf_kand)
}

/// Defensive turn cap for the Claude subscription CLI on conversation turns (Karte 3357):
/// keeps tool loops bounded while preparation and background builds stay uncapped.
pub(crate) const ABO_GESPRAECH_MAX_TURNS: u32 = 4;

pub(crate) fn max_turns_fuer(zweck: crate::tutor_frei::Zweck) -> Option<u32> {
    match zweck {
        crate::tutor_frei::Zweck::Gespraech => Some(ABO_GESPRAECH_MAX_TURNS),
        crate::tutor_frei::Zweck::Vorbereiten | crate::tutor_frei::Zweck::Bauen => None,
    }
}

#[cfg(test)]
#[allow(clippy::too_many_arguments, clippy::type_complexity)]
fn vorbereitet_mit_bericht(
    modell: &str,
    aufwand: &str,
    mcp: &str,
    wahl: &[skills::Skill],
    ohne_buehne: bool,
    kein_zeige_pdf: bool,
    kontext: &str,
    nutzer: &skills::NutzerGedaechtnis,
    redemenge: &str,
    system_skript_kontext: &str,
    system_zusatz: &str,
    didaktik: Option<&lern_core::didaktik_policy::DidaktikState>,
    verlauf: &[Austausch],
    frage: &str,
    bilder: &[Foto],
    skript_text: &str,
) -> std::io::Result<(
    Vec<String>,
    String,
    CliDateien,
    Vec<lern_core::assembler_abgleich::KandidatEintrag>,
    Vec<lern_core::assembler_abgleich::SteuerungsVerdict>,
    Vec<lern_core::assembler_abgleich::PraefixAbschnitt>,
)> {
    vorbereitet_innen(
        modell,
        aufwand,
        mcp,
        wahl,
        ohne_buehne,
        kein_zeige_pdf,
        kontext,
        "",
        nutzer,
        redemenge,
        system_skript_kontext,
        system_zusatz,
        didaktik,
        verlauf,
        frage,
        bilder,
        skript_text,
        None,
    )
}

#[allow(clippy::too_many_arguments, clippy::type_complexity)]
fn vorbereitet_innen(
    modell: &str,
    aufwand: &str,
    mcp: &str,
    wahl: &[skills::Skill],
    ohne_buehne: bool,
    kein_zeige_pdf: bool,
    kontext: &str,
    kontext_treffer: &str,
    nutzer: &skills::NutzerGedaechtnis,
    redemenge: &str,
    system_skript_kontext: &str,
    system_zusatz: &str,
    didaktik: Option<&lern_core::didaktik_policy::DidaktikState>,
    verlauf: &[Austausch],
    frage: &str,
    bilder: &[Foto],
    skript_text: &str,
    max_turns: Option<u32>,
) -> std::io::Result<(
    Vec<String>,
    String,
    CliDateien,
    Vec<lern_core::assembler_abgleich::KandidatEintrag>,
    Vec<lern_core::assembler_abgleich::SteuerungsVerdict>,
    Vec<lern_core::assembler_abgleich::PraefixAbschnitt>,
)> {
    use lern_core::assembler_abgleich::{
        baue_praefix_balken, schaetze_prompt_tokens, GedaechtnisId, KandidatEintrag, KandidatStatus,
    };

    let (mut system, mut kandidaten, verdicts) =
        skills::system_text_schichten_mit_bericht(wahl, "", nutzer);
    if !redemenge.is_empty() {
        kandidaten.push(KandidatEintrag {
            gedaechtnis: GedaechtnisId::G3,
            quelle: "redemenge".into(),
            titel: "Redemenge-Stil".into(),
            status: KandidatStatus::Geladen,
            tokens: schaetze_prompt_tokens(redemenge.len()),
            grund: None,
            detail: None,
        });
        system.push_str(redemenge);
    }
    let skript_kontext = system_skript_kontext.trim();
    if !skript_kontext.is_empty() {
        if !system.is_empty() && !system.ends_with("\n\n") {
            system.push_str(if system.ends_with('\n') { "\n" } else { "\n\n" });
        }
        system.push_str(skript_kontext);
    }
    if !system_zusatz.is_empty() {
        system.push_str(system_zusatz);
    }
    let mut frage_voll = frage.trim().to_string();
    if !kontext.trim().is_empty() {
        frage_voll.push_str(skills::ANSICHT_KOPF);
        frage_voll.push_str(&lern_core::dialog::datenblock("ansicht", kontext.trim()));
    }
    // Pre-retrieval hits go exclusively into the volatile user turn on stdin, never into
    // `--system-prompt-file`, so the cached system prefix stays byte-identical across turns.
    if !kontext_treffer.trim().is_empty() {
        if !frage_voll.is_empty() {
            frage_voll.push_str("\n\n");
        }
        frage_voll.push_str(kontext_treffer.trim());
    }
    if let Some(d) = didaktik {
        let regie = d.system_regie();
        if !regie.trim().is_empty() {
            kandidaten.push(KandidatEintrag {
                gedaechtnis: GedaechtnisId::G5,
                quelle: "didaktik_policy".into(),
                titel: format!("Phase {}/5 ({})", d.phase.nummer(), d.phase.name()),
                status: KandidatStatus::Geladen,
                tokens: schaetze_prompt_tokens(regie.len()),
                grund: None,
                detail: None,
            });
            if !frage_voll.is_empty() {
                frage_voll.push_str("\n\n");
            }
            frage_voll.push_str(&regie);
        }
    }
    let nachrichten = gespraech(verlauf, &frage_voll);
    let verlauf_len = nachrichten.len().saturating_sub(1);
    let verlauf_bytes = lern_core::assembler_abgleich::serialisiere_nachrichten_fuer_praefix(
        &nachrichten[..verlauf_len],
    );
    let aktueller_zug_bytes = nachrichten
        .get(verlauf_len)
        .map(|n| {
            lern_core::assembler_abgleich::serialisiere_nachrichten_fuer_praefix(
                std::slice::from_ref(n),
            )
        })
        .unwrap_or_default();
    // Hash the exact filtered & sorted MCP tutor tool definitions (`lern-mcp --rolle tutor`)
    // rather than volatile `mcp_konfig` CLI flags (e.g. `--seit`), so identical tool sets stay
    // cache-stable while `--ohne-buehne` / `--kein-zeige-pdf` changes surface as `Tools` breaks.
    let werkzeuge_defs: Vec<_> = lern_mcp::tutor::mcp_rolle_werkzeuge(
        &lern_core::profil::TUTOR,
        wahl,
        ohne_buehne,
        kein_zeige_pdf,
    )
    .into_iter()
    .map(|w| w.def())
    .collect();
    let tools_bytes =
        lern_core::assembler_abgleich::serialisiere_werkzeuge_fuer_praefix(&werkzeuge_defs);
    let praefix_balken = baue_praefix_balken(
        &tools_bytes,
        system.as_bytes(),
        skript_text.as_bytes(),
        &verlauf_bytes,
        &aktueller_zug_bytes,
    );
    let anfrage = anfrage_aus(&Bitte {
        system,
        nachrichten,
        werkzeuge: Vec::new(),
        wahl: Wahl::Auto,
    });
    let system = TempDatei::schreiben("system", "txt", &anfrage.system)?;
    let mcp = TempDatei::schreiben("mcp", "json", mcp)?;
    let mut args = argumente(modell, aufwand, mcp.pfad(), system.pfad());
    if let Some(turns) = max_turns {
        args.extend(["--max-turns".into(), turns.to_string()]);
    }
    let text = abschrift(&anfrage);
    let eingabe = if bilder.is_empty() {
        text
    } else {
        args.extend(["--input-format".into(), "stream-json".into()]);
        let mut content = vec![json!({"type": "text", "text": text})];
        for f in bilder {
            content.push(json!({
                "type": "image",
                "source": {"type": "base64", "media_type": f.medientyp, "data": f.daten}
            }));
        }
        format!(
            "{}\n",
            json!({
                "type": "user",
                "message": {
                    "role": "user",
                    "content": content
                }
            })
        )
    };
    Ok((
        args,
        eingabe,
        CliDateien { system, mcp },
        kandidaten,
        verdicts,
        praefix_balken,
    ))
}

/// An answer without a word would look finished with nothing on the screen, as with an API key.
/// A write and no word is an answer too (a block on the whiteboard needs no sentence).
fn nie_leer(mut a: Antwort, stueck: &mut dyn FnMut(&str)) -> Antwort {
    if a.zu_lang {
        // The same hint and separator as with an API key (`frei_zug`).
        let trenner = if a.text.trim().is_empty() { "" } else { "\n\n" };
        for t in [trenner, FREI_ZU_LANG] {
            a.text.push_str(t);
            stueck(t);
        }
    } else if a.text.trim().is_empty() && !a.geschrieben && !a.unterdrueckt {
        a.text = FREI_OHNE_ANTWORT.to_string();
        stueck(FREI_OHNE_ANTWORT);
    }
    a
}

/// A finished run.
#[derive(Debug, PartialEq, Eq)]
pub struct Antwort {
    pub text: String,
    /// What `--json-schema` asked for, from the `result` line.
    pub strukturiert: Option<Value>,
    /// The tutor called a writing tool in this run.
    // shortcut: the stream does not say whether the write went through; read the tool result
    // lines if a refused block must count as nothing.
    pub geschrieben: bool,
    /// A redundant follow-up or `WEITER_BLOCK` meta wrap-up was suppressed in this run (AT2505).
    pub unterdrueckt: bool,
    /// The CLI gave up because the answer hit its output limit; `text` is what came until then.
    pub zu_lang: bool,
    /// When the tutor's first word came (0.8, S1).
    pub erstes_wort: Option<Instant>,
    /// Calls of the model that ended on a tool call (0.8, S1).
    pub werkzeug_runden: u32,
    /// Its tool calls in the order they came (0.8, N3).
    pub aufrufe: Vec<Aufruf>,
    /// The model the CLI reported for the run (MA1); `None` when it named none.
    pub modell: Option<String>,
    /// Prompt-cache read tokens reported in the CLI `result` usage (#2342).
    pub cache_treffer: Option<u64>,
    /// Thinking/reasoning tokens reported in the CLI `result` usage (#2342).
    pub thinking_tokens: Option<u64>,
    /// Input tokens (including prompt-cache read/write) reported in CLI `result` usage (#3103).
    pub tokens_ein: u64,
    /// Output tokens reported in CLI `result` usage (#3103).
    pub tokens_aus: u64,
    /// Skills fetched via `faehigkeit_holen` in this run (PA3/PA6), to persist for follow-up turns.
    pub geholt: Vec<String>,
}

/// One tool call of a run as it came (0.8, N3).
#[derive(Debug, PartialEq, Eq)]
pub struct Aufruf {
    pub werkzeug: String,
    pub start: Instant,
    pub fertig: Option<Instant>,
    /// When each step of a `brett_block` went to the app before the call was complete.
    pub vorab: Vec<Instant>,
    pub abgelehnt: bool,
}

/// The calls in ms from `beginn`, as the chat logs them.
pub fn aufrufzeiten(beginn: Instant, aufrufe: &[Aufruf]) -> Vec<lern_core::gefuehrt::Aufrufzeit> {
    let ms = |t: Instant| u32::try_from((t - beginn).as_millis()).unwrap_or(u32::MAX);
    aufrufe
        .iter()
        .map(|a| lern_core::gefuehrt::Aufrufzeit {
            werkzeug: a.werkzeug.clone(),
            start_ms: ms(a.start),
            fertig_ms: a.fertig.map(ms),
            vorab_ms: a.vorab.iter().copied().map(ms).collect(),
            abgelehnt: a.abgelehnt,
        })
        .collect()
}

fn kurz(t: &str) -> String {
    t.trim().chars().take(300).collect()
}

/// One calm sentence for what the CLI said when it failed.
fn einordnen(meldung: &str) -> String {
    let k = meldung.to_lowercase();
    if k.contains("not logged in") || k.contains("/login") || k.contains("invalid api key") {
        NICHT_ANGEMELDET.into()
    } else if k.contains("limit") {
        format!("{LIMIT} ({})", kurz(meldung))
    } else {
        format!("Claude Code hat abgebrochen: {}", kurz(meldung))
    }
}

fn ohne_ergebnis(status: Option<ExitStatus>, fehlerzeile: Option<String>) -> String {
    match fehlerzeile.filter(|z| !z.trim().is_empty()) {
        Some(z) => einordnen(&z),
        None => match status.and_then(|s| s.code()) {
            Some(c) => format!("Claude Code hat ohne Antwort aufgehört (Code {c})."),
            None => "Claude Code hat ohne Antwort aufgehört.".into(),
        },
    }
}

/// What `claude auth status` says, as "Verbindung testen" shows it. Signed in through an API key
/// or a cloud provider is no subscription: the tutor here bills nothing and has no budget lock.
fn anmeldung_aus(ausgabe: &[u8]) -> Result<String, String> {
    let v: Value = serde_json::from_slice(ausgabe).map_err(|_| NICHT_ANGEMELDET.to_string())?;
    if v["loggedIn"] != true {
        return Err(NICHT_ANGEMELDET.into());
    }
    if v["authMethod"] != "claude.ai" {
        return Err(format!(
            "Claude Code ist angemeldet, aber nicht mit einem Claude-Abo ({}). Melde dich im Terminal mit `claude` und /login über claude.ai an.",
            kurz(v["authMethod"].as_str().unwrap_or("unbekannt"))
        ));
    }
    Ok(match v["subscriptionType"].as_str() {
        Some(abo) => format!("Angemeldet mit dem Claude-Abo ({}).", kurz(abo)),
        None => "Angemeldet mit dem Claude-Abo.".into(),
    })
}

/// Asks `befehl` (the CLI) whether it is signed in. Local and free: no model is called.
pub fn anmeldung(mut befehl: Command) -> Result<String, String> {
    let aus = befehl
        .args(["auth", "status", "--json"])
        .stdin(Stdio::null())
        .output()
        .map_err(|e| match e.kind() {
            std::io::ErrorKind::NotFound => NICHT_GEFUNDEN.to_string(),
            _ => format!("Claude Code ließ sich nicht starten ({e})."),
        })?;
    // Not signed in, it still writes its JSON and leaves with an error code.
    anmeldung_aus(&aus.stdout)
}

/// Whether the subscription tutor would work now: signed in, and the bridge is there.
pub fn testen(daten: &Path) -> Result<String, String> {
    let ok = anmeldung(claude())?;
    crate::bruecke::programm_pfad(Some(daten)).ok_or(OHNE_LERN_MCP)?;
    Ok(ok)
}

/// For the state in the settings on every start; the sign-in of the CLI outlives the app.
pub fn angemeldet() -> bool {
    anmeldung(claude()).is_ok()
}

/// Runs one prepared `claude` call to its end: the question on stdin, the answer streamed into
/// `stueck`. Ends it after `stille` without a line. The test boundary: tests hand in a script, never
/// the real CLI.
#[cfg(test)]
pub fn lauf(
    befehl: Command,
    eingabe: &str,
    zustand: &AboState,
    stille: Duration,
    stueck: &mut dyn FnMut(&str),
) -> Result<Antwort, String> {
    lauf_mit(
        befehl,
        eingabe,
        zustand,
        stille,
        None,
        stueck,
        &mut |_, _| false,
    )
}

#[derive(Debug, Default)]
struct WiederholungRef {
    vorher_antwort: String,
    formel_referenz: String,
}

/// [`lauf`], and `vorab` gets what of a block being written can play already (0.8, S5); it says
/// whether the app got it.
#[cfg(test)]
pub fn lauf_mit(
    befehl: Command,
    eingabe: &str,
    zustand: &AboState,
    stille: Duration,
    ansage: Option<lern_core::ki::Zuschnitt>,
    stueck: &mut dyn FnMut(&str),
    vorab: &mut dyn FnMut(String, Value) -> bool,
) -> Result<Antwort, String> {
    lauf_innen(
        befehl,
        eingabe,
        zustand,
        0,
        None,
        stille,
        ansage,
        WiederholungRef::default(),
        stueck,
        vorab,
        &mut || {},
    )
}

thread_local! {
    static AKTUELLE_CLI_LAUF_ID: std::cell::Cell<Option<u64>> = const { std::cell::Cell::new(None) };
}

struct CliLaufIdGuard(Option<u64>);

impl CliLaufIdGuard {
    fn neu(id: u64) -> Self {
        let vorher = AKTUELLE_CLI_LAUF_ID.with(|cell| cell.replace(Some(id)));
        Self(vorher)
    }
}

impl Drop for CliLaufIdGuard {
    fn drop(&mut self) {
        AKTUELLE_CLI_LAUF_ID.with(|cell| cell.set(self.0));
    }
}

fn aktuelle_cli_lauf_id() -> Option<u64> {
    AKTUELLE_CLI_LAUF_ID.with(std::cell::Cell::get)
}

#[allow(clippy::too_many_arguments)]
fn lauf_innen(
    mut befehl: Command,
    eingabe: &str,
    zustand: &AboState,
    basis_gen: u64,
    lokal_abbruch: Option<&AtomicBool>,
    stille: Duration,
    ansage: Option<lern_core::ki::Zuschnitt>,
    wiederholung: WiederholungRef,
    stueck: &mut dyn FnMut(&str),
    vorab: &mut dyn FnMut(String, Value) -> bool,
    lebenszeichen: &mut dyn FnMut(),
) -> Result<Antwort, String> {
    let start = Instant::now();
    let programm = befehl.get_program().to_string_lossy().into_owned();
    let flags: Vec<String> = befehl
        .get_args()
        .map(|a| a.to_string_lossy().into_owned())
        .collect();
    let stdin_bytes = bytes::Bytes::copy_from_slice(eingabe.as_bytes());
    let ist_abgebrochen = || {
        lokal_abbruch.is_some_and(|f| f.load(Ordering::SeqCst))
            || zustand.abgebrochen_seit(basis_gen)
    };
    if ist_abgebrochen() {
        return Err(ABGEBROCHEN.into());
    }
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(&mut befehl, 0);
    let mut kind = match befehl
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
    {
        Ok(k) => k,
        Err(e) => {
            let msg = match e.kind() {
                std::io::ErrorKind::NotFound => NICHT_GEFUNDEN.to_string(),
                _ => format!("Claude Code ließ sich nicht starten ({e})."),
            };
            crate::inspektor::aufzeichnen_cli_subprozess(crate::inspektor::CliSubprozessAufnahme {
                modell: modell_aus_flags(&flags),
                programm,
                flags,
                stdin: stdin_bytes,
                stdout_jsonl: bytes::Bytes::new(),
                stdout_gekappt: false,
                usage: None,
                dauer_ms: u64::try_from(start.elapsed().as_millis()).unwrap_or(u64::MAX),
                erstes_wort_ms: None,
                exit_code: None,
                fehler: Some(msg.clone()),
                lauf_id: aktuelle_cli_lauf_id(),
            });
            return Err(msg);
        }
    };
    let ein = kind.stdin.take();
    let aus = kind.stdout.take();
    let err = kind.stderr.take();
    let lauf_id = zustand.registriere(kind);
    let _guard = LaufGuard {
        zustand,
        id: lauf_id,
    };
    // A click on "Abbrechen" before the child was stored found nothing to end.
    // `_guard` removes, terminates and reaps only this run's child on early return.
    if ist_abgebrochen() {
        crate::inspektor::aufzeichnen_cli_subprozess(crate::inspektor::CliSubprozessAufnahme {
            modell: modell_aus_flags(&flags),
            programm,
            flags,
            stdin: stdin_bytes,
            stdout_jsonl: bytes::Bytes::new(),
            stdout_gekappt: false,
            usage: None,
            dauer_ms: u64::try_from(start.elapsed().as_millis()).unwrap_or(u64::MAX),
            erstes_wort_ms: None,
            exit_code: None,
            fehler: Some(ABGEBROCHEN.into()),
            lauf_id: aktuelle_cli_lauf_id(),
        });
        return Err(ABGEBROCHEN.into());
    }
    // A full stderr pipe would stop the child, so it is drained on the side.
    let fehler = std::thread::spawn(move || {
        err.and_then(|e| {
            BufReader::new(e)
                .lines()
                .map_while(Result::ok)
                .filter(|z| !z.trim().is_empty())
                .last()
        })
    });
    let (senden, zeilen) = mpsc::channel();
    if let Some(aus) = aus {
        std::thread::spawn(move || {
            for z in BufReader::new(aus).lines().map_while(Result::ok) {
                if senden.send(z).is_err() {
                    break;
                }
            }
        });
    }
    let schreiber = ein.map(|mut ein| {
        let daten = stdin_bytes.clone();
        std::thread::spawn(move || {
            // A child that is already gone says why on stdout or stderr.
            let _ = ein.write_all(&daten);
        })
    });
    let mut strom = Strom {
        ansage,
        vorher_antwort: wiederholung.vorher_antwort,
        formel_referenz: wiederholung.formel_referenz,
        ..Strom::default()
    };
    let mut stdout_buf: Vec<u8> = Vec::new();
    let mut stdout_gekappt = false;
    let mut kaputt = None;
    loop {
        let fehler = match zeilen.recv_timeout(stille) {
            Ok(z) => {
                sammle_stdout_zeile(&mut stdout_buf, &mut stdout_gekappt, &z);
                match strom.zeile(&z, stueck) {
                    Ok(ereignis) => {
                        if ereignis {
                            lebenszeichen();
                        }
                        if let Some((id, v)) = strom.vorab.take() {
                            let n = v["block"]["schritte"].as_array().map_or(0, Vec::len);
                            if vorab(id, v) {
                                strom.vorab_gezeigt(n);
                            }
                        }
                        // The `result` line is the last: whatever `claude` left running may still
                        // hold the pipe open, so the end of stdout can be far off (L9, #1109).
                        if strom.ende.is_some() {
                            break;
                        }
                        continue;
                    }
                    Err(e) => e,
                }
            }
            Err(RecvTimeoutError::Timeout) => format!(
                "Claude Code hat {} Minuten nichts gesagt und wurde beendet.",
                stille.as_secs().div_ceil(60)
            ),
            Err(RecvTimeoutError::Disconnected) => break,
        };
        kaputt = Some(fehler);
        if let Some(f) = lokal_abbruch {
            f.store(true, Ordering::SeqCst);
        }
        // Only terminate this run's child; sibling runs sharing `AboState` stay untouched.
        zustand.beende_lauf(lauf_id);
        break;
    }
    let kind = zustand.entferne(lauf_id);
    let status = kind.and_then(|(mut k, beendet)| {
        if kaputt.is_none() && !ist_abgebrochen() {
            abwarten(&mut k, ENDE);
        }
        if !beendet {
            // On Unix `abwarten` uses `WNOWAIT`, so the child is still unreaped here and its PGID
            // cannot have been recycled before `beenden` takes along any leftover grandchildren.
            beenden(&mut k);
        }
        k.wait().ok()
    });
    if let Some(t) = schreiber {
        let _ = t.join();
    }
    let fehlerzeile = fehler.join().ok().flatten();
    if kaputt.is_none() {
        strom.puffer_leeren(stueck);
    }
    if let Some(z) = strom.ansage.take() {
        let (_, rest) = z.ende();
        strom.text.push_str(&rest);
        stueck(&rest);
    }
    let dauer_ms = u64::try_from(start.elapsed().as_millis()).unwrap_or(u64::MAX);
    let erstes_wort_ms = strom
        .erstes_wort
        .map(|t| u64::try_from(t.saturating_duration_since(start).as_millis()).unwrap_or(u64::MAX));
    let usage = (strom.tokens_ein > 0
        || strom.tokens_aus > 0
        || strom.cache_treffer.is_some()
        || strom.thinking_tokens.is_some())
    .then_some(crate::inspektor::CliUsage {
        tokens_ein: strom.tokens_ein,
        tokens_aus: strom.tokens_aus,
        cache_treffer: strom.cache_treffer,
        thinking_tokens: strom.thinking_tokens,
    });
    let gemeldetes_modell = strom
        .modell
        .clone()
        .unwrap_or_else(|| modell_aus_flags(&flags));
    let exit_code = status.and_then(|s| s.code());

    let ergebnis = if let Some(e) = kaputt {
        Err(e)
    } else {
        // A finished answer stays, even when "Abbrechen" came just after it.
        match strom.ende {
            // Cut off: `r` is the CLI's own English error line, never an answer.
            Some((fehler, r)) if !fehler || strom.zu_lang => {
                let mut unterdrueckt = strom.wiederholung_unterdrueckt;
                let text = if strom.text.trim().is_empty() && !strom.zu_lang && !unterdrueckt {
                    if strom.aufrufe.is_empty() {
                        if !strom.vorher_antwort.trim().is_empty()
                            && lern_core::dialog::ist_wiederholung_mit_referenz(
                                &strom.vorher_antwort,
                                &strom.formel_referenz,
                                &r,
                            )
                        {
                            unterdrueckt = true;
                            String::new()
                        } else {
                            r
                        }
                    } else {
                        lern_core::dialog::ohne_werkzeug_interna(&r)
                    }
                } else {
                    strom.text
                };
                Ok(Antwort {
                    text,
                    strukturiert: strom.strukturiert,
                    geschrieben: strom.geschrieben,
                    unterdrueckt,
                    zu_lang: strom.zu_lang,
                    erstes_wort: strom.erstes_wort,
                    werkzeug_runden: strom.werkzeug_runden,
                    aufrufe: strom.aufrufe.into_iter().map(|(_, _, a)| a).collect(),
                    modell: strom.modell,
                    cache_treffer: strom.cache_treffer,
                    thinking_tokens: strom.thinking_tokens,
                    tokens_ein: strom.tokens_ein,
                    tokens_aus: strom.tokens_aus,
                    geholt: strom.geholt,
                })
            }
            _ if ist_abgebrochen() => Err(ABGEBROCHEN.into()),
            Some((_, r)) => Err(einordnen(&r)),
            None => Err(ohne_ergebnis(status, fehlerzeile)),
        }
    };

    // Report the honest CLI subprocess boundary (`CliSubprocessStdio`) non-blocking; never fails the turn.
    crate::inspektor::aufzeichnen_cli_subprozess(crate::inspektor::CliSubprozessAufnahme {
        programm,
        flags,
        modell: gemeldetes_modell,
        stdin: stdin_bytes,
        stdout_jsonl: bytes::Bytes::from(stdout_buf),
        stdout_gekappt,
        usage,
        dauer_ms,
        erstes_wort_ms,
        exit_code,
        fehler: ergebnis.as_ref().err().cloned(),
        lauf_id: aktuelle_cli_lauf_id(),
    });
    ergebnis
}

fn modell_aus_flags(flags: &[String]) -> String {
    flags
        .windows(2)
        .find(|w| w[0] == "--model")
        .map(|w| w[1].clone())
        .unwrap_or_default()
}

fn sammle_stdout_zeile(buf: &mut Vec<u8>, gekappt: &mut bool, zeile: &str) {
    if *gekappt {
        return;
    }
    let max = lern_ki_http::MAX_WIRETAP_ANTWORT_BYTES;
    let bytes = zeile.as_bytes();
    let rest = max.saturating_sub(buf.len());
    if bytes.len() < rest {
        buf.extend_from_slice(bytes);
        buf.push(b'\n');
    } else {
        let nehmen = rest.min(bytes.len());
        buf.extend_from_slice(&bytes[..nehmen]);
        *gekappt = true;
    }
}

/// Checks if the child exited without reaping it, keeping its PID/PGID reserved until `wait()`.
#[cfg(unix)]
fn kind_fertig_ohne_reap(k: &mut Child) -> bool {
    let mut info: libc::siginfo_t = unsafe { std::mem::zeroed() };
    // SAFETY: `info` is valid zeroed memory; `WNOWAIT` inspects the child without reaping it.
    let rc = unsafe {
        libc::waitid(
            libc::P_PID,
            k.id() as libc::id_t,
            &mut info,
            libc::WEXITED | libc::WNOHANG | libc::WNOWAIT,
        )
    };
    rc != 0 || info.si_signo != 0
}

/// Gives a child whose output ended a moment to exit on its own (without reaping it on Unix).
fn abwarten(k: &mut Child, frist: Duration) {
    let bis = Instant::now() + frist;
    while Instant::now() < bis {
        #[cfg(unix)]
        if kind_fertig_ohne_reap(k) {
            return;
        }
        #[cfg(not(unix))]
        if !matches!(k.try_wait(), Ok(None)) {
            return;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
}

/// The panel is ready with a vault; the API budget and key do not apply here.
pub fn stand(tutor: &TutorState, vault: Option<&Vault>) -> PanelStand {
    let mut s = tutor
        .panel
        .stand(vault, true, None, LEHR_MODELL, FREI_MAX_TOKENS);
    if vault.is_some() {
        s.bereit = true;
        s.grund = None;
        s.budget = None;
    }
    s
}

/// Applies deterministic D1 output guardrails to a finished subscription reply before saving.
/// Pseudo-questions are removed (keeping non-empty text); findings go to the app log only, because
/// the turn's `warnungen` show in the chat. Returns the real [`SteuerungsVerdict`] entries.
pub(crate) fn pruefe_abo_antwort(
    vault: &Vault,
    antwort: &mut Antwort,
    didaktik: Option<&lern_core::didaktik_policy::DidaktikState>,
) -> Vec<lern_core::assembler_abgleich::SteuerungsVerdict> {
    let Some(d) = didaktik else {
        return Vec::new();
    };
    if antwort.zu_lang
        || (antwort.unterdrueckt && antwort.text.trim().is_empty())
        || antwort.text.trim().is_empty()
        || antwort.text == FREI_OHNE_ANTWORT
    {
        return Vec::new();
    }
    let roh = antwort.text.clone();
    let bericht = lern_core::didaktik_policy::pruefe_ausgabe(&roh, d);
    let umgeschrieben =
        !bericht.bereinigter_text.trim().is_empty() && bericht.bereinigter_text != antwort.text;
    let verdicts = lern_core::assembler_abgleich::verdicts_aus_didaktik_guardrail(
        &roh,
        &bericht,
        d,
        umgeschrieben,
    );
    if umgeschrieben {
        antwort.text = bericht.bereinigter_text.clone();
    }
    for w in bericht.warnungen() {
        lern_core::applog::schreibe(vault, "Didaktik-Guardrail", &w);
    }
    verdicts
}

fn ansage_fuer_zweck(
    zweck: crate::tutor_frei::Zweck,
    redemenge: lern_core::redemenge::Redemenge,
    frage: &str,
) -> Option<lern_core::ki::Zuschnitt> {
    (zweck != crate::tutor_frei::Zweck::Vorbereiten)
        .then(|| lern_core::redemenge::ansage_zuschnitt(redemenge, frage))
        .flatten()
}

fn frage_mit_witz_hinweis(frage: &str, wurf: u64) -> String {
    if let Some(witz) = lern_core::redemenge::witz_hinweis(wurf) {
        format!("{frage}\n\n{witz}")
    } else {
        frage.to_string()
    }
}

fn merke_geholt_im_chat(tutor: &TutorState, ohne_chat: bool, stand: u64, geholt: &[String]) {
    if !geholt.is_empty()
        && !ohne_chat
        && stand != crate::tutor_frei::KEIN_CHAT
        && tutor.frei_stand.load(Ordering::SeqCst) == stand
    {
        tutor
            .frei
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .merke_geholt(geholt);
    }
}

/// One question on the subscription. Lands in the same chat as one on the API key, and `verlauf` is
/// that chat: what was said over another connection goes along.
#[allow(clippy::too_many_arguments)]
pub async fn frage(
    app: &tauri::AppHandle,
    tutor: &TutorState,
    abo: &Arc<AboState>,
    vault: Vault,
    daten: &Path,
    modell: &str,
    aufwand: &str,
    wahl: &[skills::Skill],
    verlauf: Vec<Austausch>,
    datei_austausch: Option<Austausch>,
    frage: String,
    auftrag: &str,
    kontext: String,
    system_skript_kontext: &str,
    system_zusatz: &str,
    didaktik: Option<&lern_core::didaktik_policy::DidaktikState>,
    mut vorlauf: lern_core::assembler_abgleich::AssemblerVorlauf,
    bilder: Vec<Foto>,
    kanal: Channel<TutorStueck>,
    phasen: &crate::tutor_frei::Phasen,
    zweck: crate::tutor_frei::Zweck,
    kein_zeige_pdf: bool,
    begleit: Option<&Begleit>,
    offene_datei: Option<&str>,
    grenze: &Fachgrenze,
    abbruch: &tokio::sync::watch::Receiver<()>,
) -> Result<FreiErgebnis, String> {
    let beginn = phasen.beginn;
    let ohne_chat = matches!(
        zweck,
        crate::tutor_frei::Zweck::Bauen | crate::tutor_frei::Zweck::Vorbereiten
    );
    let ohne_buehne = zweck != crate::tutor_frei::Zweck::Gespraech;
    // Snapshot generation before checking `abbruch`: prior cancels do not abort this run,
    // while any cancel after this point increments `abbruch_gen` and stops this run.
    let basis_gen = abo.abbruch_stand();
    if abbruch.has_changed().unwrap_or(false) {
        return Err(ABGEBROCHEN.into());
    }
    // Built-in or fetched from the Anthropic API (FB3010); the subscription runs its API's models.
    if !crate::verbindungen::art_kennt(lern_core::verbindungen::ART_ABO, modell) {
        return Err("Dieses Modell gibt es für das Claude-Abo nicht.".into());
    }
    if frage.trim().is_empty() {
        return Err(lern_ki_http::TutorFehler::LeereFrage.to_string());
    }
    let lern_mcp = crate::bruecke::programm_pfad(Some(daten)).ok_or(OHNE_LERN_MCP)?;
    let ordner = daten.join("abo-tutor");
    std::fs::create_dir_all(&ordner).map_err(|e| e.to_string())?;
    let stand = if ohne_chat {
        crate::tutor_frei::KEIN_CHAT
    } else {
        tutor.frei_stand.load(Ordering::SeqCst)
    };
    let seit = chrono::Local::now().fixed_offset();
    let redemenge = lern_core::redemenge::lies(&vault);
    let ansage = ansage_fuer_zweck(zweck, redemenge, &frage);
    let wurf = chrono::Utc::now().timestamp_millis().unsigned_abs();
    let frage_fuer_modell = frage_mit_witz_hinweis(&frage, wurf);
    let wiederholung = if lern_core::dialog::ist_weiter_block_auftrag(&frage) {
        WiederholungRef {
            vorher_antwort: verlauf
                .last()
                .map(|a| a.antwort.clone())
                .unwrap_or_default(),
            formel_referenz: lern_core::dialog::brett_formel_referenz_aus_kontext(&vault, &kontext),
        }
    } else {
        WiederholungRef::default()
    };
    let sitzung = tutor.frei.lock().unwrap_or_else(|e| e.into_inner()).id();
    let (system_zusatz, mut asm_kand, mut asm_verdicts) =
        crate::tutor_frei::assembler_system_zusatz_mit_bericht(
            &vault,
            sitzung,
            system_zusatz,
            None,
            &[],
        );
    asm_kand.append(&mut vorlauf.kandidaten);
    asm_verdicts.append(&mut vorlauf.verdicts);
    let (verlauf_fuer_cli, verlauf_hashes, mut verlauf_kand) =
        abo_verlauf_mit_datei(verlauf, datei_austausch);
    asm_kand.append(&mut verlauf_kand);
    // shortcut: `lern-mcp --rolle tutor` has no `--max-suche` CLI flag yet; `--max-turns` caps the
    // subscription loop defensively until `lern-mcp` adds a search-count flag.
    let (argumente, eingabe, dateien, mut skill_kand, mut skill_verdicts, praefix_balken) =
        vorbereitet_innen(
            modell,
            aufwand,
            &mcp_konfig(
                Path::new(&lern_mcp),
                vault.root(),
                auftrag,
                Some(seit.timestamp_millis()),
                ohne_buehne,
                kein_zeige_pdf,
                begleit,
                offene_datei,
                grenze,
                wahl,
            ),
            wahl,
            ohne_buehne,
            kein_zeige_pdf,
            &kontext,
            phasen.pre_retrieval().unwrap_or(""),
            &skills::gemerkt_fuer_kontext(&vault, &kontext),
            &redemenge.abschnitt(false),
            system_skript_kontext,
            &system_zusatz,
            didaktik,
            &verlauf_fuer_cli,
            &frage_fuer_modell,
            &bilder,
            &vorlauf.skript_text,
            max_turns_fuer(zweck),
        )
        .map_err(|e| e.to_string())?;
    skill_kand.append(&mut asm_kand);
    skill_verdicts.append(&mut asm_verdicts);
    let kontext_ms = u32::try_from(beginn.elapsed().as_millis()).unwrap_or(u32::MAX);
    if let Some(live) = app.try_state::<crate::live::LiveState>() {
        live.merke_kontext();
    }
    let mut befehl = frei_befehl();
    befehl.args(argumente).current_dir(&ordner);
    let zustand = Arc::clone(abo);
    let werkzeuge = lern_mcp::Werkzeuge::new(vault.clone());
    let app_live = app.clone();
    let puls = phasen.puls(&kanal);
    let kanal_verbrauch = kanal.clone();
    let vault_log = vault.clone();
    let glasbox_lauf_id = lern_ki_http::naechste_lauf_id();
    let mut a = tauri::async_runtime::spawn_blocking(move || {
        let _glasbox_guard = CliLaufIdGuard::neu(glasbox_lauf_id);
        let _dateien = dateien;
        let vorn = kanal.clone();
        // Checked and placed like the real call, written by nobody: what it would refuse never shows.
        let mut vorab = |id: String, aufruf: Value| {
            let Ok((stand, mut block)) = werkzeuge.brett_vorschau(&aufruf) else {
                return false;
            };
            block.id = id;
            vorn.send(TutorStueck {
                vorschau: Some(json!({"stand": stand, "block": block})),
                ..TutorStueck::default()
            })
            .is_ok()
        };
        let mut gemeldet = false;
        let mut erster_chunk_geloggt = false;
        let mut stueck = |t: &str| {
            if zweck == crate::tutor_frei::Zweck::Vorbereiten
                && !erster_chunk_geloggt
                && !t.trim().is_empty()
            {
                erster_chunk_geloggt = true;
                crate::tutor_uebung::uebung_schritt_log(
                    &vault_log,
                    "erster_chunk",
                    &format!("quelle=abo bytes={}", t.len()),
                );
            }
            if !gemeldet && !t.trim().is_empty() && !t.trim_start().starts_with("*Werkzeug") {
                gemeldet = true;
                if let Some(live) = app_live.try_state::<crate::live::LiveState>() {
                    live.merke_erstes_token();
                }
            }
            // A closed window only loses the live view; the run itself finishes.
            let _ = kanal.send(TutorStueck {
                text: t.to_string(),
                ..TutorStueck::default()
            });
        };
        let mut lebenszeichen = || puls();
        lauf_innen(
            befehl,
            &eingabe,
            &zustand,
            basis_gen,
            None,
            STILLE,
            ansage,
            wiederholung,
            &mut stueck,
            &mut vorab,
            &mut lebenszeichen,
        )
        .map(|a| nie_leer(a, &mut stueck))
    })
    .await
    .map_err(|e| e.to_string())??;
    merke_geholt_im_chat(tutor, ohne_chat, stand, &a.geholt);
    if a.tokens_ein > 0 || a.tokens_aus > 0 {
        let _ = kanal_verbrauch.send(TutorStueck {
            verbrauch: Some(crate::tutor::LiveVerbrauch {
                tokens_ein: a.tokens_ein,
                tokens_aus: a.tokens_aus,
                cache_treffer: a.cache_treffer,
            }),
            ..TutorStueck::default()
        });
    }
    if let Some(live) = app.try_state::<crate::live::LiveState>() {
        for aufruf in &a.aufrufe {
            let dauer_ms = aufruf.fertig.map_or(0, |f| {
                f.saturating_duration_since(aufruf.start).as_millis() as u64
            });
            live.merke_werkzeug(aufruf.werkzeug.clone(), dauer_ms);
        }
        live.merke_verbrauch(a.cache_treffer, a.thinking_tokens);
    }
    skill_verdicts.extend(pruefe_abo_antwort(&vault, &mut a, didaktik));
    if !skill_verdicts
        .iter()
        .any(|v| v.quelle == lern_core::assembler_abgleich::SteuerungsQuelle::DidaktikPhasenGate)
    {
        let grund = if didaktik.is_none() {
            "In diesem Modus/Schnellpfad inaktiv."
        } else {
            "Keine textliche Endrunde für Didaktik-Prüfung."
        };
        skill_verdicts.push(lern_core::assembler_abgleich::verdict_didaktik_inaktiv(
            grund,
        ));
    }
    if !a.text.trim().is_empty() && a.text != FREI_OHNE_ANTWORT {
        let no_spoiler_ctx = lern_core::tutor_eval::TutorKontext {
            fach: vorlauf.fach,
            modus: vorlauf
                .no_spoiler_modus
                .unwrap_or(lern_core::tutor_eval::Modus::Erklaeren),
            sprachmodus: vorlauf.sprachmodus,
            letzter_nutzerzug: frage.clone(),
            werkzeuge: Vec::new(),
            loesung_freigegeben: vorlauf.loesung_freigegeben,
            endergebnis: vorlauf.endergebnis,
            hinweis_stufe: vorlauf.hinweis_stufe,
        };
        skill_verdicts.push(lern_core::assembler_abgleich::verdict_aus_no_spoiler(
            &no_spoiler_ctx,
            &a.text,
        ));
    } else {
        skill_verdicts.push(lern_core::assembler_abgleich::verdict_no_spoiler_inaktiv(
            "no_spoiler:ohne_text",
            "Kein Antworttext — Spoiler-Prüfung nicht nötig.",
        ));
    }
    let sitzung_key = sitzung.map(|id| id.to_string()).unwrap_or_default();
    let kontext_schluessel = format!("{sitzung_key}:claude-cli:{zweck:?}");
    crate::inspektor::aufzeichnen_assembler(
        a.modell.as_deref().unwrap_or(modell),
        Some("claude-cli"),
        Some(kontext_schluessel),
        1,
        Some(glasbox_lauf_id),
        lern_core::assembler_abgleich::ZugAssemblerBericht {
            gedaechtnisse: lern_core::assembler_abgleich::buchhaltung_aus_kandidaten(skill_kand),
            praefix_balken,
            verlauf_hashes,
            verdicts: skill_verdicts,
            cache_diff: None,
        },
    );
    let mut warnungen = Vec::new();
    let name = format!("abo:{modell}");
    // No line in `ausgaben/` (it costs nothing): model, effort and prompt stand in the chat.
    let mut messung = gemessen(beginn, a.erstes_wort, a.werkzeug_runden);
    messung.kontext_ms = Some(kontext_ms);
    messung.aufrufe = aufrufzeiten(beginn, &a.aufrufe);
    messung.erste_kachel_ms = lern_core::gefuehrt::erste_kachel(&messung.aufrufe);
    messung.gemeldet = Some(a.modell.clone().unwrap_or_default());
    messung.cache_treffer = a.cache_treffer;
    messung.thinking_tokens = a.thinking_tokens;
    phasen.logge(&vault, &name, aufwand, &messung);
    let check_erlaubt = kontext.contains(lern_core::vorwissen_check::PROMPT_HINWEIS);
    a.text = lern_core::vorwissen_check::bereinige(&a.text, check_erlaubt);
    if !(a.unterdrueckt && a.text.trim().is_empty()) {
        let gesichert = merke_mit_aufruf(
            tutor, &vault, stand, seit, &frage, &a.text, &name, aufwand, &messung,
        );
        if let Err(e) = gesichert {
            warnungen.push(format!("Der Chat ließ sich nicht sichern: {e}"));
        }
    }
    let stop_grund = if a.zu_lang {
        Some(format!(
            "stop_reason: max_tokens; {} Werkzeug-Runden, geschrieben={}",
            a.werkzeug_runden, a.geschrieben
        ))
    } else if !a.unterdrueckt && (a.text.trim().is_empty() || a.text == FREI_OHNE_ANTWORT) {
        Some(format!(
            "abo ohne Text; {} Werkzeug-Runden, geschrieben={}",
            a.werkzeug_runden, a.geschrieben
        ))
    } else {
        None
    };
    if zweck == crate::tutor_frei::Zweck::Vorbereiten {
        if let Some(g) = &stop_grund {
            lern_core::applog::schreibe(&vault, "Vorbereiten", g);
        }
    }
    Ok(FreiErgebnis {
        text: a.text,
        abgelehnt: false,
        kosten_usd: 0.0,
        warnungen,
        karten: Vec::new(),
        vorhaben: Vec::new(),
        meldung: melde(modell, aufwand, a.modell.as_deref()),
        stop_grund,
    })
}

// ---------------------------------------------------------------------------
// The guided tutor on the subscription

const GEFUEHRT_ZU_LANG: &str = "Die Antwort wurde zu lang und brach ab. Versuch es noch einmal.";

/// The id the one tool call of a guided round gets; the CLI hands out none of its own.
const AUFRUF_ID: &str = "abo-1";

/// The guided tutor needs its tools back as a request, not run: the core runs them on the session.
/// `claude -p` only runs tools itself, so the round asks for structured output instead (`text`,
/// `werkzeug`, `eingabe`), and that becomes the `tool_use` the API would have sent. Each call
/// starts fresh with the whole conversation as text: the core builds it anew every turn anyway.
pub struct AboTransport {
    pub modell: String,
    pub aufwand: String,
    pub ordner: PathBuf,
    pub zustand: Arc<AboState>,
    /// The program to start; tests hand in a stand-in.
    pub befehl: Box<dyn Fn() -> Command + Send + Sync>,
    /// Cancel generation at creation so earlier cancels do not abort this turn, while a later
    /// `zustand.abbrechen()` stops every round of this turn.
    abbruch_gen: u64,
    /// Instance-local cancel flag set when a round fails or times out, without affecting siblings.
    abgebrochen: Arc<AtomicBool>,
}

impl AboTransport {
    /// One per guided turn. A turn may take two rounds; a click on "Abbrechen" between them must
    /// still count, so the cancel generation is snapshotted here and not in each round.
    pub fn neu(modell: &str, aufwand: &str, daten: &Path, zustand: Arc<AboState>) -> Self {
        let abbruch_gen = zustand.abbruch_stand();
        Self {
            modell: modell.into(),
            aufwand: aufwand.into(),
            ordner: daten.join("abo-tutor"),
            zustand,
            befehl: Box::new(claude),
            abbruch_gen,
            abgebrochen: Arc::new(AtomicBool::new(false)),
        }
    }
}

/// Tools only when the round may call one; `tool_choice: none` is the second round.
fn mit_werkzeugen(a: &Anfrage) -> Option<&Vec<Value>> {
    let erlaubt = a.tool_choice.as_ref().is_none_or(|c| c["type"] != "none");
    a.tools
        .as_ref()
        .and_then(Value::as_array)
        .filter(|w| erlaubt && !w.is_empty())
}

fn schema(werkzeuge: &[Value]) -> String {
    let mut namen = vec![Value::from("")];
    namen.extend(werkzeuge.iter().map(|w| w["name"].clone()));
    json!({
        "type": "object",
        "properties": {
            "text": {"type": "string"},
            "werkzeug": {"type": "string", "enum": namen},
            "eingabe": {"type": "object"},
        },
        "required": ["text", "werkzeug", "eingabe"],
        "additionalProperties": false,
    })
    .to_string()
}

fn werkzeug_text(werkzeuge: &[Value]) -> String {
    let mut t = String::from(
        "\n\n## Werkzeuge\nDu antwortest im verlangten JSON. `text` ist, was der Lernende liest. \
Willst du ein Werkzeug nutzen, nenne es in `werkzeug` und seine Eingabe in `eingabe`; sonst ist \
`werkzeug` leer und `eingabe` `{}`. Höchstens ein Werkzeug je Antwort.\n",
    );
    for w in werkzeuge {
        t.push_str(&format!(
            "- `{}`: {}\n  Eingabe: {}\n",
            w["name"].as_str().unwrap_or(""),
            w["description"].as_str().unwrap_or(""),
            w["input_schema"]
        ));
    }
    t
}

fn block_text(b: &Value) -> Option<String> {
    match b["type"].as_str()? {
        "text" => b["text"].as_str().map(String::from),
        "tool_use" => Some(format!(
            "[Werkzeug `{}`: {}]",
            b["name"].as_str().unwrap_or(""),
            b["input"]
        )),
        "tool_result" => Some(format!(
            "[Ergebnis des Werkzeugs{}: {}]",
            if b["is_error"] == true {
                ", Fehler"
            } else {
                ""
            },
            b["content"].as_str().unwrap_or("")
        )),
        // Thinking blocks belong to the API; the CLI cannot take them back.
        _ => None,
    }
}

/// The conversation so far as one text for stdin.
pub fn abschrift(a: &Anfrage) -> String {
    let mut t = String::new();
    for m in &a.messages {
        let wer = if m["role"] == "user" {
            "Lernender"
        } else {
            "Tutor"
        };
        let inhalt = match &m["content"] {
            Value::String(s) => s.clone(),
            Value::Array(b) => b
                .iter()
                .filter_map(block_text)
                .collect::<Vec<_>>()
                .join("\n"),
            _ => String::new(),
        };
        t.push_str(&format!("### {wer}\n{inhalt}\n\n"));
    }
    t.push_str("Schreib jetzt die nächste Antwort des Tutors.");
    t
}

/// The system prompt of one guided round, including its tool descriptions when tools are allowed.
pub fn gefuehrt_system(a: &Anfrage) -> String {
    match mit_werkzeugen(a) {
        Some(w) => format!("{}{}", a.system, werkzeug_text(w)),
        None => a.system.clone(),
    }
}

/// The whole call of one guided round, without the conversation, which goes in on stdin. Nothing
/// of the CLI's own: no tools, no MCP, no settings, and no session left behind.
pub fn gefuehrt_argumente(
    modell: &str,
    aufwand: &str,
    a: &Anfrage,
    system_datei: &Path,
) -> Vec<String> {
    let werkzeuge = mit_werkzeugen(a);
    let system_pfad = system_datei.to_string_lossy();
    let mut args: Vec<String> = [
        "-p",
        "--output-format",
        "stream-json",
        "--verbose",
        "--model",
        modell,
        "--effort",
        aufwand,
        "--system-prompt-file",
        &system_pfad,
        "--strict-mcp-config",
        "--tools",
        "",
        "--permission-mode",
        "dontAsk",
        "--setting-sources",
        "",
        "--disable-slash-commands",
        "--no-session-persistence",
    ]
    .map(String::from)
    .into();
    if let Some(w) = werkzeuge {
        args.extend(["--json-schema".to_string(), schema(w)]);
    }
    args
}

/// What the CLI said, as the API would have said it.
pub fn api_antwort(a: Antwort) -> ApiAntwort {
    let gemeldet = a.modell.unwrap_or_default();
    let s = a.strukturiert.unwrap_or_default();
    let text = s["text"].as_str().map_or(a.text, String::from);
    let werkzeug = s["werkzeug"]
        .as_str()
        .filter(|n| !n.is_empty())
        .map(|n| Werkzeugaufruf {
            id: AUFRUF_ID.into(),
            name: n.into(),
            eingabe: s
                .get("eingabe")
                .cloned()
                .filter(Value::is_object)
                .unwrap_or_else(|| json!({})),
        });
    let mut inhalt = Vec::new();
    if !text.is_empty() {
        inhalt.push(json!({"type": "text", "text": text}));
    }
    if let Some(w) = &werkzeug {
        inhalt.push(json!({"type": "tool_use", "id": w.id, "name": w.name, "input": w.eingabe}));
    }
    ApiAntwort {
        modell: gemeldet,
        text,
        inhalt,
        stop: if werkzeug.is_some() {
            StopGrund::ToolUse
        } else {
            StopGrund::EndTurn
        },
        werkzeug,
        verbrauch: Default::default(),
    }
}

/// Whether any message in the request carries an image block (e.g. handwriting notes).
fn hat_bilder(a: &Anfrage) -> bool {
    a.messages
        .iter()
        .filter_map(|m| m["content"].as_array())
        .flatten()
        .any(|b| b["type"].as_str() == Some("image"))
}

/// Content blocks for `--input-format stream-json`, keeping text and image blocks in their exact
/// order so each label stays paired with its image.
fn stream_inhalt(a: &Anfrage) -> Vec<Value> {
    let mut out = Vec::new();
    for m in &a.messages {
        let wer = if m["role"] == "user" {
            "Lernender"
        } else {
            "Tutor"
        };
        out.push(json!({"type": "text", "text": format!("### {wer}")}));
        match &m["content"] {
            Value::String(s) if !s.is_empty() => {
                out.push(json!({"type": "text", "text": s}));
            }
            Value::Array(bloecke) => {
                for b in bloecke {
                    if b["type"].as_str() == Some("image") {
                        out.push(b.clone());
                    } else if let Some(t) = block_text(b) {
                        out.push(json!({"type": "text", "text": t}));
                    }
                }
            }
            _ => {}
        }
    }
    out.push(json!({"type": "text", "text": "Schreib jetzt die nächste Antwort des Tutors."}));
    out
}

impl Transport for AboTransport {
    fn modell(&self) -> &str {
        &self.modell
    }

    fn max_tokens(&self) -> u32 {
        LEHR_MAX_TOKENS
    }

    fn kostet(&self) -> bool {
        false
    }

    fn streamt_text(&self) -> bool {
        false
    }

    fn sende(
        &self,
        anfrage: &Anfrage,
        text: &mut (dyn FnMut(&str) + Send),
    ) -> impl std::future::Future<Output = Result<ApiAntwort, HttpFehler>> + Send {
        let system_datei = TempDatei::schreiben("system", "txt", &gefuehrt_system(anfrage));
        let mut args = match &system_datei {
            Ok(datei) => gefuehrt_argumente(&self.modell, &self.aufwand, anfrage, datei.pfad()),
            Err(_) => Vec::new(),
        };
        let eingabe = if !hat_bilder(anfrage) {
            abschrift(anfrage)
        } else {
            args.extend(["--input-format".into(), "stream-json".into()]);
            format!(
                "{}\n",
                json!({
                    "type": "user",
                    "message": {
                        "role": "user",
                        "content": stream_inhalt(anfrage),
                    }
                })
            )
        };
        let mut befehl = (self.befehl)();
        befehl.args(args).current_dir(&self.ordner);
        let zustand = Arc::clone(&self.zustand);
        let basis_gen = self.abbruch_gen;
        let lokal_abbruch = Arc::clone(&self.abgebrochen);
        let ordner = self.ordner.clone();
        async move {
            let system_datei = system_datei.map_err(|e| HttpFehler::Motor(e.to_string()))?;
            std::fs::create_dir_all(&ordner).map_err(|e| HttpFehler::Motor(e.to_string()))?;
            // shortcut: the answer reaches the window whole, not while it is written (`text` cannot
            // cross into the blocking thread); stream it through a channel if waiting shows.
            let a = tauri::async_runtime::spawn_blocking(move || {
                let _system_datei = system_datei;
                lauf_innen(
                    befehl,
                    &eingabe,
                    &zustand,
                    basis_gen,
                    Some(&lokal_abbruch),
                    STILLE,
                    None,
                    WiederholungRef::default(),
                    &mut |_| {},
                    &mut |_, _| false,
                    &mut || {},
                )
            })
            .await
            .map_err(|e| HttpFehler::Motor(e.to_string()))?
            .map_err(HttpFehler::Motor)?;
            // A guided round streams nothing, so nothing came that could stay; as `MaxTokens`
            // with no word the turn would look finished and blank.
            if a.zu_lang {
                return Err(HttpFehler::Motor(GEFUEHRT_ZU_LANG.into()));
            }
            let a = api_antwort(a);
            text(&a.text);
            Ok(a)
        }
    }
}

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
use lern_core::skills::{self, Klasse};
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
        modell, aufwand, mcp, wahl, kontext, nutzer, redemenge, "", None, verlauf, frage, bilder,
    )
}

/// Like [`vorbereitet`], appending deterministic guardrails (`system_zusatz`) to the cached
/// `--system-prompt-file` while placing per-turn view context (`kontext`) and `# Didaktik-Regie`
/// (`didaktik`) into the current user turn on stdin so `--system-prompt-file` stays byte-identical
/// across turns for prompt caching.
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
    if !system_zusatz.is_empty() {
        system.push_str(system_zusatz);
    }
    let mut frage_voll = frage.trim().to_string();
    if !kontext.trim().is_empty() {
        frage_voll.push_str(skills::ANSICHT_KOPF);
        frage_voll.push_str(&lern_core::dialog::datenblock("ansicht", kontext.trim()));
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

/// What the stream said so far.
#[derive(Debug, Default)]
struct Strom {
    text: String,
    /// `is_error` and `result` of the last line.
    ende: Option<(bool, String)>,
    strukturiert: Option<Value>,
    /// The run ended on the output limit (`api_error` of the last line).
    zu_lang: bool,
    neuer_block: bool,
    /// RM1: the cut of an answer to an action asked for (`redemenge::ansage_zuschnitt`).
    ansage: Option<lern_core::ki::Zuschnitt>,
    /// Something stands in the window already.
    gezeigt: bool,
    geschrieben: bool,
    erstes_wort: Option<Instant>,
    werkzeug_runden: u32,
    /// Mitspielen (0.8, S5): the `brett_block` call being written, its preview ID and how many
    /// steps went ahead.
    block_aufruf: Option<(String, String, usize)>,
    /// What can play of it now, for the app (`bretter::vorab`), with the preview ID.
    vorab: Option<(String, Value)>,
    /// Each call with its ID (for its result) and stream index (for its end), 0.8, N3.
    aufrufe: Vec<(String, u64, Aufruf)>,
    /// What the CLI said it runs on, from `init` and each `message_start` (MA1).
    modell: Option<String>,
    cache_treffer: Option<u64>,
    thinking_tokens: Option<u64>,
    tokens_ein: u64,
    tokens_aus: u64,
    /// Buffered follow-up text block `(stream_index, check_repeat, text)` to strip tool-schema
    /// leaks and suppress self-repetition (#2476, #2483).
    puffer: Option<(u64, bool, String)>,
    /// Index into `aufrufe` where the current tool round started.
    runde_ab: usize,
    /// True after a `tool_result` arrived, so the next `tool_use` advances `runde_ab`.
    ergebnis_gesehen: bool,
    /// Previous assistant reply when this turn is a `WEITER_BLOCK` follow-up (AT2505).
    vorher_antwort: String,
    /// Formula reference text from the open whiteboard and successful write tool calls in this turn.
    formel_referenz: String,
    /// Active write tool call JSON buffer `(stream_index, tool_use_id, json)` for formula capture.
    eingabe_puffer: Option<(u64, String, String)>,
    /// Captured JSON input per `tool_use_id` for write calls in this turn.
    schreib_eingaben: Vec<(String, String)>,
    /// Active `faehigkeit_holen` JSON buffer `(stream_index, tool_use_id, json)` (PA3/PA6).
    holen_puffer: Option<(u64, String, String)>,
    /// Captured JSON input per `tool_use_id` for `faehigkeit_holen` calls in this turn.
    holen_eingaben: Vec<(String, String)>,
    /// Skill names successfully fetched via `faehigkeit_holen` in this turn.
    geholt: Vec<String>,
    /// True when a follow-up text block was intentionally suppressed as a duplicate/wrap-up.
    wiederholung_unterdrueckt: bool,
}

impl Strom {
    fn merke_modell(&mut self, m: &Value) {
        if let Some(m) = m.as_str().filter(|m| !m.trim().is_empty()) {
            self.modell = Some(m.to_string());
        }
    }

    /// The app showed the first `schritte` steps of the block being written.
    fn vorab_gezeigt(&mut self, schritte: usize) {
        if let Some((_, _, a)) = self.aufrufe.last_mut() {
            let jetzt = Instant::now();
            a.vorab.resize(schritte.max(a.vorab.len()), jetzt);
        }
    }

    fn puffer_leeren(&mut self, stueck: &mut dyn FnMut(&str)) {
        if let Some((_, pruefe_wiederholung, buf)) = self.puffer.take() {
            let sauber = lern_core::dialog::ohne_werkzeug_interna(&buf);
            if sauber.trim().is_empty() {
                return;
            }
            let basis = if self.aufrufe.is_empty() && self.text.trim().is_empty() {
                self.vorher_antwort.as_str()
            } else {
                self.text.as_str()
            };
            if pruefe_wiederholung
                && lern_core::dialog::ist_wiederholung_mit_referenz(
                    basis,
                    &self.formel_referenz,
                    &sauber,
                )
            {
                self.wiederholung_unterdrueckt = true;
            } else {
                self.anhaengen(&sauber, true, stueck);
            }
        }
    }

    fn merke_formel_referenz(&mut self, json_text: &str) {
        if let Ok(v) = serde_json::from_str::<Value>(json_text) {
            let r = lern_core::dialog::json_formel_referenz(&v);
            if !r.is_empty() {
                if !self.formel_referenz.is_empty() {
                    self.formel_referenz.push('\0');
                }
                self.formel_referenz.push_str(&r);
            }
        }
    }

    /// `t` goes to the window, and into the answer that is kept only if `behalten`.
    fn anhaengen(&mut self, t: &str, behalten: bool, stueck: &mut dyn FnMut(&str)) {
        // RM1: an action asked for gets its sentence, not a talk; the cut runs over all blocks.
        if let (true, Some(z)) = (behalten, self.ansage.as_mut()) {
            let neu = std::mem::take(&mut self.neuer_block) && !self.text.is_empty();
            let t = z.stueck(&if neu {
                format!("\n\n{t}")
            } else {
                t.to_string()
            });
            self.text.push_str(&t);
            if !t.trim().is_empty() {
                self.erstes_wort.get_or_insert_with(Instant::now);
            }
            self.gezeigt |= !t.is_empty();
            stueck(&t);
            return;
        }
        if std::mem::take(&mut self.neuer_block) {
            if self.gezeigt {
                stueck("\n\n");
            }
            if behalten && !self.text.is_empty() {
                self.text.push_str("\n\n");
            }
        }
        if behalten {
            self.text.push_str(t);
            if !t.trim().is_empty() {
                self.erstes_wort.get_or_insert_with(Instant::now);
            }
        }
        self.gezeigt |= !t.is_empty();
        stueck(t);
    }

    fn zeile(&mut self, zeile: &str, stueck: &mut dyn FnMut(&str)) -> Result<bool, String> {
        // Anything that is not one of its JSON lines is not ours to read.
        let Ok(v) = serde_json::from_str::<Value>(zeile) else {
            return Ok(false);
        };
        match v["type"].as_str() {
            Some("system") if v["subtype"] == "init" => {
                self.merke_modell(&v["model"]);
                let lern = v["mcp_servers"]
                    .as_array()
                    .and_then(|l| l.iter().find(|s| s["name"] == SERVER));
                if lern.is_some_and(|s| s["status"] == "failed") {
                    return Err(MCP_KAPUTT.into());
                }
            }
            // Only the tutor itself speaks into the window, no subagent.
            Some("stream_event") if v["parent_tool_use_id"].is_null() => {
                let e = &v["event"];
                match e["type"].as_str() {
                    Some("message_start") => self.merke_modell(&e["message"]["model"]),
                    Some("content_block_start") if e["content_block"]["type"] == "text" => {
                        self.puffer_leeren(stueck);
                        self.neuer_block = true;
                        let index = e["index"].as_u64().unwrap_or(0);
                        let runde = &self.aufrufe[self.runde_ab..];
                        let hatte_fehler = self.aufrufe.iter().any(|(_, _, a)| a.abgelehnt);
                        let nach_schreiben = !runde.is_empty()
                            && runde.iter().all(|(_, _, a)| {
                                !a.abgelehnt
                                    && skills::werkzeug(&a.werkzeug)
                                        .is_some_and(|w| w.klasse != Klasse::Lesen)
                            });
                        let pruefe_weiter_block = self.aufrufe.is_empty()
                            && self.text.trim().is_empty()
                            && !self.vorher_antwort.trim().is_empty();
                        let pruefe_wiederholung = pruefe_weiter_block
                            || (nach_schreiben && lern_core::dialog::ist_substantiell(&self.text));
                        if hatte_fehler || pruefe_wiederholung {
                            self.puffer = Some((index, pruefe_wiederholung, String::new()));
                        }
                    }
                    // Writes need no click here, so every call stands in the window as its own line.
                    Some("content_block_start") if e["content_block"]["type"] == "tool_use" => {
                        self.puffer_leeren(stueck);
                        if std::mem::take(&mut self.ergebnis_gesehen) {
                            self.runde_ab = self.aufrufe.len();
                        }
                        let n = e["content_block"]["name"].as_str().unwrap_or("");
                        let n: String = n
                            .strip_prefix("mcp__lern__")
                            .unwrap_or(n)
                            .chars()
                            .filter(|c| c.is_ascii_alphanumeric() || *c == '_')
                            .collect();
                        let liest = skills::werkzeug(&n).is_some_and(|w| w.klasse == Klasse::Lesen);
                        let art = if liest {
                            "Werkzeug"
                        } else {
                            "Werkzeug schreibt"
                        };
                        self.neuer_block = true;
                        self.geschrieben |= !liest;
                        self.block_aufruf = (n == "brett_block")
                            .then(|| (lern_core::Id::new().to_string(), String::new(), 0));
                        let id = e["content_block"]["id"].as_str().unwrap_or("").to_string();
                        let aufruf = Aufruf {
                            werkzeug: n.clone(),
                            start: Instant::now(),
                            fertig: None,
                            vorab: Vec::new(),
                            abgelehnt: false,
                        };
                        let index = e["index"].as_u64().unwrap_or(0);
                        let anfang = || {
                            e["content_block"]["input"]
                                .as_object()
                                .filter(|o| !o.is_empty())
                                .map(|_| e["content_block"]["input"].to_string())
                                .unwrap_or_default()
                        };
                        if lern_core::dialog::ist_brett_schreibwerkzeug(&n) {
                            self.eingabe_puffer = Some((index, id.clone(), anfang()));
                        } else {
                            self.eingabe_puffer = None;
                        }
                        if n == "faehigkeit_holen" {
                            self.holen_puffer = Some((index, id.clone(), anfang()));
                        } else {
                            self.holen_puffer = None;
                        }
                        self.aufrufe.push((id, index, aufruf));
                        // Only shown: kept in the chat, the model would copy it as text next time
                        // instead of calling the tool (audit 0.6, 8). On the API it is never text.
                        self.anhaengen(&format!("*{art}: `{n}`*"), false, stueck);
                        self.neuer_block = true;
                    }
                    Some("content_block_delta") if e["delta"]["type"] == "text_delta" => {
                        let d = e["delta"]["text"].as_str().unwrap_or("");
                        let index = e["index"].as_u64().unwrap_or(0);
                        if let Some((_, _, buf)) =
                            self.puffer.as_mut().filter(|(i, _, _)| *i == index)
                        {
                            buf.push_str(d);
                        } else {
                            self.anhaengen(d, true, stueck);
                        }
                    }
                    Some("content_block_delta") if e["delta"]["type"] == "input_json_delta" => {
                        let teil = e["delta"]["partial_json"].as_str().unwrap_or("");
                        let index = e["index"].as_u64().unwrap_or(0);
                        if let Some((_, _, buf)) =
                            self.eingabe_puffer.as_mut().filter(|(i, _, _)| *i == index)
                        {
                            buf.push_str(teil);
                        }
                        if let Some((_, _, buf)) =
                            self.holen_puffer.as_mut().filter(|(i, _, _)| *i == index)
                        {
                            buf.push_str(teil);
                        }
                        if let Some((id, json, gespielt)) = &mut self.block_aufruf {
                            json.push_str(teil);
                            let v = lern_core::bretter::vorab::vorab(json);
                            let n = v.as_ref().map_or(0, |v| {
                                v["block"]["schritte"].as_array().map_or(0, Vec::len)
                            });
                            if n > *gespielt {
                                *gespielt = n;
                                self.vorab = v.map(|v| (id.clone(), v));
                            }
                        }
                    }
                    Some("message_delta") if e["delta"]["stop_reason"] == "tool_use" => {
                        self.werkzeug_runden += 1;
                    }
                    Some("content_block_stop") => {
                        if self
                            .puffer
                            .as_ref()
                            .is_some_and(|(i, _, _)| Some(*i) == e["index"].as_u64())
                        {
                            self.puffer_leeren(stueck);
                        }
                        if self
                            .eingabe_puffer
                            .as_ref()
                            .is_some_and(|(i, _, _)| Some(*i) == e["index"].as_u64())
                        {
                            if let Some((_, id, json)) = self.eingabe_puffer.take() {
                                if !json.trim().is_empty() {
                                    self.schreib_eingaben.push((id, json));
                                }
                            }
                        }
                        if self
                            .holen_puffer
                            .as_ref()
                            .is_some_and(|(i, _, _)| Some(*i) == e["index"].as_u64())
                        {
                            if let Some((_, id, json)) = self.holen_puffer.take() {
                                if !json.trim().is_empty() {
                                    self.holen_eingaben.push((id, json));
                                }
                            }
                        }
                        if let Some((_, i, a)) = self.aufrufe.last_mut() {
                            if Some(*i) == e["index"].as_u64() && a.fertig.is_none() {
                                a.fertig = Some(Instant::now());
                            }
                        }
                    }
                    _ => {}
                }
            }
            Some("assistant") if v["parent_tool_use_id"].is_null() => {
                let inhalt = v["message"]["content"].as_array().into_iter().flatten();
                for b in inhalt.filter(|b| b["type"] == "tool_use") {
                    let n = b["name"].as_str().unwrap_or("");
                    let n = n.strip_prefix("mcp__lern__").unwrap_or(n);
                    if n == "faehigkeit_holen" {
                        if let Some(id) = b["id"].as_str().filter(|s| !s.is_empty()) {
                            if !self.holen_eingaben.iter().any(|(i, _)| i == id) {
                                self.holen_eingaben
                                    .push((id.to_string(), b["input"].to_string()));
                            }
                        }
                    }
                }
            }
            Some("user") if v["parent_tool_use_id"].is_null() => {
                let inhalt = v["message"]["content"].as_array().into_iter().flatten();
                for r in inhalt.filter(|r| r["type"] == "tool_result") {
                    self.ergebnis_gesehen = true;
                    let id = r["tool_use_id"].as_str();
                    if r["is_error"] == true {
                        if let Some((_, _, a)) = self
                            .aufrufe
                            .iter_mut()
                            .find(|(i, _, _)| Some(i.as_str()) == id)
                        {
                            a.abgelehnt = true;
                        }
                        if let Some(id) = id {
                            if let Some(pos) = self.holen_eingaben.iter().position(|(i, _)| i == id)
                            {
                                self.holen_eingaben.remove(pos);
                            }
                        }
                    } else if let Some(id) = id {
                        if let Some(pos) = self.schreib_eingaben.iter().position(|(i, _)| i == id) {
                            let (_, json_text) = self.schreib_eingaben.remove(pos);
                            self.merke_formel_referenz(&json_text);
                        }
                        if let Some(pos) = self.holen_eingaben.iter().position(|(i, _)| i == id) {
                            let (_, json_text) = self.holen_eingaben.remove(pos);
                            if let Ok(val) = serde_json::from_str::<Value>(&json_text) {
                                if let Some(name) = val["name"]
                                    .as_str()
                                    .map(str::trim)
                                    .filter(|s| !s.is_empty())
                                {
                                    if !self.geholt.iter().any(|g| g == name) {
                                        self.geholt.push(name.to_string());
                                    }
                                }
                            }
                        }
                    }
                }
            }
            Some("result") => {
                self.puffer_leeren(stueck);
                let r = v["result"].as_str().or(v["subtype"].as_str()).unwrap_or("");
                self.ende = Some((v["is_error"].as_bool().unwrap_or(false), r.to_string()));
                self.strukturiert = v.get("structured_output").cloned().filter(Value::is_object);
                // The CLI resumes a cut answer a few times by itself; this is what it says when
                // that did not help either. As an error the text until then would be lost.
                self.zu_lang = v["api_error"] == "max_output_tokens";
                let u = &v["usage"];
                if let Some(n) = u["cache_read_input_tokens"].as_u64() {
                    self.cache_treffer = Some(n);
                }
                if let Some(n) = u["thinking_tokens"]
                    .as_u64()
                    .or_else(|| u["reasoning_tokens"].as_u64())
                {
                    self.thinking_tokens = Some(n);
                }
                self.tokens_ein = u["input_tokens"].as_u64().unwrap_or(0)
                    + u["cache_read_input_tokens"].as_u64().unwrap_or(0)
                    + u["cache_creation_input_tokens"].as_u64().unwrap_or(0);
                self.tokens_aus = u["output_tokens"].as_u64().unwrap_or(0);
            }
            _ => {}
        }
        Ok(true)
    }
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

/// Short per-turn override appended to the user message when `redemenge::witz_erlaubt` triggers,
/// keeping `--system-prompt-file` byte-identical across turns for prompt caching (matches `frei.rs`).
const WITZ_HINWEIS: &str =
    "Abweichend von „diesmal keine Witze“ oben: beim Nachschauen darfst du diesmal eine kurze \
     lockere Bemerkung oder einen kleinen Witz zum Stoff machen, höchstens einen.";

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
    if lern_core::redemenge::witz_erlaubt(wurf) {
        format!("{frage}\n\n{WITZ_HINWEIS}")
    } else {
        frage.to_string()
    }
}

fn merke_geholt_im_chat(tutor: &TutorState, bauen: bool, stand: u64, geholt: &[String]) {
    if !geholt.is_empty()
        && !bauen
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
    let bauen = zweck == crate::tutor_frei::Zweck::Bauen;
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
    let stand = if bauen {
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
    let (argumente, eingabe, dateien, mut skill_kand, mut skill_verdicts, praefix_balken) =
        vorbereitet_mit_bericht(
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
            &skills::gemerkt_fuer_kontext(&vault, &kontext),
            &redemenge.abschnitt(false),
            &system_zusatz,
            didaktik,
            &verlauf_fuer_cli,
            &frage_fuer_modell,
            &bilder,
            &vorlauf.skript_text,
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
    let mut a = tauri::async_runtime::spawn_blocking(move || {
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
    merke_geholt_im_chat(tutor, bauen, stand, &a.geholt);
    if a.tokens_ein > 0 || a.tokens_aus > 0 {
        let _ = kanal_verbrauch.send(TutorStueck {
            verbrauch: Some(crate::tutor::LiveVerbrauch {
                tokens_ein: a.tokens_ein,
                tokens_aus: a.tokens_aus,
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
    }
    crate::inspektor::aufzeichnen_assembler(
        a.modell.as_deref().unwrap_or(modell),
        Some("claude-cli"),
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

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use std::time::{Duration, Instant};

    fn zeilen(z: &[Value]) -> String {
        z.iter().map(|v| format!("{v}\n")).collect()
    }

    fn init(status: &str) -> Value {
        json!({"type": "system", "subtype": "init",
            "mcp_servers": [{"name": "lern", "status": status}]})
    }

    fn start() -> Value {
        json!({"type": "stream_event", "parent_tool_use_id": null,
            "event": {"type": "content_block_start", "content_block": {"type": "text", "text": ""}}})
    }

    fn delta(t: &str) -> Value {
        json!({"type": "stream_event", "parent_tool_use_id": null,
            "event": {"type": "content_block_delta", "delta": {"type": "text_delta", "text": t}}})
    }

    // What CLI 2.1.325 says after its own retries ran out, with `CLAUDE_CODE_MAX_OUTPUT_TOKENS`
    // set low (Z1 rest of 0.7): an error result that names `max_output_tokens`.
    fn zu_lang() -> Value {
        json!({"type": "result", "subtype": "success", "is_error": true,
            "api_error": "max_output_tokens",
            "result": "API Error: Claude's response exceeded the 120 output token maximum."})
    }

    fn ergebnis(fehler: bool, r: &str) -> Value {
        json!({"type": "result", "subtype": "success", "is_error": fehler, "result": r})
    }

    #[test]
    fn verbindung_testen_reads_the_sign_in_of_the_cli() {
        let status = |json: &str| {
            let mut c = Command::new("sh");
            c.args(["-c", &format!("printf '%s' '{json}'; exit 1"), "claude"]);
            anmeldung(c)
        };
        assert_eq!(
            status(r#"{"loggedIn": true, "authMethod": "claude.ai", "subscriptionType": "max"}"#)
                .unwrap(),
            "Angemeldet mit dem Claude-Abo (max)."
        );
        assert_eq!(
            status(r#"{"loggedIn": false}"#).unwrap_err(),
            NICHT_ANGEMELDET
        );
        assert!(status(r#"{"loggedIn": true, "authMethod": "api-key"}"#)
            .unwrap_err()
            .contains("nicht mit einem Claude-Abo"));
        assert_eq!(status("kaputt").unwrap_err(), NICHT_ANGEMELDET);
        assert_eq!(
            anmeldung(Command::new("/gibt/es/nicht/claude")).unwrap_err(),
            NICHT_GEFUNDEN
        );
    }

    /// A stand-in for `claude`: keeps its arguments and stdin, writes the prepared lines.
    struct Schein {
        dir: tempfile::TempDir,
    }

    impl Schein {
        fn neu(ausgabe: &str, rest: &str) -> Self {
            let dir = tempfile::tempdir().unwrap();
            std::fs::write(dir.path().join("strom"), ausgabe).unwrap();
            let skript = format!(
                "printf '%s\\n' \"$@\" > '{d}/argumente'\ncat > '{d}/eingabe'\ncat '{d}/strom'\n{rest}\n",
                d = dir.path().display()
            );
            std::fs::write(dir.path().join("claude.sh"), skript).unwrap();
            Self { dir }
        }

        fn befehl(&self, args: &[String]) -> Command {
            let mut c = Command::new("sh");
            c.arg(self.dir.path().join("claude.sh")).args(args);
            c
        }

        fn datei(&self, n: &str) -> String {
            std::fs::read_to_string(self.dir.path().join(n)).unwrap_or_default()
        }
    }

    const LANG: Duration = Duration::from_secs(30);

    fn laufen(s: &Schein) -> (Result<Antwort, String>, String) {
        let mut live = String::new();
        let r = lauf(
            s.befehl(&[]),
            "Frage",
            &AboState::default(),
            LANG,
            &mut |t| live.push_str(t),
        );
        (r, live)
    }

    /// 0.8, S1: the rounds that called a tool and the first word, for the line in the chat.
    #[test]
    fn a_run_counts_its_tool_rounds_and_notes_its_first_word() {
        let werkzeug = json!({"type": "stream_event", "parent_tool_use_id": null,
            "event": {"type": "content_block_start", "content_block": {"type": "tool_use", "name": "mcp__lern__lies"}}});
        let ende = |grund: &str| {
            json!({"type": "stream_event", "parent_tool_use_id": null,
            "event": {"type": "message_delta", "delta": {"stop_reason": grund}}})
        };
        let vorher = Instant::now();
        let s = Schein::neu(
            &zeilen(&[
                werkzeug.clone(),
                ende("tool_use"),
                werkzeug,
                ende("tool_use"),
                start(),
                delta("Hallo"),
                ende("end_turn"),
                ergebnis(false, "Hallo"),
            ]),
            "",
        );
        let a = laufen(&s).0.unwrap();
        assert_eq!(a.werkzeug_runden, 2);
        assert!(a.erstes_wort.is_some_and(|t| t >= vorher));
        // Only a tool line in the window is no word yet.
        let s = Schein::neu(&zeilen(&[ende("end_turn"), ergebnis(false, "")]), "");
        let a = laufen(&s).0.unwrap();
        assert_eq!((a.werkzeug_runden, a.erstes_wort), (0, None));
    }

    /// MA1: the model the CLI names (`init`, then each `message_start` of the tutor itself) goes
    /// on to the answer; a run that names none says none.
    #[test]
    fn a_run_keeps_the_model_the_cli_named() {
        let mut mit_modell = init("connected");
        mit_modell["model"] = json!("claude-opus-5-5");
        let wechsel = json!({"type": "stream_event", "parent_tool_use_id": null,
            "event": {"type": "message_start", "message": {"model": "claude-sonnet-5-5"}}});
        let fremd = json!({"type": "stream_event", "parent_tool_use_id": "t1",
            "event": {"type": "message_start", "message": {"model": "claude-haiku-5-5"}}});
        let s = Schein::neu(&zeilen(&[mit_modell, ergebnis(false, "Hallo")]), "");
        assert_eq!(
            laufen(&s).0.unwrap().modell.as_deref(),
            Some("claude-opus-5-5")
        );
        let s = Schein::neu(
            &zeilen(&[init("connected"), wechsel, fremd, ergebnis(false, "Hallo")]),
            "",
        );
        assert_eq!(
            laufen(&s).0.unwrap().modell.as_deref(),
            Some("claude-sonnet-5-5")
        );
        let s = Schein::neu(&zeilen(&[init("connected"), ergebnis(false, "Hallo")]), "");
        assert_eq!(laufen(&s).0.unwrap().modell, None);
    }

    /// RM1: an action asked for keeps one sentence over all text blocks; tool lines still show.
    #[test]
    fn an_action_asked_for_is_cut_after_one_sentence() {
        let ereignis =
            |e: Value| json!({"type": "stream_event", "parent_tool_use_id": null, "event": e});
        let block =
            || ereignis(json!({"type": "content_block_start", "content_block": {"type": "text"}}));
        let text = |t: &str| {
            ereignis(
                json!({"type": "content_block_delta", "delta": {"type": "text_delta", "text": t}}),
            )
        };
        let mut strom = Strom {
            ansage: lern_core::redemenge::ansage_zuschnitt(
                lern_core::redemenge::Redemenge::default(),
                "Öffne das Skriptum",
            ),
            ..Strom::default()
        };
        let mut gezeigt = String::new();
        for v in [
            block(),
            text("Ich schau kurz nach."),
            ereignis(
                json!({"type": "content_block_start", "content_block": {"type": "tool_use", "name": "mcp__lern__zeige_pdf"}}),
            ),
            block(),
            text("Hier ist es. Es hat zwölf Kapitel."),
        ] {
            strom
                .zeile(&v.to_string(), &mut |t| gezeigt.push_str(t))
                .unwrap();
        }
        assert_eq!(strom.text, "Ich schau kurz nach.");
        assert!(
            gezeigt.contains("zeige_pdf") && !gezeigt.contains("zwölf"),
            "{gezeigt}"
        );
    }

    /// 0.8, S5 (Mitspielen): while `brett_block` is written, each new step that can play goes to
    /// the app once, under one ID per call; another tool gives nothing.
    #[test]
    fn a_block_being_written_hands_on_each_new_step_that_can_play() {
        let werkzeug = |n: &str| {
            json!({"type": "stream_event", "parent_tool_use_id": null,
            "event": {"type": "content_block_start", "content_block": {"type": "tool_use", "name": n}}})
        };
        let teil = |t: &str| {
            json!({"type": "stream_event", "parent_tool_use_id": null,
            "event": {"type": "content_block_delta", "delta": {"type": "input_json_delta", "partial_json": t}}})
        };
        let mut strom = Strom::default();
        let mut gesehen: Vec<(String, usize)> = Vec::new();
        let zeile = |strom: &mut Strom, gesehen: &mut Vec<(String, usize)>, v: Value| {
            strom.zeile(&v.to_string(), &mut |_| {}).unwrap();
            if let Some((id, v)) = strom.vorab.take() {
                gesehen.push((id, v["block"]["schritte"].as_array().unwrap().len()));
            }
        };
        zeile(&mut strom, &mut gesehen, werkzeug("mcp__lern__lies"));
        zeile(
            &mut strom,
            &mut gesehen,
            teil(r#"{"block": {"schritte": [{"kachel": "01M86QDGKQF4RREN9RMBW3733V"}"#),
        );
        assert!(gesehen.is_empty());
        zeile(&mut strom, &mut gesehen, werkzeug("mcp__lern__brett_block"));
        for t in [
            r#"{"block": {"schritte": [{"kachel": 1}, {"kachel": 2}"#,
            r#"]}, "elemente": [{"art": "text", "text": "a"}"#,
            r#", {"art": "text","#,
            r#" "text": "b"}"#,
            "]}",
        ] {
            zeile(&mut strom, &mut gesehen, teil(t));
        }
        assert_eq!(gesehen.len(), 2, "{gesehen:?}");
        assert_eq!((gesehen[0].1, gesehen[1].1), (1, 2));
        assert_eq!(gesehen[0].0, gesehen[1].0);
        // The next call is another block.
        zeile(&mut strom, &mut gesehen, werkzeug("mcp__lern__brett_block"));
        zeile(
            &mut strom,
            &mut gesehen,
            teil(r#"{"block": {"schritte": [{"kachel": "01M86QDGKQF4RREN9RMBW3733V"}, "#),
        );
        assert!(
            gesehen.len() == 3 && gesehen[2].0 != gesehen[0].0,
            "{gesehen:?}"
        );
    }

    /// 0.8, N3 (test 27. 11.: first stroke only with the whole block in 9 of 10 questions). Without
    /// fine-grained tool streaming the API sends each parameter of a call in one piece once it is
    /// generated: `block` whole, then `elemente` whole, and with that the call is complete. A step
    /// whose tile is new can then never play ahead; only one pointing at a tile that lies does.
    #[test]
    fn a_call_sent_one_parameter_at_a_time_plays_ahead_only_on_tiles_that_lie() {
        let start = json!({"type": "stream_event", "parent_tool_use_id": null,
            "event": {"type": "content_block_start", "content_block": {"type": "tool_use", "name": "mcp__lern__brett_block"}}});
        let teil = |t: &str| {
            json!({"type": "stream_event", "parent_tool_use_id": null,
            "event": {"type": "content_block_delta", "delta": {"type": "input_json_delta", "partial_json": t}}})
        };
        let gespielt = |stuecke: &[&str]| {
            let mut strom = Strom::default();
            strom.zeile(&start.to_string(), &mut |_| {}).unwrap();
            stuecke
                .iter()
                .map(|t| {
                    strom.zeile(&teil(t).to_string(), &mut |_| {}).unwrap();
                    strom.vorab.take().is_some()
                })
                .collect::<Vec<_>>()
        };
        let neu = [
            r#"{"block": {"schritte": [{"kachel": 1, "satz": "a"}, {"kachel": 2, "satz": "b"}]}"#,
            r#", "elemente": [{"art": "text", "text": "x"}, {"art": "text", "text": "y"}]}"#,
        ];
        assert_eq!(gespielt(&neu), [false, false]);
        let liegt = [
            r#"{"block": {"schritte": [{"kachel": "01M86QDGKQF4RREN9RMBW3733V", "satz": "a"}, {"kachel": 1, "satz": "b"}]}"#,
            r#", "elemente": [{"art": "text", "text": "x"}]}"#,
        ];
        assert_eq!(gespielt(&liegt), [true, false]);
        // Streamed as written, the first new tile plays as soon as it is there.
        let fein = [
            r#"{"block": {"schritte": [{"kachel": 1, "satz": "a"}, {"kachel": 2, "satz": "b"}]}"#,
            r#", "elemente": [{"art": "text", "text": "x"}"#,
            r#", {"art": "text", "text": "y"}"#,
            "]}",
        ];
        assert_eq!(gespielt(&fein), [false, true, true, false]);
    }

    /// 0.8, N3 (Prüfer, #892): per call when it began, when its input was complete, when each
    /// step went ahead and whether the tool refused it, so the next test can tell the tutor's time
    /// from the playing.
    #[test]
    fn each_call_keeps_when_it_came_what_went_ahead_and_whether_it_was_refused() {
        let ereignis =
            |e: Value| json!({"type": "stream_event", "parent_tool_use_id": null, "event": e});
        let start = |i: u64, id: &str, n: &str| {
            ereignis(json!({"type": "content_block_start", "index": i,
                "content_block": {"type": "tool_use", "id": id, "name": n}}))
        };
        let stopp = |i: u64| ereignis(json!({"type": "content_block_stop", "index": i}));
        let ergebnis = |id: &str, fehler: bool| {
            json!({"type": "user", "parent_tool_use_id": null, "message": {"role": "user",
                "content": [{"type": "tool_result", "tool_use_id": id, "is_error": fehler, "content": "x"}]}})
        };
        let mut strom = Strom::default();
        let zeile = |strom: &mut Strom, v: Value| strom.zeile(&v.to_string(), &mut |_| {}).unwrap();
        zeile(&mut strom, start(1, "t1", "mcp__lern__lies"));
        zeile(&mut strom, stopp(1));
        zeile(&mut strom, ergebnis("t1", false));
        zeile(&mut strom, start(0, "t2", "mcp__lern__brett_block"));
        // The app showed the first preview with two steps, then one with a third.
        strom.vorab_gezeigt(2);
        strom.vorab_gezeigt(3);
        zeile(&mut strom, stopp(0));
        zeile(&mut strom, ergebnis("t2", true));
        zeile(&mut strom, start(0, "t3", "mcp__lern__brett_block"));
        let a = &strom.aufrufe;
        let namen: Vec<_> = a.iter().map(|(_, _, x)| x.werkzeug.as_str()).collect();
        assert_eq!(namen, ["lies", "brett_block", "brett_block"]);
        let (lies, block, offen) = (&a[0].2, &a[1].2, &a[2].2);
        assert!(lies.fertig.is_some() && !lies.abgelehnt && lies.vorab.is_empty());
        assert!(block.fertig.is_some() && block.abgelehnt && block.vorab.len() == 3);
        assert!(block.start <= block.vorab[0] && block.vorab[2] <= block.fertig.unwrap());
        assert!(offen.fertig.is_none() && !offen.abgelehnt);
        // In ms from the start of the turn, as the chat writes them.
        let beginn = lies.start;
        let a: Vec<_> = strom.aufrufe.into_iter().map(|(_, _, x)| x).collect();
        let zeiten = aufrufzeiten(beginn, &a);
        assert_eq!((zeiten[0].start_ms, zeiten[1].vorab_ms.len()), (0, 3));
        assert!(zeiten[1].abgelehnt && zeiten[2].fertig_ms.is_none());
    }

    #[test]
    fn the_free_question_asks_the_cli_to_stream_tool_input_as_written() {
        let b = frei_befehl();
        let envs: Vec<_> = b.get_envs().collect();
        assert!(
            envs.contains(&(
                std::ffi::OsStr::new(FEIN_STREAMEN),
                Some(std::ffi::OsStr::new("1"))
            )),
            "{envs:?}"
        );
    }

    #[test]
    fn the_call_has_only_the_tutor_role_of_the_bridge_and_keeps_no_session() {
        let mcp = mcp_konfig(
            &PathBuf::from("/opt/lern-mcp"),
            &PathBuf::from("/v ault"),
            "Danke, passt.",
            None,
            false,
            false,
            None,
            None,
            &Fachgrenze::default(),
            &[],
        );
        let v: Value = serde_json::from_str(&mcp).unwrap();
        assert_eq!(v["mcpServers"]["lern"]["command"], "/opt/lern-mcp");
        // One catalog: the role offers the tools of `skills`, as the API key gets them.
        assert_eq!(
            v["mcpServers"]["lern"]["args"],
            json!(["--vault", "/v ault", "--rolle", "tutor"])
        );
        // Active whiteboard without explicit PDF request passes `--kein-zeige-pdf`.
        let brett_mcp = mcp_konfig(
            &PathBuf::from("/opt/lern-mcp"),
            &PathBuf::from("/v"),
            "wie würdest du diese Hausaufgabe aufbauen?",
            None,
            false,
            true,
            None,
            None,
            &Fachgrenze::default(),
            &[],
        );
        let vb: Value = serde_json::from_str(&brett_mcp).unwrap();
        assert_eq!(
            vb["mcpServers"]["lern"]["args"],
            json!(["--vault", "/v", "--rolle", "tutor", "--kein-zeige-pdf"])
        );
        // The file open beside the board goes along as JSON the role reads back.
        let begleit = Begleit {
            datei: "T3/Skriptum.pdf".into(),
            seite: Some(4),
            ..Begleit::default()
        };
        let mcp_begleit = mcp_konfig(
            &PathBuf::from("/opt/lern-mcp"),
            &PathBuf::from("/v"),
            "Was heißt das?",
            None,
            false,
            false,
            Some(&begleit),
            None,
            &Fachgrenze::default(),
            &[],
        );
        let vb: Value = serde_json::from_str(&mcp_begleit).unwrap();
        let args = vb["mcpServers"]["lern"]["args"].as_array().unwrap();
        assert_eq!(args[args.len() - 2], "--begleit");
        let zurueck: Begleit =
            serde_json::from_str(args.last().unwrap().as_str().unwrap()).unwrap();
        assert_eq!(zurueck, begleit);
        // The kind of his question goes to the role, which holds it for the first block (#566),
        // and how exact it asks for (Z1d-K, review finding 6).
        let mit = mcp_konfig(
            &PathBuf::from("/opt/lern-mcp"),
            &PathBuf::from("/v"),
            "Was ist der Unterschied zwischen Spin und Bahndrehimpuls, kurz?",
            Some(1_700_000_000_000),
            true,
            true,
            None,
            Some("01JOPENFILE000000000000000"),
            &Fachgrenze {
                aktiv: Some("19-Optik".into()),
                erlaubt: vec!["05-Ex III".into()],
            },
            &[],
        );
        let v: Value = serde_json::from_str(&mit).unwrap();
        assert_eq!(
            v["mcpServers"]["lern"]["args"],
            json!([
                "--vault",
                "/v",
                "--rolle",
                "tutor",
                "--art",
                "vergleich",
                "--genauigkeit",
                "kurz",
                "--seit",
                "1700000000000",
                "--ohne-buehne",
                "--offene-datei",
                "01JOPENFILE000000000000000",
                "--cortex=19-Optik",
                "--cortex-erlaubt=05-Ex III"
            ])
        );
        let sys = TempDatei::schreiben("system", "txt", "SYS").unwrap();
        let mcp_datei = TempDatei::schreiben("mcp", "json", &mcp).unwrap();
        let a = argumente("opus", "low", mcp_datei.pfad(), sys.pfad());
        let nach = |f: &str| a[a.iter().position(|x| x == f).unwrap() + 1].clone();
        assert_eq!(nach("--tools"), "");
        assert_eq!(nach("--allowedTools"), "mcp__lern");
        assert_eq!(nach("--permission-mode"), "dontAsk");
        assert_eq!(nach("--setting-sources"), "");
        assert_eq!(nach("--model"), "opus");
        // Test point 38: the effort of the tutor window reaches the subscription too.
        assert_eq!(nach("--effort"), "low");
        assert_eq!(std::fs::read_to_string(nach("--mcp-config")).unwrap(), mcp);
        assert!(!a.contains(&"--system-prompt".into()));
        assert_eq!(
            std::fs::read_to_string(nach("--system-prompt-file")).unwrap(),
            "SYS"
        );
        assert!(a.contains(&"--strict-mcp-config".into()) && a.contains(&"-p".into()));
        assert!(a.contains(&"--no-session-persistence".into()));
        assert!(!a.contains(&"--resume".into()));
    }

    #[test]
    fn claude_gets_nothing_that_moves_it_off_the_subscription() {
        // Only names and removals are compared: no value of the app's environment is read.
        let c = claude();
        assert!(c.get_program().to_string_lossy().ends_with("claude"));
        let weg: Vec<_> = c
            .get_envs()
            .map(|(k, v)| (k.to_string_lossy().into_owned(), v.is_none()))
            .collect();
        assert_eq!(
            weg.len(),
            FREMDE_ABRECHNUNG.len(),
            "only removals, nothing set"
        );
        assert!(weg.iter().all(|(_, entfernt)| *entfernt));
        for v in [
            "ANTHROPIC_API_KEY",
            "ANTHROPIC_AUTH_TOKEN",
            "ANTHROPIC_BASE_URL",
        ] {
            assert!(weg.iter().any(|(k, _)| k == v), "{v} stays");
        }
        for v in [
            "HOME",
            "PATH",
            "LANG",
            "XDG_CONFIG_HOME",
            "CLAUDE_CODE_OAUTH_TOKEN",
        ] {
            assert!(!weg.iter().any(|(k, _)| k == v), "{v} is needed");
        }
        let t = AboTransport::neu("opus", "mittel", Path::new("/d"), Arc::default());
        assert_eq!((t.befehl)().get_envs().count(), FREMDE_ABRECHNUNG.len());
    }

    /// 0.6.1: from the desktop menu `PATH` lacks `~/.local/bin`, where the installer puts `claude`.
    #[test]
    fn claude_is_found_in_the_home_when_path_lacks_it() {
        let home = tempfile::tempdir().unwrap();
        let bin = home.path().join(".local/bin");
        std::fs::create_dir_all(&bin).unwrap();
        let leer = tempfile::tempdir().unwrap();
        let path = std::env::join_paths([leer.path()]).unwrap();
        assert_eq!(
            claude_programm(Some(&path), Some(home.path())),
            Path::new("claude"),
            "nothing anywhere: the plain name, so the error says it is missing"
        );
        std::fs::write(bin.join("claude"), "").unwrap();
        assert_eq!(
            claude_programm(Some(&path), Some(home.path())),
            bin.join("claude")
        );
        std::fs::write(leer.path().join("claude"), "").unwrap();
        assert_eq!(
            claude_programm(Some(&path), Some(home.path())),
            Path::new("claude"),
            "PATH goes first"
        );
    }

    /// Testpunkt 41: a chat begun on the API key goes on here, as the same tutor.
    #[test]
    fn the_chat_from_the_log_and_the_system_text_of_the_api_go_to_the_cli() {
        let verlauf = [
            Austausch {
                frage: "Was ist ein Gitter?".into(),
                antwort: "Viele Spalte.".into(),
            },
            Austausch {
                frage: "Ohne Antwort".into(),
                antwort: String::new(),
            },
        ];
        let wahl = skills::waehle(skills::FREI);
        let nutzer = skills::NutzerGedaechtnis {
            global: vec!["Achsen größer.".into()],
            cortex: Some("Optik".into()),
            cortex_regeln: vec!["Erst ein Strahlendiagramm skizzieren.".into()],
        };
        let (a, eingabe, _sys) = vorbereitet(
            "opus",
            "medium",
            "MCP",
            &wahl,
            "Ansicht: faecher",
            &nutzer,
            "",
            &verlauf,
            "  Und der Abstand?  ",
            &[],
        )
        .unwrap();
        // What he asked to remember (Layer 2: global + Cortex) goes along, as on the API key,
        // while per-turn view context moves to stdin so `--system-prompt-file` stays cache-stable.
        let system_pfad = &a[a.iter().position(|x| x == "--system-prompt-file").unwrap() + 1];
        let system = std::fs::read_to_string(system_pfad).unwrap();
        assert_eq!(system, skills::system_text_schichten(&wahl, "", &nutzer));
        assert!(system.contains("Erst ein Strahlendiagramm skizzieren."));
        assert_eq!(
            eingabe,
            format!(
                "### Lernender\nWas ist ein Gitter?\n\n### Tutor\nViele Spalte.\n\n\
                 ### Lernender\nOhne Antwort\n\n### Tutor\n(Keine Antwort.)\n\n\
                 ### Lernender\nUnd der Abstand?{}{}\n\nSchreib jetzt die nächste Antwort des Tutors.",
                skills::ANSICHT_KOPF,
                lern_core::dialog::datenblock("ansicht", "Ansicht: faecher"),
            )
        );
        assert!(!a.contains(&"--input-format".into()));
        // A first question has no history, and nothing of it reads as a switch.
        let leer = skills::NutzerGedaechtnis::default();
        let (a, eingabe, _sys2) = vorbereitet(
            "opus",
            "medium",
            "MCP",
            &wahl,
            "",
            &leer,
            "",
            &[],
            "--resume x",
            &[],
        )
        .unwrap();
        assert!(eingabe.starts_with("### Lernender\n--resume x\n\n"));
        assert!(!a.contains(&"--resume".into()) && !a.iter().any(|x| x.contains("resume x")));
    }

    #[test]
    fn with_a_pen_picture_the_cli_gets_stream_json_and_an_image_block() {
        let foto = lern_core::korrektur::Foto {
            medientyp: "image/png".into(),
            daten: "AAAA".into(),
        };
        let wahl = skills::waehle(skills::FREI);
        let leer = skills::NutzerGedaechtnis::default();
        let (ohne_args, ohne_ein, _ohne_sys) = vorbereitet(
            "opus",
            "medium",
            "MCP",
            &wahl,
            "K",
            &leer,
            "",
            &[],
            "Stimmt das?",
            &[],
        )
        .unwrap();
        let (mit_args, mit_ein, _mit_sys) = vorbereitet(
            "opus",
            "medium",
            "MCP",
            &wahl,
            "K",
            &leer,
            "",
            &[],
            "Stimmt das?",
            std::slice::from_ref(&foto),
        )
        .unwrap();
        assert_eq!(ohne_args.len() + 2, mit_args.len());
        for (i, (a, b)) in ohne_args.iter().zip(mit_args.iter()).enumerate() {
            if i > 0
                && matches!(
                    ohne_args[i - 1].as_str(),
                    "--system-prompt-file" | "--mcp-config"
                )
            {
                assert_eq!(
                    std::fs::read_to_string(a).unwrap(),
                    std::fs::read_to_string(b).unwrap()
                );
            } else {
                assert_eq!(a, b);
            }
        }
        assert_eq!(
            &mit_args[ohne_args.len()..],
            &["--input-format".to_string(), "stream-json".to_string()]
        );
        let zeile: Value = serde_json::from_str(mit_ein.trim_end()).unwrap();
        assert_eq!(zeile["type"], "user");
        assert_eq!(zeile["message"]["role"], "user");
        let inhalt = zeile["message"]["content"].as_array().unwrap();
        assert_eq!(inhalt.len(), 2);
        assert_eq!(inhalt[0], json!({"type": "text", "text": ohne_ein}));
        assert_eq!(
            inhalt[1],
            json!({
                "type": "image",
                "source": {"type": "base64", "media_type": "image/png", "data": "AAAA"}
            })
        );
    }

    #[test]
    fn vorbereitet_mit_zusatz_keeps_effort_and_appends_guardrails() {
        let wahl = skills::waehle(skills::FREI);
        let leer = skills::NutzerGedaechtnis::default();
        let zusatz =
            "\n\n# Modell-Leitplanken\n- Keine doppelte Zusammenfassung nach Werkzeugaufrufen.";
        for effort in ["low", "medium", "high"] {
            let (args, _, _sys) = vorbereitet_mit_zusatz(
                "claude-sonnet-5-5",
                effort,
                "MCP",
                &wahl,
                "",
                &leer,
                "",
                zusatz,
                None,
                &[],
                "Test",
                &[],
            )
            .unwrap();
            let e_idx = args.iter().position(|x| x == "--effort").unwrap();
            assert_eq!(args[e_idx + 1], effort);
            let s_idx = args
                .iter()
                .position(|x| x == "--system-prompt-file")
                .unwrap();
            assert!(std::fs::read_to_string(&args[s_idx + 1])
                .unwrap()
                .ends_with(zusatz));
        }
    }

    #[test]
    fn pruefe_abo_antwort_strips_pseudofragen_and_logs_guardrail_warnings() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        let log = || std::fs::read_to_string(lern_core::applog::pfad(&v)).unwrap();
        let mut d = lern_core::didaktik_policy::DidaktikState::neu(
            "Optik",
            &lern_core::didaktik_policy::LernProfil::default(),
        );
        d.schritt(&lern_core::didaktik_policy::ZugEreignis::default());
        let lang = format!("{}. Alles klar?", vec!["Licht"; 161].join(" "));
        let mut a = Antwort {
            text: lang,
            strukturiert: None,
            geschrieben: false,
            unterdrueckt: false,
            zu_lang: false,
            erstes_wort: None,
            werkzeug_runden: 0,
            aufrufe: Vec::new(),
            modell: None,
            cache_treffer: None,
            thinking_tokens: None,
            tokens_ein: 0,
            tokens_aus: 0,
            geholt: Vec::new(),
        };
        pruefe_abo_antwort(&v, &mut a, Some(&d));
        assert!(!a.text.contains("Alles klar?"), "{}", a.text);
        let erstes = log();
        assert!(erstes.contains("Pseudofrage entfernt"), "{erstes}");
        assert!(erstes.contains("Wortlimit überschritten"), "{erstes}");

        let mut leer = Antwort {
            text: FREI_OHNE_ANTWORT.into(),
            ..a
        };
        pruefe_abo_antwort(&v, &mut leer, Some(&d));
        assert_eq!(leer.text, FREI_OHNE_ANTWORT);

        let mut zu_lang = Antwort {
            text: "Alles klar?".into(),
            zu_lang: true,
            ..leer
        };
        pruefe_abo_antwort(&v, &mut zu_lang, Some(&d));
        assert_eq!(log(), erstes);

        let mut nur_pseudo = Antwort {
            text: "Alles klar?".into(),
            zu_lang: false,
            ..zu_lang
        };
        let verdicts_unveraendert = pruefe_abo_antwort(&v, &mut nur_pseudo, Some(&d));
        assert_eq!(nur_pseudo.text, "Alles klar?");
        assert_eq!(log().matches("Pseudofrage entfernt").count(), 2);
        assert!(
            verdicts_unveraendert
                .iter()
                .all(|v| v.aktion != lern_core::assembler_abgleich::SteuerungsAktion::Rewrite),
            "unchanged text must not emit REWRITE: {verdicts_unveraendert:?}"
        );
        assert!(verdicts_unveraendert
            .iter()
            .any(|v| v.regel == "didaktik:pseudofrage_beobachtet"));
    }

    #[test]
    fn abo_tools_praefix_hash_bleibt_trotz_wechselndem_seit_zeitstempel_stabil() {
        let dir = tempfile::tempdir().unwrap();
        let wahl = skills::waehle(skills::FREI);
        let grenze = Fachgrenze::default();
        let mcp1 = mcp_konfig(
            Path::new("lern-mcp"),
            dir.path(),
            "",
            Some(1_700_000_000_000),
            false,
            false,
            None,
            None,
            &grenze,
            &wahl,
        );
        let mcp2 = mcp_konfig(
            Path::new("lern-mcp"),
            dir.path(),
            "",
            Some(1_700_000_010_000),
            false,
            false,
            None,
            None,
            &grenze,
            &wahl,
        );
        assert_ne!(mcp1, mcp2, "--seit timestamps differ in CLI config");

        let (_, _, _d1, _, _, balken1) = vorbereitet_mit_bericht(
            "claude-sonnet-4-5",
            "low",
            &mcp1,
            &wahl,
            false,
            false,
            "",
            &skills::NutzerGedaechtnis::default(),
            "",
            "",
            None,
            &[],
            "Frage 1",
            &[],
            "",
        )
        .unwrap();
        let (_, _, _d2, _, _, balken2) = vorbereitet_mit_bericht(
            "claude-sonnet-4-5",
            "low",
            &mcp2,
            &wahl,
            false,
            false,
            "",
            &skills::NutzerGedaechtnis::default(),
            "",
            "",
            None,
            &[],
            "Frage 2",
            &[],
            "",
        )
        .unwrap();

        assert_eq!(balken1[0].sha256_hex, balken2[0].sha256_hex);
        assert!(balken1[0].bytes > 0);
        let diff = lern_core::assembler_abgleich::vergleiche_prompt_cache(
            1,
            "claude-sonnet-4-5",
            "claude-sonnet-4-5",
            &balken1,
            &balken2,
            &[],
            &[],
            10_000,
            lern_core::assembler_abgleich::PROMPT_CACHE_TTL_MS,
        );
        assert_eq!(
            diff.diagnose,
            lern_core::assembler_abgleich::CacheDiagnose::Gruen
        );
        assert_eq!(diff.erster_bruch, None);

        // `karte_zeigen` is excluded by `MCP_OHNE_WEG`; toggling `ohne_buehne` or `kein_zeige_pdf`
        // must surface as a real `Tools` prefix break.
        assert!(skills::werkzeuge_von(&wahl)
            .iter()
            .any(|w| w.name == "karte_zeigen"));
        let gefiltert =
            lern_mcp::tutor::mcp_rolle_werkzeuge(&lern_core::profil::TUTOR, &wahl, false, false);
        assert!(gefiltert.iter().all(|w| w.name != "karte_zeigen"));
        assert!(gefiltert.iter().any(|w| w.name == "zeige_pdf"));

        let (_, _, _d_ohne_buehne, _, _, balken_ohne_buehne) = vorbereitet_mit_bericht(
            "claude-sonnet-4-5",
            "low",
            &mcp1,
            &wahl,
            true,
            false,
            "",
            &skills::NutzerGedaechtnis::default(),
            "",
            "",
            None,
            &[],
            "Frage 3",
            &[],
            "",
        )
        .unwrap();
        assert_ne!(balken1[0].sha256_hex, balken_ohne_buehne[0].sha256_hex);
        let diff_buehne = lern_core::assembler_abgleich::vergleiche_prompt_cache(
            1,
            "claude-sonnet-4-5",
            "claude-sonnet-4-5",
            &balken1,
            &balken_ohne_buehne,
            &[],
            &[],
            10_000,
            lern_core::assembler_abgleich::PROMPT_CACHE_TTL_MS,
        );
        assert_eq!(
            diff_buehne.diagnose,
            lern_core::assembler_abgleich::CacheDiagnose::Rot
        );
        assert_eq!(
            diff_buehne.erster_bruch,
            Some(lern_core::assembler_abgleich::PraefixAbschnittId::Tools)
        );

        let (_, _, _d_kein_pdf, _, _, balken_kein_pdf) = vorbereitet_mit_bericht(
            "claude-sonnet-4-5",
            "low",
            &mcp1,
            &wahl,
            false,
            true,
            "",
            &skills::NutzerGedaechtnis::default(),
            "",
            "",
            None,
            &[],
            "Frage 4",
            &[],
            "",
        )
        .unwrap();
        assert_ne!(balken1[0].sha256_hex, balken_kein_pdf[0].sha256_hex);
        assert!(balken_kein_pdf[0].bytes < balken1[0].bytes);
    }

    #[test]
    fn abo_datei_austausch_bleibt_aus_g5_aber_bricht_verlauf_cache_diff_ehrlich() {
        let dir = tempfile::tempdir().unwrap();
        let wahl = skills::waehle(skills::FREI);
        let grenze = Fachgrenze::default();
        let mcp = mcp_konfig(
            Path::new("lern-mcp"),
            dir.path(),
            "",
            Some(1_700_000_000_000),
            false,
            false,
            None,
            None,
            &grenze,
            &wahl,
        );
        let t0 = Austausch {
            frage: "Was ist Energie?".into(),
            antwort: "Erhaltungsgröße.".into(),
        };
        let t1 = Austausch {
            frage: "Und Impuls?".into(),
            antwort: "p = m*v.".into(),
        };
        let datei_a = Austausch {
            frage: "<datei>Inhalt von A.md</datei>".into(),
            antwort: "Gelesen.".into(),
        };
        let datei_b = Austausch {
            frage: "<datei>Inhalt von B.md</datei>".into(),
            antwort: "Gelesen.".into(),
        };

        // Turn 1: [T0, datei(A.md)] -> G5 counts only T0, while verlauf_hashes covers both.
        let (cli1, hashes1, kand1) = abo_verlauf_mit_datei(vec![t0.clone()], Some(datei_a.clone()));
        assert_eq!(kand1.len(), 1);
        assert_eq!(hashes1.len(), 2);
        let (_, _, _d1, _, _, balken1) = vorbereitet_mit_bericht(
            "claude-sonnet-4-5",
            "low",
            &mcp,
            &wahl,
            false,
            false,
            "",
            &skills::NutzerGedaechtnis::default(),
            "",
            "",
            None,
            &cli1,
            "Frage 1",
            &[],
            "",
        )
        .unwrap();

        // Turn 2a: new exchange T1 shifts `datei(A.md)` from index 1 to index 2 -> Rot at Verlauf.
        let (cli2, hashes2, kand2) = abo_verlauf_mit_datei(vec![t0.clone(), t1], Some(datei_a));
        assert_eq!(kand2.len(), 2);
        assert_eq!(hashes2.len(), 3);
        let (_, _, _d2, _, _, balken2) = vorbereitet_mit_bericht(
            "claude-sonnet-4-5",
            "low",
            &mcp,
            &wahl,
            false,
            false,
            "",
            &skills::NutzerGedaechtnis::default(),
            "",
            "",
            None,
            &cli2,
            "Frage 2",
            &[],
            "",
        )
        .unwrap();
        let diff_verschoben = lern_core::assembler_abgleich::vergleiche_prompt_cache(
            1,
            "claude-sonnet-4-5",
            "claude-sonnet-4-5",
            &balken1,
            &balken2,
            &hashes1,
            &hashes2,
            10_000,
            lern_core::assembler_abgleich::PROMPT_CACHE_TTL_MS,
        );
        assert_eq!(
            diff_verschoben.diagnose,
            lern_core::assembler_abgleich::CacheDiagnose::Rot
        );
        assert_eq!(
            diff_verschoben.erster_bruch,
            Some(lern_core::assembler_abgleich::PraefixAbschnittId::Verlauf)
        );

        // Turn 2b: switching A.md -> B.md with identical `verlauf = [T0]` -> Rot at Verlauf.
        let (cli3, hashes3, _) = abo_verlauf_mit_datei(vec![t0], Some(datei_b));
        let (_, _, _d3, _, _, balken3) = vorbereitet_mit_bericht(
            "claude-sonnet-4-5",
            "low",
            &mcp,
            &wahl,
            false,
            false,
            "",
            &skills::NutzerGedaechtnis::default(),
            "",
            "",
            None,
            &cli3,
            "Frage 2",
            &[],
            "",
        )
        .unwrap();
        let diff_wechsel = lern_core::assembler_abgleich::vergleiche_prompt_cache(
            1,
            "claude-sonnet-4-5",
            "claude-sonnet-4-5",
            &balken1,
            &balken3,
            &hashes1,
            &hashes3,
            10_000,
            lern_core::assembler_abgleich::PROMPT_CACHE_TTL_MS,
        );
        assert_eq!(
            diff_wechsel.diagnose,
            lern_core::assembler_abgleich::CacheDiagnose::Rot
        );
        assert_eq!(
            diff_wechsel.erster_bruch,
            Some(lern_core::assembler_abgleich::PraefixAbschnittId::Verlauf)
        );
    }

    #[test]
    fn an_answer_without_a_word_says_so_in_the_window() {
        let s = Schein::neu(&zeilen(&[init("connected"), ergebnis(false, "")]), "");
        let mut live = String::new();
        let a = nie_leer(laufen(&s).0.unwrap(), &mut |t| live.push_str(t));
        assert_eq!(
            (a.text.as_str(), live.as_str()),
            (FREI_OHNE_ANTWORT, FREI_OHNE_ANTWORT)
        );
        let s = Schein::neu(&zeilen(&[ergebnis(false, "Kurz.")]), "");
        let a = nie_leer(laufen(&s).0.unwrap(), &mut |_| panic!("nothing to add"));
        assert_eq!(a.text, "Kurz.");
        // Only a block on the whiteboard, no word: no break (review of #463).
        let block = json!({"type": "stream_event", "parent_tool_use_id": null, "event": {"type": "content_block_start",
            "content_block": {"type": "tool_use", "id": "t", "name": "mcp__lern__brett_block", "input": {}}}});
        let s = Schein::neu(&zeilen(&[block, ergebnis(false, "")]), "");
        let a = nie_leer(laufen(&s).0.unwrap(), &mut |_| panic!("nothing to add"));
        assert_eq!(a.text, "");
        // Only looking and no word still says it broke off.
        let lies = json!({"type": "stream_event", "parent_tool_use_id": null, "event": {"type": "content_block_start",
            "content_block": {"type": "tool_use", "id": "t", "name": "mcp__lern__lies", "input": {}}}});
        let s = Schein::neu(&zeilen(&[lies, ergebnis(false, "")]), "");
        assert_eq!(
            nie_leer(laufen(&s).0.unwrap(), &mut |_| {}).text,
            FREI_OHNE_ANTWORT
        );
    }

    #[test]
    fn an_answer_cut_off_for_length_keeps_its_text_and_says_so() {
        let s = Schein::neu(
            &zeilen(&[start(), delta("Die Kraft ist"), zu_lang()]),
            "exit 1",
        );
        let (a, mut live) = laufen(&s);
        let a = nie_leer(a.unwrap(), &mut |t| live.push_str(t));
        let soll = format!("Die Kraft ist\n\n{FREI_ZU_LANG}");
        assert_eq!(
            (a.text.as_str(), live.as_str()),
            (soll.as_str(), soll.as_str())
        );
        // Without a word the hint stands alone, not the English line of the CLI.
        let s = Schein::neu(&zeilen(&[zu_lang()]), "exit 1");
        let a = laufen(&s).0.unwrap();
        assert_eq!(nie_leer(a, &mut |_| {}).text, FREI_ZU_LANG);
        // Any other error stays an error.
        let s = Schein::neu(&zeilen(&[ergebnis(true, "kaputt")]), "exit 1");
        assert!(laufen(&s).0.is_err());
    }

    #[test]
    fn the_stream_reaches_the_window_and_the_question_goes_on_stdin() {
        let s = Schein::neu(
            &(zeilen(&[
                init("connected"),
                start(),
                delta("Schau "),
                delta("hin."),
                json!({"type": "stream_event", "parent_tool_use_id": "t1",
                    "event": {"type": "content_block_delta", "delta": {"type": "text_delta", "text": "NEBEN"}}}),
                start(),
                delta("Was siehst du?"),
                ergebnis(false, "Was siehst du?"),
            ]) + "kein json\n"),
            "",
        );
        let mut live = String::new();
        let r = lauf(
            s.befehl(&["-p".into(), "--x".into()]),
            "-- Frage mit Strich",
            &AboState::default(),
            LANG,
            &mut |t| live.push_str(t),
        )
        .unwrap();
        assert_eq!(r.text, "Schau hin.\n\nWas siehst du?");
        assert_eq!(live, r.text);
        assert_eq!(s.datei("eingabe"), "-- Frage mit Strich");
        assert_eq!(s.datei("argumente"), "-p\n--x\n");
    }

    #[test]
    fn without_deltas_the_result_is_the_answer() {
        let s = Schein::neu(&zeilen(&[ergebnis(false, "Kurz.")]), "");
        assert_eq!(laufen(&s).0.unwrap().text, "Kurz.");
    }

    #[test]
    fn every_failure_says_so_calmly() {
        let nicht_da = lauf(
            Command::new("/gibt/es/nicht/claude"),
            "",
            &AboState::default(),
            LANG,
            &mut |_| {},
        );
        assert_eq!(nicht_da.unwrap_err(), NICHT_GEFUNDEN);

        let s = Schein::neu(
            &zeilen(&[ergebnis(true, "Not logged in · Please run /login")]),
            "exit 1",
        );
        assert_eq!(laufen(&s).0.unwrap_err(), NICHT_ANGEMELDET);

        let s = Schein::neu(
            &zeilen(&[ergebnis(true, "Claude AI usage limit reached|1731340800")]),
            "exit 1",
        );
        assert!(laufen(&s).0.unwrap_err().starts_with(LIMIT));

        let s = Schein::neu(&zeilen(&[init("failed")]), "");
        assert_eq!(laufen(&s).0.unwrap_err(), MCP_KAPUTT);

        let s = Schein::neu(
            &zeilen(&[init("connected"), start(), delta("Hal")]),
            "exit 3",
        );
        let (r, live) = laufen(&s);
        assert_eq!(
            r.unwrap_err(),
            "Claude Code hat ohne Antwort aufgehört (Code 3)."
        );
        assert_eq!(
            live, "Hal",
            "what came stays visible until the panel says why"
        );
    }

    #[test]
    fn a_cancel_ends_the_process_for_real() {
        let s = Schein::neu(&zeilen(&[init("connected")]), "exec sleep 30");
        let zustand = Arc::new(AboState::default());
        let z = Arc::clone(&zustand);
        let t = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(300));
            z.abbrechen();
        });
        let los = Instant::now();
        let r = lauf(s.befehl(&[]), "", &zustand, LANG, &mut |_| {});
        t.join().unwrap();
        assert_eq!(r.unwrap_err(), ABGEBROCHEN);
        assert!(los.elapsed() < Duration::from_secs(10));
        assert!(zustand.kinder.lock().unwrap().is_empty());
    }

    /// Ends `claude` and whatever it started (as the CLI starts `lern-mcp`), which may hold the pipes.
    fn abbrechen_nach(s: &Schein, ms: u64) -> (Result<Antwort, String>, Duration) {
        let zustand = Arc::new(AboState::default());
        let z = Arc::clone(&zustand);
        let t = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(ms));
            z.abbrechen();
        });
        let los = Instant::now();
        let r = lauf(s.befehl(&[]), "", &zustand, LANG, &mut |_| {});
        t.join().unwrap();
        (r, los.elapsed())
    }

    #[test]
    fn a_cancel_also_ends_what_claude_started() {
        let s = Schein::neu(&zeilen(&[init("connected")]), "sleep 30 &\nexec sleep 30");
        let (r, dauer) = abbrechen_nach(&s, 300);
        assert_eq!(r.unwrap_err(), ABGEBROCHEN);
        assert!(dauer < Duration::from_secs(10), "{dauer:?}");
    }

    #[test]
    fn a_pre_aborted_run_returns_immediately_without_spawning() {
        let s = Schein::neu(&zeilen(&[init("connected")]), "exec sleep 30");
        let zustand = AboState::default();
        zustand.abbrechen();
        let los = Instant::now();
        let r = lauf(s.befehl(&[]), "", &zustand, LANG, &mut |_| {});
        assert_eq!(r.unwrap_err(), ABGEBROCHEN);
        assert!(
            los.elapsed() < Duration::from_millis(500),
            "{:?}",
            los.elapsed()
        );
        assert!(zustand.kinder.lock().unwrap().is_empty());
    }

    #[test]
    fn repeated_abbrechen_calls_finish_cleanly() {
        let s = Schein::neu(&zeilen(&[init("connected")]), "exec sleep 30");
        let zustand = Arc::new(AboState::default());
        let z = Arc::clone(&zustand);
        let t = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(150));
            for _ in 0..7 {
                z.abbrechen();
            }
        });
        let los = Instant::now();
        let r = lauf(s.befehl(&[]), "", &zustand, LANG, &mut |_| {});
        t.join().unwrap();
        assert_eq!(r.unwrap_err(), ABGEBROCHEN);
        assert!(
            los.elapsed() < Duration::from_secs(5),
            "{:?}",
            los.elapsed()
        );
        assert!(zustand.kinder.lock().unwrap().is_empty());
    }

    #[test]
    fn a_cancel_after_the_answer_keeps_it() {
        let s = Schein::neu(
            &zeilen(&[start(), delta("Fertig."), ergebnis(false, "Fertig.")]),
            "exec sleep 30",
        );
        assert_eq!(abbrechen_nach(&s, 300).0.unwrap().text, "Fertig.");
    }

    #[test]
    fn a_silent_process_is_ended() {
        let s = Schein::neu(&zeilen(&[init("connected")]), "sleep 30 &\nexec sleep 30");
        let zustand = AboState::default();
        let los = Instant::now();
        let r = lauf(
            s.befehl(&[]),
            "",
            &zustand,
            Duration::from_millis(300),
            &mut |_| {},
        );
        assert!(r.unwrap_err().starts_with("Claude Code hat "));
        assert!(los.elapsed() < Duration::from_secs(10));
        assert!(zustand.kinder.lock().unwrap().is_empty());
    }

    #[test]
    fn every_tool_call_shows_in_the_window() {
        let werkzeug = |n: &str| {
            json!({"type": "stream_event", "parent_tool_use_id": null, "event": {"type": "content_block_start",
                "content_block": {"type": "tool_use", "id": "t", "name": n, "input": {}}}})
        };
        let s = Schein::neu(
            &zeilen(&[
                start(),
                delta("Ich schaue."),
                werkzeug("mcp__lern__lies"),
                werkzeug("mcp__lern__blatt_stand"),
                start(),
                delta("Erledigt."),
                ergebnis(false, "Erledigt."),
            ]),
            "",
        );
        let (r, live) = laufen(&s);
        assert_eq!(
            live,
            "Ich schaue.\n\n*Werkzeug: `lies`*\n\n*Werkzeug schreibt: `blatt_stand`*\n\nErledigt."
        );
        // The chat keeps only what the tutor said.
        assert_eq!(r.unwrap().text, "Ich schaue.\n\nErledigt.");
        // A call before any word still stands on its own line in the window.
        let s = Schein::neu(
            &zeilen(&[
                werkzeug("mcp__lern__lies"),
                start(),
                delta("Da."),
                ergebnis(false, "Da."),
            ]),
            "",
        );
        let (r, live) = laufen(&s);
        assert_eq!(live, "*Werkzeug: `lies`*\n\nDa.");
        assert_eq!(r.unwrap().text, "Da.");
    }

    #[test]
    fn claude_gets_a_moment_to_end_on_its_own() {
        // `claude` closes its output and may still be tidying up.
        let s = Schein::neu(
            &zeilen(&[start(), delta("Eins."), ergebnis(false, "Eins.")]),
            "exec 1>&-\nsleep 1\ntouch \"$(dirname \"$0\")/gespeichert\"",
        );
        laufen(&s).0.unwrap();
        assert!(s.dir.path().join("gespeichert").exists(), "it was cut off");
    }

    /// L9 (#1109): the `result` line ends the read; something `claude` left running that still
    /// holds its output (as `lern-mcp` may) no longer keeps the answer waiting.
    #[test]
    fn the_result_line_ends_the_read_not_the_end_of_the_output() {
        let s = Schein::neu(
            &zeilen(&[start(), delta("Eins."), ergebnis(false, "Eins.")]),
            "sleep 30 &",
        );
        let los = Instant::now();
        assert_eq!(laufen(&s).0.unwrap().text, "Eins.");
        assert!(
            los.elapsed() < Duration::from_secs(10),
            "{:?}",
            los.elapsed()
        );
    }

    fn anfrage(tool_choice: Option<Value>) -> Anfrage {
        Anfrage {
            system: "SYS".into(),
            messages: vec![
                json!({"role": "user", "content": "Was ist ein Pendel?"}),
                json!({"role": "assistant", "content": [
                    {"type": "thinking", "thinking": "", "signature": "s"},
                    {"type": "text", "text": "Ich stelle dir eine Aufgabe."},
                    {"type": "tool_use", "id": "t", "name": "aufgabe_stellen", "input": {"frage": "F"}},
                ]}),
                json!({"role": "user", "content": [
                    {"type": "tool_result", "tool_use_id": "t", "content": "gestellt", "is_error": false},
                ]}),
            ],
            tools: Some(
                json!([{"name": "aufgabe_stellen", "description": "stellt eine Aufgabe",
                "input_schema": {"type": "object", "properties": {"frage": {"type": "string"}}}}]),
            ),
            tool_choice,
        }
    }

    #[test]
    fn a_guided_round_asks_for_its_tool_as_data_and_runs_nothing_itself() {
        let a = anfrage(Some(json!({"type": "auto"})));
        let sys = TempDatei::schreiben("system", "txt", &gefuehrt_system(&a)).unwrap();
        let args = gefuehrt_argumente("claude-opus-5-5", "medium", &a, sys.pfad());
        let nach = |f: &str| args[args.iter().position(|x| x == f).unwrap() + 1].clone();
        assert_eq!(nach("--model"), "claude-opus-5-5");
        assert_eq!(nach("--effort"), "medium");
        assert_eq!(nach("--tools"), "");
        assert_eq!(nach("--setting-sources"), "");
        assert!(!args.contains(&"--system-prompt".into()));
        let system = std::fs::read_to_string(nach("--system-prompt-file")).unwrap();
        assert!(system.starts_with("SYS\n\n## Werkzeuge"));
        assert!(system.contains("`aufgabe_stellen`: stellt eine Aufgabe"));
        let schema: Value = serde_json::from_str(&nach("--json-schema")).unwrap();
        assert_eq!(
            schema["properties"]["werkzeug"]["enum"],
            json!(["", "aufgabe_stellen"])
        );
        for weg in ["--mcp-config", "--resume", "--allowedTools"] {
            assert!(!args.contains(&weg.to_string()), "{weg}");
        }
        assert!(args.contains(&"--no-session-persistence".into()));

        // The second round may not call a tool: plain text, no schema.
        let zweite_anfrage = anfrage(Some(json!({"type": "none"})));
        let zweite_sys =
            TempDatei::schreiben("system", "txt", &gefuehrt_system(&zweite_anfrage)).unwrap();
        let zweite = gefuehrt_argumente("m", "low", &zweite_anfrage, zweite_sys.pfad());
        assert!(!zweite.contains(&"--json-schema".into()));
        assert!(!zweite.contains(&"--system-prompt".into()));
        assert_eq!(
            std::fs::read_to_string(
                &zweite[zweite
                    .iter()
                    .position(|x| x == "--system-prompt-file")
                    .unwrap()
                    + 1]
            )
            .unwrap(),
            "SYS"
        );

        let t = abschrift(&a);
        assert!(t.starts_with("### Lernender\nWas ist ein Pendel?\n\n### Tutor\nIch stelle"));
        assert!(t.contains("[Werkzeug `aufgabe_stellen`: {\"frage\":\"F\"}]"));
        assert!(t.contains("[Ergebnis des Werkzeugs: gestellt]"));
        assert!(t.ends_with("Schreib jetzt die nächste Antwort des Tutors."));
    }

    /// #3013: keeps CLI arguments far below Windows' 32,767-char limit (os error 206) even when
    /// the system prompt is larger than 32,767 chars, and cleans up the temp file on drop.
    #[test]
    fn large_system_prompt_uses_temp_file_below_windows_limit() {
        let riesig = "K".repeat(40_000);
        let wahl = skills::waehle(skills::FREI);
        let leer = skills::NutzerGedaechtnis::default();

        // Free/exercise path (`vorbereitet_mit_zusatz`).
        let (args, _, dateien_frei) = vorbereitet_mit_zusatz(
            "claude-sonnet-5-5",
            "medium",
            "{\"mcpServers\":{}}",
            &wahl,
            "",
            &leer,
            "",
            &riesig,
            None,
            &[],
            "Frage",
            &[],
        )
        .unwrap();
        let pfad_frei = dateien_frei.system.pfad().to_path_buf();
        assert!(!args.contains(&"--system-prompt".into()));
        let summe_frei: usize = args.iter().map(|a| a.len() + 1).sum();
        assert!(summe_frei < 4096, "args too long: {summe_frei}");
        assert!(std::fs::read_to_string(&pfad_frei)
            .unwrap()
            .contains(&riesig));
        drop(dateien_frei);
        assert!(!pfad_frei.exists(), "temp prompt file must be cleaned up");

        // Guided path (`gefuehrt_argumente`).
        let a = Anfrage {
            system: riesig.clone(),
            messages: vec![json!({"role": "user", "content": "Hi"})],
            tools: None,
            tool_choice: Some(json!({"type": "none"})),
        };
        let sys_gef = TempDatei::schreiben("system", "txt", &gefuehrt_system(&a)).unwrap();
        let pfad_gef = sys_gef.pfad().to_path_buf();
        let g_args = gefuehrt_argumente("claude-sonnet-5-5", "medium", &a, sys_gef.pfad());
        assert!(!g_args.contains(&"--system-prompt".into()));
        let summe_gef: usize = g_args.iter().map(|a| a.len() + 1).sum();
        assert!(summe_gef < 4096, "guided args too long: {summe_gef}");
        assert_eq!(std::fs::read_to_string(&pfad_gef).unwrap(), riesig);
        drop(sys_gef);
        assert!(
            !pfad_gef.exists(),
            "guided temp prompt file must be cleaned up"
        );
    }

    /// #3029: keeps CLI arguments far below Windows' `cmd.exe` (8,191) and `CreateProcessW`
    /// (32,767) limits even with >50 KB user prompt, >15 KB system prompt, and >15 KB MCP config,
    /// passing prompt via stdin and system/MCP config via temp files cleaned up on drop.
    #[test]
    fn large_prompt_system_and_mcp_stay_off_cli_and_clean_up() {
        let lange_frage = "F".repeat(52_000);
        let langer_kontext = "S".repeat(20_000);
        let erlaubt: Vec<String> = (0..400)
            .map(|i| format!("Fach-{i:03}-Lange-Bezeichnung"))
            .collect();
        let wahl = skills::waehle(skills::FREI);
        let riesiges_mcp = mcp_konfig(
            Path::new("C:\\Users\\example\\AppData\\Local\\brainfog\\lern-mcp.exe"),
            Path::new("C:\\Users\\example\\Documents\\Vault"),
            &lange_frage,
            Some(1_700_000_000_000),
            false,
            false,
            None,
            None,
            &Fachgrenze {
                aktiv: Some("19-Optik".into()),
                erlaubt,
            },
            &wahl,
        );
        assert!(riesiges_mcp.len() > 10_000);
        let leer = skills::NutzerGedaechtnis::default();

        let (args, eingabe, dateien) = vorbereitet_mit_zusatz(
            "claude-sonnet-5-5",
            "medium",
            &riesiges_mcp,
            &wahl,
            &langer_kontext,
            &leer,
            "",
            &langer_kontext,
            None,
            &[],
            &lange_frage,
            &[],
        )
        .unwrap();
        let nach = |f: &str| args[args.iter().position(|x| x == f).unwrap() + 1].clone();
        assert!(
            eingabe.contains(&lange_frage),
            "user prompt must go via stdin"
        );
        assert!(
            eingabe.contains(&langer_kontext),
            "view context must go via stdin"
        );
        assert!(!args.iter().any(|a| a.contains(&lange_frage)));
        assert!(!args.iter().any(|a| a.contains(&langer_kontext)));
        assert!(!args.contains(&"--system-prompt".into()));
        assert!(!nach("--mcp-config").contains("mcpServers"));
        let summe: usize = args.iter().map(|a| a.len() + 1).sum();
        assert!(summe < 4096, "args too long for Windows: {summe}");
        let sys_pfad = PathBuf::from(nach("--system-prompt-file"));
        let mcp_pfad = PathBuf::from(nach("--mcp-config"));
        assert!(std::fs::read_to_string(&sys_pfad)
            .unwrap()
            .contains(&langer_kontext));
        assert_eq!(std::fs::read_to_string(&mcp_pfad).unwrap(), riesiges_mcp);
        drop(dateien);
        assert!(
            !sys_pfad.exists(),
            "system temp file must be removed on drop"
        );
        assert!(!mcp_pfad.exists(), "mcp temp file must be removed on drop");

        // Guided path keeps >50 KB prompt on stdin and >20 KB system prompt in a temp file.
        let a = Anfrage {
            system: langer_kontext.clone(),
            messages: vec![json!({"role": "user", "content": lange_frage})],
            tools: Some(
                json!([{"name": "aufgabe_stellen", "description": "d", "input_schema": {"type": "object"}}]),
            ),
            tool_choice: Some(json!({"type": "auto"})),
        };
        assert!(abschrift(&a).contains(&lange_frage));
        let sys_gef = TempDatei::schreiben("system", "txt", &gefuehrt_system(&a)).unwrap();
        let g_pfad = sys_gef.pfad().to_path_buf();
        let g_args = gefuehrt_argumente("claude-sonnet-5-5", "medium", &a, sys_gef.pfad());
        let g_summe: usize = g_args.iter().map(|x| x.len() + 1).sum();
        assert!(
            g_summe < 4096,
            "guided args too long for Windows: {g_summe}"
        );
        assert!(!g_args.iter().any(|x| x.contains(&lange_frage)));
        assert!(!g_args.iter().any(|x| x.contains(&langer_kontext)));
        drop(sys_gef);
        assert!(!g_pfad.exists(), "guided temp file must be removed on drop");
    }

    #[test]
    fn the_structured_answer_becomes_the_tool_call_of_the_api() {
        let mut fertig = ergebnis(false, "");
        fertig["structured_output"] = json!({"text": "Hier ist sie.", "werkzeug": "aufgabe_stellen", "eingabe": {"frage": "F"}});
        let s = Schein::neu(&zeilen(&[init("connected"), fertig]), "");
        let t = AboTransport {
            ordner: s.dir.path().join("ordner"),
            befehl: {
                let skript = s.dir.path().join("claude.sh");
                Box::new(move || {
                    let mut c = Command::new("sh");
                    c.arg(&skript);
                    c
                })
            },
            ..AboTransport::neu(
                "claude-sonnet-5-5",
                "low",
                s.dir.path(),
                Arc::new(AboState::default()),
            )
        };
        assert!(!t.kostet());
        assert!(!t.streamt_text());
        let mut live = String::new();
        let a = tauri::async_runtime::block_on(
            t.sende(&anfrage(None), &mut |x: &str| live.push_str(x)),
        )
        .unwrap();
        assert_eq!(a.stop, StopGrund::ToolUse);
        assert_eq!(a.werkzeug.as_ref().unwrap().name, "aufgabe_stellen");
        assert_eq!(a.werkzeug.unwrap().eingabe["frage"], "F");
        assert_eq!(a.inhalt[1]["id"], AUFRUF_ID);
        assert_eq!(live, "Hier ist sie.");
        assert!(s.datei("eingabe").starts_with("### Lernender"));
        assert!(s.datei("argumente").contains("--json-schema"));

        // Without a tool: the plain answer, and a calm sentence when it fails.
        let ohne = api_antwort(Antwort {
            text: "Nur Text.".into(),
            strukturiert: None,
            geschrieben: false,
            unterdrueckt: false,
            zu_lang: false,
            erstes_wort: None,
            werkzeug_runden: 0,
            aufrufe: Vec::new(),
            modell: Some("claude-opus-5-5".into()),
            cache_treffer: None,
            thinking_tokens: None,
            tokens_ein: 0,
            tokens_aus: 0,
            geholt: Vec::new(),
        });
        // What the CLI named goes on to the answer, none stays none (MA1).
        assert_eq!(ohne.modell, "claude-opus-5-5");
        assert_eq!((ohne.stop, ohne.werkzeug), (StopGrund::EndTurn, None));
        let fehler = |zeile: Value| {
            let s = Schein::neu(&zeilen(&[zeile]), "exit 1");
            let t = AboTransport {
                befehl: {
                    let skript = s.dir.path().join("claude.sh");
                    Box::new(move || {
                        let mut c = Command::new("sh");
                        c.arg(&skript);
                        c
                    })
                },
                ordner: s.dir.path().into(),
                ..AboTransport::neu("m", "low", s.dir.path(), Arc::new(AboState::default()))
            };
            tauri::async_runtime::block_on(t.sende(&anfrage(None), &mut |_: &str| {}))
                .unwrap_err()
                .to_string()
        };
        assert_eq!(
            fehler(ergebnis(true, "Not logged in · Please run /login")),
            NICHT_ANGEMELDET
        );
        // Cut off, a guided round has no word to keep: a sentence, not a blank turn.
        assert_eq!(fehler(zu_lang()), GEFUEHRT_ZU_LANG);
    }

    #[test]
    fn a_cancel_between_two_rounds_of_a_turn_ends_the_second_one() {
        let s = Schein::neu(&zeilen(&[ergebnis(false, "Erste Runde.")]), "");
        let zustand = Arc::new(AboState::default());
        zustand.abbrechen();
        let t = AboTransport {
            befehl: {
                let skript = s.dir.path().join("claude.sh");
                Box::new(move || {
                    let mut c = Command::new("sh");
                    c.arg(&skript);
                    c
                })
            },
            ..AboTransport::neu("m", "low", s.dir.path(), Arc::clone(&zustand))
        };
        // A new turn starts clean, its rounds run.
        tauri::async_runtime::block_on(t.sende(&anfrage(None), &mut |_: &str| {})).unwrap();
        // "Abbrechen" after round one: round two does not run to its end.
        zustand.abbrechen();
        let e =
            tauri::async_runtime::block_on(t.sende(&anfrage(None), &mut |_: &str| {})).unwrap_err();
        assert_eq!(e.to_string(), ABGEBROCHEN);
    }

    #[test]
    fn abo_transport_forwards_images_as_stream_json() {
        let s = Schein::neu(&zeilen(&[ergebnis(false, "ok")]), "");
        let t = AboTransport {
            befehl: {
                let skript = s.dir.path().join("claude.sh");
                Box::new(move || {
                    let mut c = Command::new("sh");
                    c.arg(&skript);
                    c
                })
            },
            ordner: s.dir.path().into(),
            ..AboTransport::neu("m", "low", s.dir.path(), Arc::new(AboState::default()))
        };
        let a = Anfrage {
            system: "sys".into(),
            messages: vec![json!({
                "role": "user",
                "content": [
                    {"type": "text", "text": "Notiz 1:"},
                    {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": "AAAA"}},
                    {"type": "text", "text": "Notiz 2:"},
                    {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": "BBBB"}}
                ]
            })],
            tools: None,
            tool_choice: None,
        };
        tauri::async_runtime::block_on(t.sende(&a, &mut |_: &str| {})).unwrap();
        assert!(s.datei("argumente").contains("--input-format\nstream-json"));
        let ein: Value = serde_json::from_str(s.datei("eingabe").trim()).unwrap();
        let bloecke = ein["message"]["content"].as_array().unwrap();
        let arten: Vec<&str> = bloecke
            .iter()
            .map(|b| b["type"].as_str().unwrap())
            .collect();
        assert_eq!(arten, ["text", "text", "image", "text", "image", "text"]);
        assert_eq!(bloecke[1]["text"], "Notiz 1:");
        assert_eq!(bloecke[2]["source"]["data"], "AAAA");
        assert_eq!(bloecke[3]["text"], "Notiz 2:");
        assert_eq!(bloecke[4]["source"]["data"], "BBBB");
    }

    #[test]
    fn thinking_and_tool_json_lines_trigger_heartbeat_without_text() {
        let s = Schein::neu(
            &zeilen(&[
                json!({"type": "stream_event", "parent_tool_use_id": null, "event": {"type": "content_block_delta", "delta": {"type": "thinking_delta", "thinking": "Denke..."}}}),
                json!({"type": "stream_event", "parent_tool_use_id": null, "event": {"type": "content_block_delta", "delta": {"type": "input_json_delta", "partial_json": "{\"x\":1}"}}}),
                ergebnis(false, "fertig"),
            ]),
            "",
        );
        let mut gestreamt = String::new();
        let mut pulse = 0usize;
        let a = lauf_innen(
            s.befehl(&[]),
            "frage",
            &AboState::default(),
            0,
            None,
            Duration::from_secs(5),
            None,
            WiederholungRef::default(),
            &mut |t| gestreamt.push_str(t),
            &mut |_, _| false,
            &mut || pulse += 1,
        )
        .unwrap();
        assert_eq!(a.text, "fertig");
        assert!(gestreamt.is_empty());
        assert_eq!(pulse, 3);
    }

    #[cfg(unix)]
    #[test]
    fn grosse_eingabe_mit_paralleler_stdout_ausgabe_deadlockt_nicht() {
        let dir = tempfile::tempdir().unwrap();
        // Script writes >128 KB to stdout before reading stdin to EOF.
        let skript = format!(
            "head -c 131072 /dev/zero | tr '\\0' 'x'; echo; cat > '{d}/eingabe'; echo '{{\"type\":\"result\",\"subtype\":\"success\",\"is_error\":false,\"result\":\"ok\"}}'\n",
            d = dir.path().display()
        );
        let pfad = dir.path().join("claude.sh");
        std::fs::write(&pfad, skript).unwrap();
        let mut cmd = Command::new("sh");
        cmd.arg(&pfad);
        let gross = "A".repeat(256 * 1024);
        let a = lauf(
            cmd,
            &gross,
            &AboState::default(),
            Duration::from_secs(10),
            &mut |_| {},
        )
        .unwrap();
        assert_eq!(a.text, "ok");
        assert_eq!(
            std::fs::read_to_string(dir.path().join("eingabe"))
                .unwrap()
                .len(),
            gross.len()
        );
    }

    #[cfg(unix)]
    #[test]
    fn gueltige_gruppe_lehnt_pid_kleiner_gleich_eins_und_ueberlauf_ab() {
        assert_eq!(gueltige_gruppe(0), None);
        assert_eq!(gueltige_gruppe(1), None);
        assert_eq!(gueltige_gruppe(u32::MAX), None);
        assert_eq!(gueltige_gruppe(42), Some(42));
    }

    #[cfg(unix)]
    #[test]
    fn abwarten_laesst_kind_bis_nach_beenden_ungereaped() {
        let mut kind = Command::new("sh").args(["-c", "exit 0"]).spawn().unwrap();
        let los = Instant::now();
        abwarten(&mut kind, Duration::from_secs(2));
        assert!(los.elapsed() < Duration::from_secs(1));
        // Still unreaped (WNOWAIT), so `try_wait` can still reap it cleanly.
        assert!(kind.try_wait().unwrap().is_some_and(|s| s.success()));
    }

    #[test]
    fn result_event_extracts_cache_and_thinking_tokens() {
        let mut s = Strom::default();
        let zeile = json!({
            "type": "result",
            "is_error": false,
            "result": "Antwort",
            "usage": {
                "input_tokens": 120,
                "cache_read_input_tokens": 18_500,
                "cache_creation_input_tokens": 380,
                "output_tokens": 90,
                "thinking_tokens": 210
            }
        })
        .to_string();
        let mut stueck = |_: &str| {};
        s.zeile(&zeile, &mut stueck).unwrap();
        assert_eq!(s.cache_treffer, Some(18_500));
        assert_eq!(s.thinking_tokens, Some(210));
        assert_eq!(s.tokens_ein, 19_000);
        assert_eq!(s.tokens_aus, 90);
    }

    #[test]
    fn strom_suppresses_repeating_text_block_after_tool_use_but_keeps_errors() {
        let erste = "Die Kachel liegt auf einem neuen Whiteboard. Der Vernichtungsoperator a senkt den Zustand |n⟩ um eins ab. Wie wirkt a auf den Grundzustand |0⟩, und warum bricht die Leiter dort ab?";
        let wiederholung = "Das war alles: Die Kachel liegt auf dem neuen Whiteboard. Der Vernichtungsoperator a senkt |n⟩ ab. Offen ist nur meine Frage: Wie wirkt a auf |0⟩, und warum bricht die Leiter dort ab?";
        let fehler_text = "Das Ablegen hat leider nicht geklappt, weil das Board gesperrt ist.";

        let block_start = |idx: u64| {
            json!({"type": "stream_event", "parent_tool_use_id": null, "event": {
                "type": "content_block_start", "index": idx, "content_block": {"type": "text", "text": ""}
            }})
            .to_string()
        };
        let block_delta = |idx: u64, text: &str| {
            json!({"type": "stream_event", "parent_tool_use_id": null, "event": {
                "type": "content_block_delta", "index": idx, "delta": {"type": "text_delta", "text": text}
            }})
            .to_string()
        };
        let block_stop = |idx: u64| {
            json!({"type": "stream_event", "parent_tool_use_id": null, "event": {
                "type": "content_block_stop", "index": idx
            }})
            .to_string()
        };
        let tool_use = |id: &str| {
            json!({"type": "stream_event", "parent_tool_use_id": null, "event": {
                "type": "content_block_start", "index": 1, "content_block": {"type": "tool_use", "id": id, "name": "mcp__lern__brett_lege"}
            }})
            .to_string()
        };
        let tool_res = |id: &str, is_error: bool| {
            json!({"type": "user", "parent_tool_use_id": null, "message": {
                "content": [{"type": "tool_result", "tool_use_id": id, "is_error": is_error}]
            }})
            .to_string()
        };

        // 1. Successful tool call + repeating recap -> suppressed from both `text` and stream.
        let mut s = Strom::default();
        let mut out = String::new();
        let mut emit = |t: &str| out.push_str(t);
        for z in [
            block_start(0),
            block_delta(0, erste),
            block_stop(0),
            tool_use("tu_1"),
            tool_res("tu_1", false),
            block_start(2),
            block_delta(2, wiederholung),
            block_stop(2),
        ] {
            s.zeile(&z, &mut emit).unwrap();
        }
        assert_eq!(s.text, erste);
        assert!(!out.contains("Das war alles"), "{out}");

        // 2. Failed tool call -> follow-up text is kept.
        let mut s = Strom::default();
        let mut out = String::new();
        let mut emit = |t: &str| out.push_str(t);
        for z in [
            block_start(0),
            block_delta(0, erste),
            block_stop(0),
            tool_use("tu_2"),
            tool_res("tu_2", true),
            block_start(2),
            block_delta(2, fehler_text),
            block_stop(2),
        ] {
            s.zeile(&z, &mut emit).unwrap();
        }
        assert_eq!(s.text, format!("{erste}\n\n{fehler_text}"));
        assert!(out.contains(fehler_text), "{out}");

        // 3. Successful write tool + genuinely new follow-up -> buffered and emitted once with `\n\n`.
        let neu = "Auf der zweiten Kachel findest du dazu die Matrixdarstellung mit Normierungsbedingung und Eigenwerten.";
        let mut s = Strom::default();
        let mut out = String::new();
        let mut emit = |t: &str| out.push_str(t);
        for z in [
            block_start(0),
            block_delta(0, erste),
            block_stop(0),
            tool_use("tu_3"),
            tool_res("tu_3", false),
            block_start(2),
            block_delta(2, neu),
            block_stop(2),
        ] {
            s.zeile(&z, &mut emit).unwrap();
        }
        assert_eq!(s.text, format!("{erste}\n\n{neu}"));
        assert!(out.ends_with(&format!("\n\n{neu}")), "{out}");
        assert_eq!(out.matches(neu).count(), 1, "{out}");

        // 4. Read tool (`faecher`) after substantial text -> confirmation kept even with high overlap.
        let vor_lesen = "Für das ideale Gas beschreibt die Gleichung den Zusammenhang zwischen Druck, Volumen, Stoffmenge und Temperatur. Ich schaue kurz nach.";
        let bestaetigung = "Ja, in deiner Notiz steht der Zusammenhang zwischen Druck, Volumen, Stoffmenge und Temperatur.";
        let read_use = |id: &str| {
            json!({"type": "stream_event", "parent_tool_use_id": null, "event": {
                "type": "content_block_start", "index": 1, "content_block": {"type": "tool_use", "id": id, "name": "mcp__lern__faecher"}
            }})
            .to_string()
        };
        let mut s = Strom::default();
        let mut out = String::new();
        let mut emit = |t: &str| out.push_str(t);
        for z in [
            block_start(0),
            block_delta(0, vor_lesen),
            block_stop(0),
            read_use("tu_4"),
            tool_res("tu_4", false),
            block_start(2),
            block_delta(2, bestaetigung),
            block_stop(2),
        ] {
            s.zeile(&z, &mut emit).unwrap();
        }
        assert_eq!(s.text, format!("{vor_lesen}\n\n{bestaetigung}"));
        assert!(out.contains(bestaetigung), "{out}");

        // 5. Mixed round (`brett_lege` + `faecher`) -> follow-up kept.
        let mut s = Strom::default();
        let mut out = String::new();
        let mut emit = |t: &str| out.push_str(t);
        for z in [
            block_start(0),
            block_delta(0, vor_lesen),
            block_stop(0),
            tool_use("tu_5a"),
            read_use("tu_5b"),
            tool_res("tu_5a", false),
            tool_res("tu_5b", false),
            block_start(2),
            block_delta(2, bestaetigung),
            block_stop(2),
        ] {
            s.zeile(&z, &mut emit).unwrap();
        }
        assert_eq!(s.text, format!("{vor_lesen}\n\n{bestaetigung}"));
        assert!(out.contains(bestaetigung), "{out}");
    }

    #[test]
    fn strom_filters_schema_retry_leaks_and_suppresses_wrap_up_after_retry() {
        let erklaerung = "Der Vernichtungsoperator a senkt den Zustand |n⟩ um eins ab: a|n⟩ = √n |n−1⟩. Auf den Grundzustand |0⟩ darf man ihn nicht weiter anwenden, sonst bricht die Leiter dort ab.";
        let leak = "`weitere_schritte` gehört auf die oberste Ebene und nicht in `block`. Ich schicke den Block noch einmal…";
        let wrap_up = "Es fehlt nichts mehr. Die Kachel zeigt den Vernichtungsoperator und den Grundzustand. Das war's.";

        let block_start = |idx: u64| {
            json!({"type": "stream_event", "parent_tool_use_id": null, "event": {
                "type": "content_block_start", "index": idx, "content_block": {"type": "text", "text": ""}
            }})
            .to_string()
        };
        let block_delta = |idx: u64, text: &str| {
            json!({"type": "stream_event", "parent_tool_use_id": null, "event": {
                "type": "content_block_delta", "index": idx, "delta": {"type": "text_delta", "text": text}
            }})
            .to_string()
        };
        let block_stop = |idx: u64| {
            json!({"type": "stream_event", "parent_tool_use_id": null, "event": {
                "type": "content_block_stop", "index": idx
            }})
            .to_string()
        };
        let tool_use = |idx: u64, id: &str| {
            json!({"type": "stream_event", "parent_tool_use_id": null, "event": {
                "type": "content_block_start", "index": idx, "content_block": {"type": "tool_use", "id": id, "name": "mcp__lern__brett_lege"}
            }})
            .to_string()
        };
        let tool_res = |id: &str, is_error: bool| {
            json!({"type": "user", "parent_tool_use_id": null, "message": {
                "content": [{"type": "tool_result", "tool_use_id": id, "is_error": is_error}]
            }})
            .to_string()
        };

        // 1. Full #2483 repro: error retry leak + redundant wrap-up after successful retry.
        let mut s = Strom::default();
        let mut out = String::new();
        let mut emit = |t: &str| out.push_str(t);
        for z in [
            block_start(0),
            block_delta(0, erklaerung),
            block_stop(0),
            tool_use(1, "tu_err"),
            block_stop(1),
            tool_res("tu_err", true),
            block_start(0),
            block_delta(0, leak),
            block_stop(0),
            tool_use(1, "tu_ok"),
            block_stop(1),
            tool_res("tu_ok", false),
            block_start(0),
            block_delta(0, wrap_up),
            block_stop(0),
        ] {
            s.zeile(&z, &mut emit).unwrap();
        }
        assert_eq!(s.text, erklaerung);
        assert!(!out.contains("weitere_schritte"), "{out}");
        assert!(!out.contains("schicke den Block"), "{out}");
        assert!(!out.contains("Es fehlt nichts mehr"), "{out}");

        // 2. Mixed block after tool error: technical leak stripped, physics explanation kept.
        let echter_zusatz = "Die Energieeigenwerte sind $E_n = \\hbar\\omega (n + 1/2)$.";
        let gemischt = format!("{leak}\n\n{echter_zusatz}");
        let mut s = Strom::default();
        let mut out = String::new();
        let mut emit = |t: &str| out.push_str(t);
        for z in [
            tool_use(0, "tu_err2"),
            block_stop(0),
            tool_res("tu_err2", true),
            block_start(0),
            block_delta(0, &gemischt),
            block_stop(0),
            tool_use(1, "tu_ok2"),
            block_stop(1),
            tool_res("tu_ok2", false),
        ] {
            s.zeile(&z, &mut emit).unwrap();
        }
        assert_eq!(s.text, echter_zusatz);
        assert!(!out.contains("weitere_schritte"), "{out}");
        assert!(out.contains(echter_zusatz), "{out}");

        // 3. Silent retry (no text between error and retry): wrap-up after retry is still suppressed.
        let mut s = Strom::default();
        let mut out = String::new();
        let mut emit = |t: &str| out.push_str(t);
        for z in [
            block_start(0),
            block_delta(0, erklaerung),
            block_stop(0),
            tool_use(1, "tu_s1"),
            block_stop(1),
            tool_res("tu_s1", true),
            tool_use(0, "tu_s2"),
            block_stop(0),
            tool_res("tu_s2", false),
            block_start(0),
            block_delta(0, wrap_up),
            block_stop(0),
        ] {
            s.zeile(&z, &mut emit).unwrap();
        }
        assert_eq!(s.text, erklaerung);
        assert!(!out.contains("Es fehlt nichts mehr"), "{out}");

        // 4. Short intro before failed call + retry + leak + real explanation after retry.
        let einleitung = "Ich lege das kurz an.";
        let nach_retry = format!(
            "Ich habe den Block noch einmal mit `weitere_schritte` auf der obersten Ebene geschickt. {echter_zusatz}"
        );
        let mut s = Strom::default();
        let mut out = String::new();
        let mut emit = |t: &str| out.push_str(t);
        for z in [
            block_start(0),
            block_delta(0, einleitung),
            block_stop(0),
            tool_use(1, "tu_r1"),
            block_stop(1),
            tool_res("tu_r1", true),
            tool_use(0, "tu_r2"),
            block_stop(0),
            tool_res("tu_r2", false),
            block_start(0),
            block_delta(0, &nach_retry),
            block_stop(0),
        ] {
            s.zeile(&z, &mut emit).unwrap();
        }
        assert_eq!(s.text, format!("{einleitung}\n\n{echter_zusatz}"));
        assert!(!out.contains("weitere_schritte"), "{out}");
        assert!(out.contains(echter_zusatz), "{out}");

        // 5. Genuine follow-up question after successful retry is preserved.
        let rueckfrage = "Es fehlt nichts mehr. Die Kachel zeigt den Vernichtungsoperator. Was passiert bei n = 0?";
        let mut s = Strom::default();
        let mut out = String::new();
        let mut emit = |t: &str| out.push_str(t);
        for z in [
            block_start(0),
            block_delta(0, erklaerung),
            block_stop(0),
            tool_use(1, "tu_q1"),
            block_stop(1),
            tool_res("tu_q1", true),
            tool_use(0, "tu_q2"),
            block_stop(0),
            tool_res("tu_q2", false),
            block_start(0),
            block_delta(0, rueckfrage),
            block_stop(0),
        ] {
            s.zeile(&z, &mut emit).unwrap();
        }
        assert_eq!(s.text, format!("{erklaerung}\n\n{rueckfrage}"));
        assert!(out.contains("Was passiert bei n = 0?"), "{out}");

        // 6. Result fallback after a filtered leak must not resurrect the schema leak.
        let s = Schein::neu(
            &zeilen(&[
                json!({"type": "stream_event", "parent_tool_use_id": null, "event": {
                    "type": "content_block_start", "index": 0, "content_block": {"type": "tool_use", "id": "tu_f1", "name": "mcp__lern__brett_lege"}
                }}),
                json!({"type": "stream_event", "parent_tool_use_id": null, "event": {
                    "type": "content_block_stop", "index": 0
                }}),
                json!({"type": "user", "parent_tool_use_id": null, "message": {
                    "content": [{"type": "tool_result", "tool_use_id": "tu_f1", "is_error": true}]
                }}),
                json!({"type": "stream_event", "parent_tool_use_id": null, "event": {
                    "type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}
                }}),
                json!({"type": "stream_event", "parent_tool_use_id": null, "event": {
                    "type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": leak}
                }}),
                json!({"type": "stream_event", "parent_tool_use_id": null, "event": {
                    "type": "content_block_stop", "index": 0
                }}),
                ergebnis(false, leak),
            ]),
            "",
        );
        let (r, live) = laufen(&s);
        assert_eq!(r.unwrap().text, "");
        assert!(!live.contains("weitere_schritte"), "{live}");

        // 7. Mixed retry round (`brett_lesen` + `brett_lege`) after an error still strips leaks,
        // while a non-leak read confirmation is still kept (no repetition suppression).
        let read_use = |idx: u64, id: &str| {
            json!({"type": "stream_event", "parent_tool_use_id": null, "event": {
                "type": "content_block_start", "index": idx, "content_block": {"type": "tool_use", "id": id, "name": "mcp__lern__brett_lesen"}
            }})
            .to_string()
        };
        let gemischter_retry_leak =
            "Ich habe `brett_lege` erneut mit `weitere_schritte` auf der obersten Ebene geschickt.";
        let mut s = Strom::default();
        let mut out = String::new();
        let mut emit = |t: &str| out.push_str(t);
        for z in [
            block_start(0),
            block_delta(0, erklaerung),
            block_stop(0),
            tool_use(1, "tu_m1"),
            block_stop(1),
            tool_res("tu_m1", true),
            read_use(0, "tu_m2r"),
            block_stop(0),
            tool_use(1, "tu_m2w"),
            block_stop(1),
            tool_res("tu_m2r", false),
            tool_res("tu_m2w", false),
            block_start(0),
            block_delta(0, gemischter_retry_leak),
            block_stop(0),
        ] {
            s.zeile(&z, &mut emit).unwrap();
        }
        assert_eq!(s.text, erklaerung);
        assert!(!out.contains("weitere_schritte"), "{out}");

        let mut s = Strom::default();
        let mut out = String::new();
        let mut emit = |t: &str| out.push_str(t);
        for z in [
            block_start(0),
            block_delta(0, erklaerung),
            block_stop(0),
            tool_use(1, "tu_mc1"),
            block_stop(1),
            tool_res("tu_mc1", true),
            read_use(0, "tu_mc2r"),
            block_stop(0),
            tool_use(1, "tu_mc2w"),
            block_stop(1),
            tool_res("tu_mc2r", false),
            tool_res("tu_mc2w", false),
            block_start(0),
            block_delta(0, wrap_up),
            block_stop(0),
        ] {
            s.zeile(&z, &mut emit).unwrap();
        }
        assert_eq!(s.text, format!("{erklaerung}\n\n{wrap_up}"));
        assert!(out.contains(wrap_up), "{out}");
    }

    #[test]
    fn weiter_block_zero_tool_turn_suppresses_meta_wrap_up_and_keeps_formula_errors() {
        let vorher = "Der Vernichtungsoperator $a$ senkt den Zustand $|n\\rangle$ ab: $a|n\\rangle = \\sqrt{n}|n-1\\rangle$. Wie wirkt $a$ auf den Grundzustand $|0\\rangle$?";
        let brett_ref = "Kommutator [a, a†] = 1\0Spezialfall: a|0⟩ = 0";
        let wrap_up = "Das war es: Kommutator, Erzeugen, Vernichten und der Spezialfall $a|0\\rangle = 0$ liegen alle auf dem Brett.";
        let falsch = "Das war es: Auf dem Brett steht $a|n\\rangle = \\sqrt{n}|n+1\\rangle$.";

        // 1. Streaming WEITER_BLOCK turn with 0 tool rounds -> suppressed, result fallback blocked,
        // and `nie_leer` does not inject FREI_OHNE_ANTWORT.
        let s = Schein::neu(
            &zeilen(&[
                json!({"type": "stream_event", "parent_tool_use_id": null, "event": {
                    "type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}
                }}),
                json!({"type": "stream_event", "parent_tool_use_id": null, "event": {
                    "type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": wrap_up}
                }}),
                json!({"type": "stream_event", "parent_tool_use_id": null, "event": {
                    "type": "content_block_stop", "index": 0
                }}),
                ergebnis(false, wrap_up),
            ]),
            "",
        );
        let mut live = String::new();
        let a = lauf_innen(
            s.befehl(&[]),
            "weiter",
            &AboState::default(),
            0,
            None,
            Duration::from_secs(5),
            None,
            WiederholungRef {
                vorher_antwort: vorher.into(),
                formel_referenz: brett_ref.into(),
            },
            &mut |t| live.push_str(t),
            &mut |_, _| false,
            &mut || {},
        )
        .map(|a| nie_leer(a, &mut |t| live.push_str(t)))
        .unwrap();
        assert_eq!(a.werkzeug_runden, 0);
        assert!(a.unterdrueckt);
        assert_eq!(a.text, "");
        assert_eq!(live, "");

        // 2. WEITER_BLOCK turn with 0 tool rounds and a sign error -> kept and streamed.
        let s = Schein::neu(
            &zeilen(&[
                json!({"type": "stream_event", "parent_tool_use_id": null, "event": {
                    "type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}
                }}),
                json!({"type": "stream_event", "parent_tool_use_id": null, "event": {
                    "type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": falsch}
                }}),
                json!({"type": "stream_event", "parent_tool_use_id": null, "event": {
                    "type": "content_block_stop", "index": 0
                }}),
                ergebnis(false, falsch),
            ]),
            "",
        );
        let mut live = String::new();
        let a = lauf_innen(
            s.befehl(&[]),
            "weiter",
            &AboState::default(),
            0,
            None,
            Duration::from_secs(5),
            None,
            WiederholungRef {
                vorher_antwort: vorher.into(),
                formel_referenz: brett_ref.into(),
            },
            &mut |t| live.push_str(t),
            &mut |_, _| false,
            &mut || {},
        )
        .map(|a| nie_leer(a, &mut |t| live.push_str(t)))
        .unwrap();
        assert!(!a.unterdrueckt);
        assert_eq!(a.text, falsch);
        assert_eq!(live, falsch);

        // 3. Same-turn `brett_lege` captures formulas from `input_json_delta` on success.
        let mut st = Strom::default();
        let mut out = String::new();
        let mut emit = |t: &str| out.push_str(t);
        for z in [
            json!({"type": "stream_event", "parent_tool_use_id": null, "event": {
                "type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}
            }})
            .to_string(),
            json!({"type": "stream_event", "parent_tool_use_id": null, "event": {
                "type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": vorher}
            }})
            .to_string(),
            json!({"type": "stream_event", "parent_tool_use_id": null, "event": {
                "type": "content_block_stop", "index": 0
            }})
            .to_string(),
            json!({"type": "stream_event", "parent_tool_use_id": null, "event": {
                "type": "content_block_start", "index": 1, "content_block": {"type": "tool_use", "id": "tu_f", "name": "mcp__lern__brett_lege"}
            }})
            .to_string(),
            json!({"type": "stream_event", "parent_tool_use_id": null, "event": {
                "type": "content_block_delta", "index": 1, "delta": {"type": "input_json_delta", "partial_json": "{\"elemente\":[{\"art\":\"formel\",\"formel\":\"a|0\\\\rangle = 0\"}]}"}
            }})
            .to_string(),
            json!({"type": "stream_event", "parent_tool_use_id": null, "event": {
                "type": "content_block_stop", "index": 1
            }})
            .to_string(),
            json!({"type": "user", "parent_tool_use_id": null, "message": {
                "content": [{"type": "tool_result", "tool_use_id": "tu_f", "is_error": false}]
            }})
            .to_string(),
            json!({"type": "stream_event", "parent_tool_use_id": null, "event": {
                "type": "content_block_start", "index": 2, "content_block": {"type": "text", "text": ""}
            }})
            .to_string(),
            json!({"type": "stream_event", "parent_tool_use_id": null, "event": {
                "type": "content_block_delta", "index": 2, "delta": {"type": "text_delta", "text": wrap_up}
            }})
            .to_string(),
            json!({"type": "stream_event", "parent_tool_use_id": null, "event": {
                "type": "content_block_stop", "index": 2
            }})
            .to_string(),
        ] {
            st.zeile(&z, &mut emit).unwrap();
        }
        assert_eq!(st.text, vorher);
        assert!(!out.contains("Das war es"), "{out}");

        // 4. Unknown tools and non-board write tools must not populate `formel_referenz` (Soll 4, Kann 7).
        for fremd_werkzeug in ["unbekanntes_werkzeug", "mcp__lern__karte_anlegen"] {
            let mut st = Strom::default();
            let mut out = String::new();
            let mut emit = |t: &str| out.push_str(t);
            for z in [
                json!({"type": "stream_event", "parent_tool_use_id": null, "event": {
                    "type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}
                }})
                .to_string(),
                json!({"type": "stream_event", "parent_tool_use_id": null, "event": {
                    "type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": vorher}
                }})
                .to_string(),
                json!({"type": "stream_event", "parent_tool_use_id": null, "event": {
                    "type": "content_block_stop", "index": 0
                }})
                .to_string(),
                json!({"type": "stream_event", "parent_tool_use_id": null, "event": {
                    "type": "content_block_start", "index": 1, "content_block": {"type": "tool_use", "id": "tu_x", "name": fremd_werkzeug}
                }})
                .to_string(),
                json!({"type": "stream_event", "parent_tool_use_id": null, "event": {
                    "type": "content_block_delta", "index": 1, "delta": {"type": "input_json_delta", "partial_json": "{\"antwort\":\"$a|0\\\\rangle = 0$\"}"}
                }})
                .to_string(),
                json!({"type": "stream_event", "parent_tool_use_id": null, "event": {
                    "type": "content_block_stop", "index": 1
                }})
                .to_string(),
                json!({"type": "user", "parent_tool_use_id": null, "message": {
                    "content": [{"type": "tool_result", "tool_use_id": "tu_x", "is_error": false}]
                }})
                .to_string(),
                json!({"type": "stream_event", "parent_tool_use_id": null, "event": {
                    "type": "content_block_start", "index": 2, "content_block": {"type": "text", "text": ""}
                }})
                .to_string(),
                json!({"type": "stream_event", "parent_tool_use_id": null, "event": {
                    "type": "content_block_delta", "index": 2, "delta": {"type": "text_delta", "text": wrap_up}
                }})
                .to_string(),
                json!({"type": "stream_event", "parent_tool_use_id": null, "event": {
                    "type": "content_block_stop", "index": 2
                }})
                .to_string(),
            ] {
                st.zeile(&z, &mut emit).unwrap();
            }
            assert!(
                st.formel_referenz.is_empty(),
                "{fremd_werkzeug} must not populate formel_referenz: {}",
                st.formel_referenz
            );
            assert!(
                st.text.contains(wrap_up),
                "{fremd_werkzeug} must not wave through unknown board formula: {}",
                st.text
            );
        }
    }

    #[test]
    fn parallel_runs_on_shared_abo_state_do_not_cross_kill_and_abbrechen_stops_all() {
        let zustand = Arc::new(AboState::default());

        // Run A hits a short timeout while Run B is still running on the same AboState.
        // Run A must only kill its own child and leave Run B alive to finish normally.
        let langsam = Schein::neu(
            &zeilen(&[start(), delta("Zweiter."), ergebnis(false, "Zweiter.")]),
            "",
        );
        let langsam_skript = langsam.dir.path().join("slow.sh");
        std::fs::write(
            &langsam_skript,
            format!("sleep 0.4\ncat '{}/strom'\n", langsam.dir.path().display()),
        )
        .unwrap();
        let timeout_schein = Schein::neu(&zeilen(&[init("connected")]), "exec sleep 30");

        let z_b = Arc::clone(&zustand);
        let pfad_b = langsam_skript.clone();
        let t_b = std::thread::spawn(move || {
            let mut c = Command::new("sh");
            c.arg(&pfad_b);
            lauf(c, "", &z_b, LANG, &mut |_| {})
        });
        std::thread::sleep(Duration::from_millis(80));
        let r_a = lauf(
            timeout_schein.befehl(&[]),
            "",
            &zustand,
            Duration::from_millis(120),
            &mut |_| {},
        );
        assert!(r_a.unwrap_err().starts_with("Claude Code hat "));
        let r_b = t_b.join().unwrap().unwrap();
        assert_eq!(r_b.text, "Zweiter.");
        assert!(zustand.kinder.lock().unwrap().is_empty());

        // `abbrechen()` must terminate all currently registered children at once.
        let hang1 = Schein::neu(&zeilen(&[init("connected")]), "exec sleep 30");
        let hang2 = Schein::neu(&zeilen(&[init("connected")]), "exec sleep 30");
        let z1 = Arc::clone(&zustand);
        let z2 = Arc::clone(&zustand);
        let c1 = hang1.befehl(&[]);
        let c2 = hang2.befehl(&[]);
        let basis = zustand.abbruch_stand();
        let h1 = std::thread::spawn(move || {
            lauf_innen(
                c1,
                "",
                &z1,
                basis,
                None,
                LANG,
                None,
                WiederholungRef::default(),
                &mut |_| {},
                &mut |_, _| false,
                &mut || {},
            )
        });
        let h2 = std::thread::spawn(move || {
            lauf_innen(
                c2,
                "",
                &z2,
                basis,
                None,
                LANG,
                None,
                WiederholungRef::default(),
                &mut |_| {},
                &mut |_, _| false,
                &mut || {},
            )
        });
        let start_warten = Instant::now();
        while zustand.kinder.lock().unwrap().len() < 2
            && start_warten.elapsed() < Duration::from_secs(5)
        {
            std::thread::sleep(Duration::from_millis(20));
        }
        assert_eq!(zustand.kinder.lock().unwrap().len(), 2);
        let ab = Instant::now();
        zustand.abbrechen();
        assert_eq!(h1.join().unwrap().unwrap_err(), ABGEBROCHEN);
        assert_eq!(h2.join().unwrap().unwrap_err(), ABGEBROCHEN);
        assert!(ab.elapsed() < Duration::from_secs(10));
        assert!(zustand.kinder.lock().unwrap().is_empty());
    }

    #[test]
    fn windows_cli_lookup_checks_exe_cmd_userprofile_and_appdata() {
        let leer_path = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();
        let appdata = tempfile::tempdir().unwrap();
        let path = std::env::join_paths([leer_path.path()]).unwrap();

        // 1) `%APPDATA%\npm\claude.cmd` is found on Windows when PATH and home have nothing.
        let npm_dir = appdata.path().join("npm");
        std::fs::create_dir_all(&npm_dir).unwrap();
        let npm_cmd = npm_dir.join("claude.cmd");
        std::fs::write(&npm_cmd, "").unwrap();
        assert_eq!(
            claude_programm_fuer(Some(&path), Some(home.path()), Some(appdata.path()), true),
            npm_cmd
        );
        // Unix ignores Windows-only `.cmd` and APPDATA.
        assert_eq!(
            claude_programm_fuer(Some(&path), Some(home.path()), Some(appdata.path()), false),
            Path::new("claude")
        );

        // 2) `%USERPROFILE%\.local\bin\claude.exe` takes precedence over `%APPDATA%\npm`.
        let local_bin = home.path().join(".local/bin");
        std::fs::create_dir_all(&local_bin).unwrap();
        let home_exe = local_bin.join("claude.exe");
        std::fs::write(&home_exe, "").unwrap();
        assert_eq!(
            claude_programm_fuer(Some(&path), Some(home.path()), Some(appdata.path()), true),
            home_exe
        );

        // 3) `claude.cmd` in PATH takes precedence over home and returns the resolved path on Windows.
        let path_cmd = leer_path.path().join("claude.cmd");
        std::fs::write(&path_cmd, "").unwrap();
        assert_eq!(
            claude_programm_fuer(Some(&path), Some(home.path()), Some(appdata.path()), true),
            path_cmd
        );
    }

    #[test]
    fn vorbereiten_disables_ansage_zuschnitt_and_system_prompt_stays_deterministic() {
        let r = lern_core::redemenge::Redemenge::default();
        assert!(
            ansage_fuer_zweck(crate::tutor_frei::Zweck::Gespraech, r, "Öffne das Skriptum")
                .is_some()
        );
        assert!(ansage_fuer_zweck(
            crate::tutor_frei::Zweck::Vorbereiten,
            r,
            "Öffne das Skriptum"
        )
        .is_none());

        let witz_wurf = (0u64..1000)
            .find(|&w| lern_core::redemenge::witz_erlaubt(w))
            .unwrap();
        let ohne_wurf = (0u64..1000)
            .find(|&w| !lern_core::redemenge::witz_erlaubt(w))
            .unwrap();
        let mit_witz = frage_mit_witz_hinweis("Was ist Spin?", witz_wurf);
        let ohne_witz = frage_mit_witz_hinweis("Was ist Spin?", ohne_wurf);
        assert!(mit_witz.contains(WITZ_HINWEIS));
        assert_eq!(ohne_witz, "Was ist Spin?");

        // System prompt stays byte-identical regardless of the joke roll; only stdin changes.
        let wahl = skills::waehle(skills::FREI);
        let leer = skills::NutzerGedaechtnis::default();
        let redemenge_fest = r.abschnitt(false);
        let (args1, ein1, _d1) = vorbereitet(
            "opus",
            "medium",
            "MCP",
            &wahl,
            "K",
            &leer,
            &redemenge_fest,
            &[],
            &mit_witz,
            &[],
        )
        .unwrap();
        let (args2, ein2, _d2) = vorbereitet(
            "opus",
            "medium",
            "MCP",
            &wahl,
            "K",
            &leer,
            &redemenge_fest,
            &[],
            &ohne_witz,
            &[],
        )
        .unwrap();
        let sys1 = std::fs::read_to_string(
            &args1[args1
                .iter()
                .position(|x| x == "--system-prompt-file")
                .unwrap()
                + 1],
        )
        .unwrap();
        let sys2 = std::fs::read_to_string(
            &args2[args2
                .iter()
                .position(|x| x == "--system-prompt-file")
                .unwrap()
                + 1],
        )
        .unwrap();
        assert_eq!(sys1, sys2);
        assert!(!sys1.contains(WITZ_HINWEIS));
        assert!(ein1.contains(WITZ_HINWEIS));
        assert!(!ein2.contains(WITZ_HINWEIS));
    }

    /// Karte 3307 (BF-T02): two turns with different view context (`kontext`) and different
    /// `DidaktikState` phases (`Phase::Epitome` vs. `Phase::Intuition`) produce 100% byte-identical
    /// `--system-prompt-file` contents while `eingabe` carries `<daten art="ansicht">` and
    /// `# Didaktik-Regie`.
    #[test]
    fn canary_bf_t02_system_prompt_file_stays_byte_identical_across_kontext_and_didaktik_phases() {
        use lern_core::didaktik_policy::{DidaktikState, LernProfil, Phase, REGIE_KOPF};

        let wahl = skills::waehle(&skills::fuer_lage(skills::Lage {
            ansicht: "tutor",
            uebung: false,
        }));
        let leer = skills::NutzerGedaechtnis::default();

        let mut d_epitome = DidaktikState::neu("Optik", &LernProfil::default());
        d_epitome.phase = Phase::Epitome;
        let mut d_intuition = DidaktikState::neu("Optik", &LernProfil::default());
        d_intuition.phase = Phase::Intuition;

        let (_, ein1, d1) = vorbereitet_mit_zusatz(
            "claude-sonnet-4-5",
            "medium",
            "{}",
            &wahl,
            "Ansicht: tutor\nBrett: Lichtbrechung",
            &leer,
            "",
            "",
            Some(&d_epitome),
            &[],
            "Erkläre Brechung.",
            &[],
        )
        .unwrap();
        let (_, ein2, d2) = vorbereitet_mit_zusatz(
            "claude-sonnet-4-5",
            "medium",
            "{}",
            &wahl,
            "Ansicht: tutor\nBrett: Interferenz\nPDF: Seite 12",
            &leer,
            "",
            "",
            Some(&d_intuition),
            &[],
            "Und jetzt Doppelspalt?",
            &[],
        )
        .unwrap();

        let sys1 = std::fs::read_to_string(d1.system.pfad()).unwrap();
        let sys2 = std::fs::read_to_string(d2.system.pfad()).unwrap();
        assert_eq!(
            sys1, sys2,
            "--system-prompt-file must be 100% byte-identical across turns"
        );
        assert!(!sys1.contains(skills::ANSICHT_KOPF));
        assert!(!sys1.contains(REGIE_KOPF));

        for (ein, k_marker, phase_marker) in [
            (&ein1, "Brett: Lichtbrechung", "Phase 1/5"),
            (&ein2, "PDF: Seite 12", "Phase 2/5"),
        ] {
            assert!(ein.contains("<daten art=\"ansicht\">"), "{ein}");
            assert!(ein.contains(k_marker), "{ein}");
            assert!(ein.contains(REGIE_KOPF), "{ein}");
            assert!(ein.contains(phase_marker), "{ein}");
        }
    }

    /// Karte 3307 (BF-T02): `mcp_konfig` forwards PA3 `--skill` flags from `wahl`, `Strom`
    /// captures successful `mcp__lern__faehigkeit_holen` calls (ignoring errored ones), and
    /// `merke_geholt_im_chat` persists them on `TutorState::frei` for follow-up turns.
    #[test]
    fn canary_bf_t02_pa3_skills_in_mcp_konfig_and_faehigkeit_holen_persists_via_merke_geholt() {
        let wahl = skills::waehle(&skills::fuer_lage(skills::Lage {
            ansicht: "tutor",
            uebung: false,
        }));
        let mcp = mcp_konfig(
            Path::new("/opt/lern-mcp"),
            Path::new("/v"),
            "Erkläre Brechung.",
            None,
            false,
            false,
            None,
            None,
            &Fachgrenze::default(),
            &wahl,
        );
        let v: Value = serde_json::from_str(&mcp).unwrap();
        let args: Vec<&str> = v["mcpServers"]["lern"]["args"]
            .as_array()
            .unwrap()
            .iter()
            .map(|x| x.as_str().unwrap())
            .collect();
        let passed_skills: Vec<&str> = args
            .windows(2)
            .filter_map(|w| (w[0] == "--skill").then_some(w[1]))
            .collect();
        let expected: Vec<&str> = wahl.iter().map(|s| s.name.as_str()).collect();
        assert_eq!(passed_skills, expected);
        assert!(!passed_skills.contains(&"uebung"));

        let mut strom = Strom::default();
        let mut out = String::new();
        let mut stueck = |t: &str| out.push_str(t);
        for line in [
            json!({
                "type": "stream_event",
                "parent_tool_use_id": null,
                "event": {
                    "type": "content_block_start",
                    "index": 0,
                    "content_block": {
                        "type": "tool_use",
                        "id": "toolu_ok",
                        "name": "mcp__lern__faehigkeit_holen",
                        "input": {}
                    }
                }
            }),
            json!({
                "type": "stream_event",
                "parent_tool_use_id": null,
                "event": {
                    "type": "content_block_delta",
                    "index": 0,
                    "delta": {"type": "input_json_delta", "partial_json": "{\"name\":\"uebung\"}"}
                }
            }),
            json!({
                "type": "stream_event",
                "parent_tool_use_id": null,
                "event": {"type": "content_block_stop", "index": 0}
            }),
            json!({
                "type": "user",
                "parent_tool_use_id": null,
                "message": {
                    "role": "user",
                    "content": [{"type": "tool_result", "tool_use_id": "toolu_ok", "is_error": false, "content": "ok"}]
                }
            }),
            // Errored call must NOT be persisted.
            json!({
                "type": "assistant",
                "parent_tool_use_id": null,
                "message": {
                    "role": "assistant",
                    "content": [{
                        "type": "tool_use",
                        "id": "toolu_err",
                        "name": "mcp__lern__faehigkeit_holen",
                        "input": {"name": "gibts-nicht"}
                    }]
                }
            }),
            json!({
                "type": "user",
                "parent_tool_use_id": null,
                "message": {
                    "role": "user",
                    "content": [{"type": "tool_result", "tool_use_id": "toolu_err", "is_error": true, "content": "Fehler"}]
                }
            }),
        ] {
            strom.zeile(&line.to_string(), &mut stueck).unwrap();
        }
        assert_eq!(strom.geholt, vec!["uebung"]);

        let tutor = TutorState::default();
        let stand = tutor.frei_stand.load(Ordering::SeqCst);
        merke_geholt_im_chat(&tutor, false, stand, &strom.geholt);
        assert_eq!(tutor.frei.lock().unwrap().geholt(), &["uebung".to_string()]);
    }

    #[cfg(unix)]
    #[test]
    fn lauf_meldet_cli_subprocess_stdio_grenze_mit_stdin_flags_stdout_und_usage() {
        let marker = "glasbox-cli-stdin-marker-3406";
        let result_line = json!({
            "type": "result",
            "is_error": false,
            "result": "Antwort aus Subprozess",
            "usage": {
                "input_tokens": 11,
                "cache_read_input_tokens": 22,
                "output_tokens": 33,
                "thinking_tokens": 4
            }
        })
        .to_string();
        let mut cmd = Command::new("sh");
        cmd.args([
            "-c",
            &format!("cat >/dev/null; printf '%s\\n' '{result_line}'"),
        ]);
        let abo = AboState::default();
        let antwort = lauf_mit(
            cmd,
            marker,
            &abo,
            Duration::from_secs(5),
            None,
            &mut |_| {},
            &mut |_, _| false,
        )
        .unwrap();
        assert_eq!(antwort.text, "Antwort aus Subprozess");
        assert_eq!(antwort.tokens_ein, 33);
        assert_eq!(antwort.tokens_aus, 33);

        // Background consumer ingests the non-blocking try_send entry asynchronously.
        let mut gefunden = None;
        for _ in 0..50 {
            let snap = crate::inspektor::inspektor_glasbox_lesen(None).unwrap();
            if let Some(z) = snap.zuege.into_iter().rev().find(|z| {
                z.eingabe
                    .as_ref()
                    .is_some_and(|e| e.vorschau_utf8.contains(marker))
            }) {
                gefunden = Some(z);
                break;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        let zug = gefunden.expect("CliSubprocessStdio turn must reach Glasbox RAM buffer");
        assert_eq!(
            zug.wahrheits_grenze,
            crate::inspektor::WahrheitsGrenze::CliSubprocessStdio
        );
        assert_eq!(zug.exit_code, Some(0));
        assert!(zug.cli_flags.is_some());
        assert!(zug.ausgabe.is_some());
        let usage = zug.cli_usage.as_ref().expect("CLI usage must be captured");
        assert_eq!(usage.tokens_ein, 33);
        assert_eq!(usage.tokens_aus, 33);
        assert_eq!(usage.cache_treffer, Some(22));
        assert_eq!(usage.thinking_tokens, Some(4));

        // Exact raw stdin blob is retrievable on demand via the ArrayBuffer command.
        use tauri::ipc::IpcResponse;
        let stdin_id = zug.eingabe.unwrap().blob_id;
        let resp = crate::inspektor::inspektor_glasbox_blob(stdin_id).unwrap();
        match resp.body().unwrap() {
            tauri::ipc::InvokeResponseBody::Raw(bytes) => {
                assert_eq!(bytes.as_slice(), marker.as_bytes());
            }
            tauri::ipc::InvokeResponseBody::Json(_) => panic!("expected Raw ArrayBuffer"),
        }
    }
}

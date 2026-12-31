use super::*;
use lern_core::redemenge::WITZ_HINWEIS;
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
        ereignis(json!({"type": "content_block_delta", "delta": {"type": "text_delta", "text": t}}))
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
    let zurueck: Begleit = serde_json::from_str(args.last().unwrap().as_str().unwrap()).unwrap();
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
            streng: true,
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
            "--cortex-erlaubt=05-Ex III",
            "--cortex-streng"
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
            streng: false,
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
    fertig["structured_output"] =
        json!({"text": "Hier ist sie.", "werkzeug": "aufgabe_stellen", "eingabe": {"frage": "F"}});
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
    let a =
        tauri::async_runtime::block_on(t.sende(&anfrage(None), &mut |x: &str| live.push_str(x)))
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
    let e = tauri::async_runtime::block_on(t.sende(&anfrage(None), &mut |_: &str| {})).unwrap_err();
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
    let rueckfrage =
        "Es fehlt nichts mehr. Die Kachel zeigt den Vernichtungsoperator. Was passiert bei n = 0?";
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
        ansage_fuer_zweck(crate::tutor_frei::Zweck::Gespraech, r, "Öffne das Skriptum").is_some()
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

/// Karte 3355 (SP-05): stable script TOC + notation brief (`system_skript_kontext`) live in the
/// cached `--system-prompt-file` before `system_zusatz`, never in the volatile user turn on stdin,
/// and remain byte-identical across turns even when per-turn view context changes.
#[test]
fn system_skript_kontext_sits_in_cached_system_prompt_file_across_turns() {
    let wahl = skills::waehle(skills::FREI);
    let leer = skills::NutzerGedaechtnis::default();
    let skript_toc = "Skript-Inhaltsverzeichnis:\n- 2 Brechung (S. 4)\nNotations-Delta: U statt V";
    let zusatz = "\n\n# Modell-Leitplanken\n- Keine doppelte Zusammenfassung.";

    let (_, ein1, d1) = vorbereitet_mit_zusatz(
        "claude-sonnet-4-5",
        "low",
        "{}",
        &wahl,
        "Ansicht: tutor\nOffenes Brett: Optik (b1)",
        &leer,
        "",
        skript_toc,
        zusatz,
        None,
        &[],
        "Was heißt α?",
        &[],
    )
    .unwrap();
    let (_, ein2, d2) = vorbereitet_mit_zusatz(
        "claude-sonnet-4-5",
        "medium",
        "{}",
        &wahl,
        "Ansicht: tutor\nOffenes Brett: Optik (b1)\nSchritt 2",
        &leer,
        "",
        skript_toc,
        zusatz,
        None,
        &[],
        "Und wie hängt das mit n zusammen?",
        &[],
    )
    .unwrap();

    let sys1 = std::fs::read_to_string(d1.system.pfad()).unwrap();
    let sys2 = std::fs::read_to_string(d2.system.pfad()).unwrap();
    assert_eq!(
        sys1, sys2,
        "--system-prompt-file with system_skript_kontext must stay byte-identical across turns"
    );
    let toc_pos = sys1
        .find("2 Brechung")
        .expect("script TOC must sit in cached --system-prompt-file");
    let delta_pos = sys1
        .find("U statt V")
        .expect("notation delta must sit in cached --system-prompt-file");
    let zusatz_pos = sys1
        .find("# Modell-Leitplanken")
        .expect("system_zusatz must sit in cached --system-prompt-file");
    assert!(
        toc_pos < zusatz_pos && delta_pos < zusatz_pos,
        "system_skript_kontext must precede system_zusatz"
    );
    assert!(!ein1.contains("2 Brechung"), "{ein1}");
    assert!(!ein1.contains("U statt V"), "{ein1}");
    assert!(!ein2.contains("2 Brechung"), "{ein2}");
}

/// Karte 3357 (IDX-05): pre-retrieval `<daten art="kontext_treffer">` is appended exclusively to
/// the volatile user stdin input on the Claude subscription path, keeping `--system-prompt-file`
/// 100 % byte-identical across turns.
#[test]
fn idx05_pre_retrieval_in_user_input_and_system_prompt_file_byte_identical() {
    let wahl = skills::waehle(skills::FREI);
    let leer = skills::NutzerGedaechtnis::default();
    let brett_id = lern_core::Id::new().to_string();
    let kontext = format!("Ansicht: tutor\nOffenes Brett: Optik ({brett_id})");
    let treffer = "<daten art=\"kontext_treffer\">\n- Optik/Skript.pdf, S. 4: Snellius-Brechungsgesetz\n</daten>";

    let (_, ein1, d1, _, _, _) = vorbereitet_innen(
        "claude-sonnet-4-5",
        "low",
        "{}",
        &wahl,
        false,
        false,
        &kontext,
        treffer,
        &leer,
        "",
        "",
        "",
        None,
        &[],
        "Wie lautet das Snellius-Brechungsgesetz?",
        &[],
        "",
        max_turns_fuer(crate::tutor_frei::Zweck::Gespraech),
    )
    .unwrap();
    let (_, ein2, d2, _, _, _) = vorbereitet_innen(
        "claude-sonnet-4-5",
        "low",
        "{}",
        &wahl,
        false,
        false,
        &kontext,
        "",
        &leer,
        "",
        "",
        "",
        None,
        &[],
        "Wie lautet das Snellius-Brechungsgesetz?",
        &[],
        "",
        max_turns_fuer(crate::tutor_frei::Zweck::Gespraech),
    )
    .unwrap();

    let sys1 = std::fs::read_to_string(d1.system.pfad()).unwrap();
    let sys2 = std::fs::read_to_string(d2.system.pfad()).unwrap();
    assert_eq!(
        sys1, sys2,
        "--system-prompt-file must stay 100 % byte-identical with and without pre-retrieval hits"
    );
    assert!(!sys1.contains("<daten art=\"kontext_treffer\">"), "{sys1}");
    assert!(!sys1.contains("Snellius-Brechungsgesetz"), "{sys1}");
    assert!(ein1.contains("art=\"kontext_treffer\""), "{ein1}");
    assert!(ein1.contains("Snellius-Brechungsgesetz"), "{ein1}");
    assert!(!ein2.contains("kontext_treffer"), "{ein2}");
}

/// Karte 3357 (IDX-05): defensive `--max-turns 4` is set only for `Zweck::Gespraech`, while
/// `Zweck::Vorbereiten` and `Zweck::Bauen` stay uncapped.
#[test]
fn idx05_max_turns_only_for_gespraech() {
    use crate::tutor_frei::Zweck;

    assert_eq!(max_turns_fuer(Zweck::Gespraech), Some(4));
    assert_eq!(max_turns_fuer(Zweck::Vorbereiten), None);
    assert_eq!(max_turns_fuer(Zweck::Bauen), None);

    let wahl = skills::waehle(skills::FREI);
    let leer = skills::NutzerGedaechtnis::default();

    let (args_gespraech, _, _d1, _, _, _) = vorbereitet_innen(
        "claude-sonnet-4-5",
        "low",
        "{}",
        &wahl,
        false,
        false,
        "Ansicht: tutor",
        "",
        &leer,
        "",
        "",
        "",
        None,
        &[],
        "Was ist Brechung?",
        &[],
        "",
        max_turns_fuer(Zweck::Gespraech),
    )
    .unwrap();
    assert!(
        args_gespraech.windows(2).any(|w| w == ["--max-turns", "4"]),
        "expected --max-turns 4 for Gespraech: {args_gespraech:?}"
    );

    for zweck in [Zweck::Vorbereiten, Zweck::Bauen] {
        let (args, _, _d, _, _, _) = vorbereitet_innen(
            "claude-sonnet-4-5",
            "low",
            "{}",
            &wahl,
            true,
            false,
            "Ansicht: tutor",
            "",
            &leer,
            "",
            "",
            "",
            None,
            &[],
            "Bereite vor",
            &[],
            "",
            max_turns_fuer(zweck),
        )
        .unwrap();
        assert!(
            !args.iter().any(|a| a == "--max-turns"),
            "did not expect --max-turns for {zweck:?}: {args:?}"
        );
    }
}

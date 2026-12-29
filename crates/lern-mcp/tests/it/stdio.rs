//! Starts the real binary and speaks line-delimited JSON-RPC with it over stdin/stdout,
//! the way Claude Code does.

use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{self, Receiver};
use std::time::Duration;

use serde_json::{json, Value};

const TIMEOUT: Duration = Duration::from_secs(30);

struct Server {
    child: Child,
    stdin: Option<ChildStdin>,
    lines: Receiver<String>,
}

impl Server {
    fn start(vault: &std::path::Path) -> Server {
        Server::mit_args(vault, &[])
    }

    fn mit_args(vault: &std::path::Path, args: &[&str]) -> Server {
        Server::mit_args_und_env(vault, args, &[])
    }

    fn mit_args_und_env(vault: &std::path::Path, args: &[&str], env: &[(&str, &str)]) -> Server {
        let mut cmd = Command::new(env!("CARGO_BIN_EXE_lern-mcp"));
        cmd.arg("--vault")
            .arg(vault)
            .args(args)
            .env_remove("LERN_MCP_NUR_LESEN")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit());
        for (k, v) in env {
            cmd.env(k, v);
        }
        let mut child = cmd.spawn().expect("start lern-mcp");
        let stdin = child.stdin.take();
        let stdout = child.stdout.take().unwrap();
        // Reading happens on a thread, so a silent server fails the test instead of hanging it.
        let (tx, lines) = mpsc::channel();
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines() {
                let Ok(line) = line else { break };
                if tx.send(line).is_err() {
                    break;
                }
            }
        });
        Server {
            child,
            stdin,
            lines,
        }
    }

    fn send(&mut self, msg: &Value) {
        let stdin = self.stdin.as_mut().unwrap();
        writeln!(stdin, "{msg}").unwrap();
        stdin.flush().unwrap();
    }

    /// Sends a request and waits for the response with the same id; notifications are skipped.
    fn request(&mut self, id: u64, method: &str, params: Value) -> Value {
        self.send(&json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params}));
        loop {
            let line = self
                .lines
                .recv_timeout(TIMEOUT)
                .unwrap_or_else(|_| panic!("no answer to {method}"));
            let msg: Value = serde_json::from_str(&line)
                .unwrap_or_else(|e| panic!("stdout is not JSON-RPC ({e}): {line}"));
            assert_eq!(msg["jsonrpc"], "2.0");
            if msg["id"] == json!(id) {
                assert!(msg.get("error").is_none(), "{method} failed: {msg}");
                return msg["result"].clone();
            }
        }
    }

    /// Sends a tool call and leaves the answer for `antwort`, so that two servers can work at once.
    fn schicke(&mut self, id: u64, tool: &str, arguments: Value) {
        self.send(&json!({"jsonrpc": "2.0", "id": id, "method": "tools/call",
                          "params": {"name": tool, "arguments": arguments}}));
    }

    fn antwort(&mut self, id: u64) -> (bool, String) {
        loop {
            let line = self.lines.recv_timeout(TIMEOUT).expect("no answer");
            let msg: Value = serde_json::from_str(&line).unwrap();
            if msg["id"] == json!(id) {
                let result = &msg["result"];
                let text = result["content"][0]["text"].as_str().unwrap().to_string();
                return (result["isError"] == json!(true), text);
            }
        }
    }

    fn call(&mut self, id: u64, tool: &str, arguments: Value) -> (bool, String) {
        let result = self.request(
            id,
            "tools/call",
            json!({"name": tool, "arguments": arguments}),
        );
        let text = result["content"][0]["text"].as_str().unwrap().to_string();
        (result["isError"] == json!(true), text)
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[test]
fn initialize_list_search_and_propose() {
    let dir = tempfile::tempdir().unwrap();
    let vault = lern_core::Vault::init(dir.path()).unwrap();
    lern_core::bruecke::schreiben_setzen(&vault, true).unwrap();
    std::fs::write(
        dir.path().join("notizen/01JC8Z5Q6V3T9X0M2K4N7R8S1A-bloch.md"),
        "---\nid: 01JC8Z5Q6V3T9X0M2K4N7R8S1A\ntyp: notiz\nschema: 1\ntitel: Bloch-Theorem\n---\nPeriodische Potentiale.\n",
    )
    .unwrap();

    let mut server = Server::start(dir.path());
    let init = server.request(
        1,
        "initialize",
        json!({
            "protocolVersion": "2025-06-18",
            "capabilities": {},
            "clientInfo": {"name": "test", "version": "0"}
        }),
    );
    assert_eq!(init["serverInfo"]["name"], "lern-mcp");
    assert!(init["capabilities"]["tools"].is_object());
    server.send(&json!({"jsonrpc": "2.0", "method": "notifications/initialized"}));

    let list = server.request(2, "tools/list", json!({}));
    let mut names: Vec<&str> = list["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["name"].as_str().unwrap())
        .collect();
    names.sort_unstable();
    for name in [
        "eingang_vorschlag",
        "lies",
        "status",
        "suche",
        "feedback_liste",
        "feedback_beantworten",
        "feedback_vorschau",
        "feedback_rueckfrage",
        "feedback_thread_lesen",
        "ideen_liste",
        "idee_vorschlagen",
        "leseplan_schreiben",
    ] {
        assert!(names.contains(&name), "{name} fehlt in {names:?}");
    }
    for tool in list["tools"].as_array().unwrap() {
        assert_eq!(tool["inputSchema"]["type"], "object", "{tool}");
        assert!(!tool["description"].as_str().unwrap().is_empty());
    }

    let (err, text) = server.call(3, "suche", json!({"text": "Bloch"}));
    assert!(!err, "{text}");
    let found: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(found["treffer"][0]["id"], "01JC8Z5Q6V3T9X0M2K4N7R8S1A");
    assert_eq!(found["treffer"][0]["titel"], "Bloch-Theorem");

    let (err, text) = server.call(
        4,
        "eingang_vorschlag",
        json!({"titel": "..\\..\\C:\\x", "text": "Neue Idee", "typ_vorschlag": "notiz",
               "bezug": ["01JC8Z5Q6V3T9X0M2K4N7R8S1A"]}),
    );
    assert!(!err, "{text}");
    let written: Value = serde_json::from_str(&text).unwrap();
    let pfad = written["pfad"].as_str().unwrap();
    let name = pfad.strip_prefix("eingang/").unwrap();
    assert!(!name.contains(['/', '\\']), "{pfad}");
    let content = std::fs::read_to_string(dir.path().join("eingang").join(name)).unwrap();
    assert!(content.contains("quelle: mcp"));
    assert!(content.contains("Neue Idee"));

    // Tool failures are results with isError, and the server keeps running.
    let (err, text) = server.call(5, "eingang_vorschlag", json!({"titel": "  ", "text": "x"}));
    assert!(err, "{text}");
    let (err, _) = server.call(6, "lies", json!({"pfad": "../vault.json"}));
    assert!(err);
    let (err, text) = server.call(7, "lies", json!({"id": "01JC8Z5Q6V3T9X0M2K4N7R8S1A"}));
    assert!(!err, "{text}");
    assert!(text.contains("Periodische"));
    let (err, text) = server.call(8, "status", json!({}));
    assert!(!err, "{text}");
    assert_eq!(server.request(9, "ping", json!({})), json!({}));

    // Closing stdin ends the session cleanly.
    drop(server.stdin.take());
    let start = std::time::Instant::now();
    let status = loop {
        if let Some(status) = server.child.try_wait().unwrap() {
            break status;
        }
        if start.elapsed() > TIMEOUT {
            let _ = server.child.kill();
            panic!("lern-mcp did not exit after stdin was closed");
        }
        std::thread::sleep(Duration::from_millis(20));
    };
    assert!(status.success());
}

#[test]
fn refuses_to_start_without_a_vault() {
    let dir = tempfile::tempdir().unwrap();
    let out = Command::new(env!("CARGO_BIN_EXE_lern-mcp"))
        .arg("--vault")
        .arg(dir.path())
        .stdin(Stdio::null())
        .output()
        .unwrap();
    assert!(!out.status.success());
    assert!(out.stdout.is_empty(), "stdout must stay clean for JSON-RPC");
    assert!(!out.stderr.is_empty());
}

fn kopiere(von: &std::path::Path, nach: &std::path::Path) {
    std::fs::create_dir_all(nach).unwrap();
    for e in std::fs::read_dir(von).unwrap() {
        let e = e.unwrap();
        if e.file_type().unwrap().is_dir() {
            kopiere(&e.path(), &nach.join(e.file_name()));
        } else {
            std::fs::copy(e.path(), nach.join(e.file_name())).unwrap();
        }
    }
}

#[test]
fn prompts_and_building_over_stdio() {
    let dir = tempfile::tempdir().unwrap();
    let beispiel =
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../docs/beispiel/vault");
    kopiere(&beispiel, dir.path());
    let vault = lern_core::Vault::open(dir.path()).unwrap();
    lern_core::bruecke::schreiben_setzen(&vault, true).unwrap();

    let mut server = Server::start(dir.path());
    let init = server.request(
        1,
        "initialize",
        json!({"protocolVersion": "2025-06-18", "capabilities": {},
               "clientInfo": {"name": "test", "version": "0"}}),
    );
    assert!(init["capabilities"]["prompts"].is_object());
    server.send(&json!({"jsonrpc": "2.0", "method": "notifications/initialized"}));

    let liste = server.request(2, "prompts/list", json!({}));
    let mut namen: Vec<&str> = liste["prompts"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["name"].as_str().unwrap())
        .collect();
    namen.sort_unstable();
    assert_eq!(
        namen,
        [
            "altpruefung_erfassen",
            "aufgabe_aus_altpruefung",
            "lernpfad_bauen",
            "status_besprechen",
            "tutor_begleitung"
        ]
    );
    // A prompt without arguments still answers.
    let status = server.request(9, "prompts/get", json!({"name": "status_besprechen"}));
    assert!(status["messages"][0]["content"]["text"]
        .as_str()
        .unwrap()
        .contains("`ausblick`"));
    let titel: Vec<&str> = liste["prompts"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|p| p["title"].as_str())
        .collect();
    assert!(
        titel.contains(&"Aufgabe aus Altprüfung übernehmen"),
        "{titel:?}"
    );

    let prompt = server.request(
        3,
        "prompts/get",
        json!({"name": "lernpfad_bauen", "arguments": {"fach": "TM"}}),
    );
    let text = prompt["messages"][0]["content"]["text"].as_str().unwrap();
    assert!(
        text.contains("bauanleitung") && text.contains("lektion_entwurf"),
        "{text}"
    );

    let tools = server.request(4, "tools/list", json!({}));
    let namen: Vec<&str> = tools["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["name"].as_str().unwrap())
        .collect();
    for name in [
        "lernstand",
        "bauanleitung",
        "lektion_entwurf",
        "aufgabe_entwurf",
        "pruefung_entwurf",
        "applet_entwurf",
        "lektion_pruefen",
        "pruefung_pruefen",
        "applet_pruefen",
    ] {
        assert!(namen.contains(&name), "{name} fehlt");
    }

    let (err, text) = server.call(5, "bauanleitung", json!({"art": "aufgabe", "fach": "TM"}));
    assert!(!err, "{text}");
    let anleitung: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(anleitung["werkzeuge"]["entwurf"], "aufgabe_entwurf");

    let entwurf = "---\ntyp: lektion\nschema: 1\ntitel: Übung\nfach: 01M61H2CE45YKR6N0PCTWSMM3C\nthema: 01M61H2CKRFX9D24ABQ3HJ2CND\nrolle: uebung\nki: ungeprueft\n---\nEinleitung.\n\n## Aufgabe {#s-aufgabe verdeckt_ab=C}\n\n:::frage\nWie groß ist $T$?\n\n```antwort\nart: zahl\nwert: 3.14\neinheit: s\n```\n:::\n\n:::hinweise\n1. a\n2. b\n3. c\n4. d\n:::\n\n:::loesung\nSo.\n:::\n";
    let (err, text) = server.call(6, "aufgabe_entwurf", json!({"text": entwurf}));
    assert!(!err, "{text}");
    let antwort: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(antwort["gespeichert"], true);
    let datei = antwort["datei"].as_str().unwrap();
    assert!(datei.starts_with("eingang/lektionen/"));
    assert!(dir.path().join(datei).is_file());
    let hinweis = antwort["befunde"]
        .as_array()
        .unwrap()
        .iter()
        .find(|b| b["regel"] == "lektion.hinweise")
        .expect("Befund zu den Hinweisen");
    assert!(hinweis["zeile"].as_u64().is_some());

    // The fixed text replaces the draft, but only when that is asked for.
    let stand = antwort["stand"].as_str().unwrap().to_string();
    let fertig = std::fs::read_to_string(dir.path().join(datei))
        .unwrap()
        .replace("4. d\n", "");
    let (err, text) = server.call(7, "aufgabe_entwurf", json!({"text": fertig}));
    assert!(err, "{text}");
    assert!(text.contains("still"), "{text}");
    let (err, text) = server.call(
        7,
        "aufgabe_entwurf",
        json!({"text": fertig, "aendern": true, "stand": stand}),
    );
    assert!(!err, "{text}");
    let antwort: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(antwort["ersetzt"], true);
    assert_eq!(antwort["bereit"], true, "{text}");
    assert_eq!(antwort["warnungen"], 0, "{text}");
    let (err, text) = server.call(
        8,
        "lektion_pruefen",
        json!({"pfad": datei, "art": "aufgabe"}),
    );
    assert!(!err, "{text}");
    assert!(text.contains("\"bereit\": true"), "{text}");
}

fn bereit(dir: &std::path::Path, args: &[&str]) -> Server {
    bereit_mit_env(dir, args, &[])
}

fn bereit_mit_env(dir: &std::path::Path, args: &[&str], env: &[(&str, &str)]) -> Server {
    let mut server = Server::mit_args_und_env(dir, args, env);
    server.request(
        1,
        "initialize",
        json!({"protocolVersion": "2025-06-18", "capabilities": {},
               "clientInfo": {"name": "Prüf-Client", "version": "0"}}),
    );
    server.send(&json!({"jsonrpc": "2.0", "method": "notifications/initialized"}));
    server
}

const GEBIET: &str = "---\ntyp: fach\nschema: 1\ntitel: Sterne\n---\nEin Hobby.\n";

/// The way a real client sees it: closed by default, opened by the switch while the server runs,
/// and the name it gave itself in the trail.
#[test]
fn the_release_switch_works_while_the_server_runs() {
    let dir = tempfile::tempdir().unwrap();
    let vault = lern_core::Vault::init(dir.path()).unwrap();
    let mut server = bereit(dir.path(), &[]);

    let (err, text) = server.call(2, "fach_schreiben", json!({"text": GEBIET}));
    assert!(err, "{text}");
    assert!(text.contains("Einstellungen › MCP"), "{text}");
    assert_eq!(
        std::fs::read_dir(dir.path().join("faecher"))
            .unwrap()
            .count(),
        1
    ); // .gitkeep

    let (err, text) = server.call(
        3,
        "fach_schreiben",
        json!({"text": GEBIET, "trocken": true}),
    );
    assert!(!err, "{text}");
    assert!(text.contains("\"gespeichert\": false"), "{text}");

    lern_core::bruecke::schreiben_setzen(&vault, true).unwrap();
    let (err, text) = server.call(4, "fach_schreiben", json!({"text": GEBIET}));
    assert!(!err, "{text}");
    let (err, text) = server.call(5, "schreibspur", json!({}));
    assert!(!err, "{text}");
    let spur: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(spur["spur"][0]["werkzeug"], "fach_schreiben");
    assert_eq!(spur["spur"][0]["client"], "Prüf-Client");

    let (err, text) = server.call(6, "bauanleitung", json!({}));
    assert!(!err, "{text}");
    let anleitung: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(anleitung["inhaltsarten"].as_array().unwrap().len(), 12);

    lern_core::bruecke::schreiben_setzen(&vault, false).unwrap();
    let (err, _) = server.call(7, "fach_schreiben", json!({"text": GEBIET}));
    assert!(err);
}

/// BUEHNE-9: a mark goes out with the command; a text not on a page already read is refused with
/// the closest lines, and nothing is sent.
#[test]
fn zeige_pdf_points_at_a_text_or_says_why_not() {
    let dir = tempfile::tempdir().unwrap();
    let vault = lern_core::Vault::init(dir.path()).unwrap();
    std::fs::create_dir_all(dir.path().join("quellen/dateien")).unwrap();
    std::fs::write(dir.path().join("quellen/dateien/optik.pdf"), "x").unwrap();
    let seite = |seite, text: &str| lern_core::quelltext::SeitenText {
        seite,
        text: text.into(),
    };
    lern_core::pdftext::ablegen(
        &vault,
        "optik.pdf",
        &[seite(1, "Der Brewster-\nwinkel\nReflexion an Glas")],
    )
    .unwrap();
    let mut server = bereit(dir.path(), &[]);

    let (err, text) = server.call(
        2,
        "zeige_pdf",
        json!({"quelle": "optik.pdf", "seite": 1, "markiere": {"text": "Brewster-Winkel", "bereich": {"x": 0.1, "y": 0.2, "b": 0.5, "h": 0.1}}}),
    );
    assert!(!err, "{text}");
    let out: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(out["gesendet"]["markiere"]["text"], "Brewster-Winkel");
    assert_eq!(out["gesendet"]["markiere"]["bereich"]["h"], 0.1);

    let (err, text) = server.call(
        3,
        "zeige_pdf",
        json!({"quelle": "optik.pdf", "seite": 1, "markiere": {"text": "Brechung an Glas"}}),
    );
    assert!(err, "{text}");
    assert!(
        text.contains("nicht auf Seite 1") && text.contains("„Reflexion an Glas“"),
        "{text}"
    );

    // VERTRAG-1: a frame beside `markiere` is refused with the fields there are, not dropped.
    let (err, text) = server.call(
        4,
        "zeige_pdf",
        json!({"quelle": "optik.pdf", "seite": 1, "bereich": {"x": 0, "y": 0, "b": 1, "h": 1}}),
    );
    assert!(
        err && text.contains("bereich") && text.contains("markiere"),
        "{text}"
    );
    let (err, text) = server.call(5, "brett_lege", json!({"satz": "x", "text": "y"}));
    assert!(err && text.contains("`text`"), "{text}");
    assert_eq!(
        lern_core::buehne::befehle_nach(&vault, None).unwrap().len(),
        1
    );
}

/// BUEHNE-10: a command goes to a side of the tutor window, and `wo_bin_ich` names both sides.
#[test]
fn zeige_goes_to_a_side_and_wo_bin_ich_names_both() {
    let dir = tempfile::tempdir().unwrap();
    let vault = lern_core::Vault::init(dir.path()).unwrap();
    std::fs::create_dir_all(dir.path().join("quellen/dateien")).unwrap();
    std::fs::write(dir.path().join("quellen/dateien/blatt.pdf"), "x").unwrap();
    let mut server = bereit(dir.path(), &[]);

    let (err, text) = server.call(
        2,
        "zeige_pdf",
        json!({"quelle": "blatt.pdf", "seite": 2, "spalte": "links"}),
    );
    assert!(!err, "{text}");
    let out: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(
        (out["spalte"].as_str(), out["gesendet"]["seite"].as_u64()),
        (Some("links"), Some(2))
    );
    let (err, text) = server.call(
        3,
        "zeige_link",
        json!({"url": "https://x.org", "titel": "Video", "spalte": "mitte"}),
    );
    assert!(err, "{text}");
    let (err, text) = server.call(
        4,
        "zeige_link",
        json!({"url": "https://x.org", "titel": "Video"}),
    );
    assert!(!err, "{text}");
    let gesendet = lern_core::buehne::befehle_nach(&vault, None).unwrap();
    let seiten: Vec<_> = gesendet.iter().map(|(_, g)| g.spalte).collect();
    assert_eq!(seiten, [Some(lern_core::buehne::Spalte::Links), None]);

    // The app shows both: the PDF on the left, the link on the right.
    let z = lern_core::buehne::Zustand {
        ansicht: "tutor".into(),
        buehne: Some(gesendet[1].1.befehl.clone()),
        split: true,
        links: Some(lern_core::buehne::Links {
            buehne: Some(gesendet[0].1.befehl.clone()),
            pdf: Some(lern_core::buehne::PdfStelle {
                datei: "blatt.pdf".into(),
                seite: 2,
                markierung: None,
            }),
            ..Default::default()
        }),
        ..Default::default()
    };
    lern_core::buehne::zustand_schreiben(&vault, &z, chrono::Local::now().fixed_offset()).unwrap();
    let (err, text) = server.call(5, "wo_bin_ich", json!({}));
    assert!(!err, "{text}");
    let w: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(w["app"]["buehne"]["art"], "link");
    assert_eq!(w["app"]["links"]["buehne"]["datei"], "blatt.pdf");
    assert_eq!(w["app"]["links"]["pdf"]["seite"], 2);
}

#[test]
fn read_only_servers_stay_closed() {
    let dir = tempfile::tempdir().unwrap();
    let vault = lern_core::Vault::init(dir.path()).unwrap();
    lern_core::bruecke::schreiben_setzen(&vault, true).unwrap();
    let mut server = bereit(dir.path(), &["--nur-lesen"]);
    let (err, text) = server.call(2, "fach_schreiben", json!({"text": GEBIET}));
    assert!(err, "{text}");
    assert!(text.contains("--nur-lesen"), "{text}");
    let (err, text) = server.call(3, "status", json!({}));
    assert!(!err, "{text}");
    let status: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(status["schreiben"]["erlaubt"], false);
}

/// Every stdio client starts its own server. Two of them change one note at the same time: one
/// wins, the other one is told its version is old, in every round and whichever came first.
#[test]
fn two_server_processes_do_not_lose_a_change() {
    let dir = tempfile::tempdir().unwrap();
    let vault = lern_core::Vault::init(dir.path()).unwrap();
    lern_core::bruecke::schreiben_setzen(&vault, true).unwrap();
    let mut a = bereit(dir.path(), &[]);
    let mut b = bereit(dir.path(), &[]);
    let notiz = "---\ntyp: notiz\nschema: 1\ntitel: Geteilt\n---\nAnfang\n";
    let (err, text) = a.call(2, "notiz_schreiben", json!({"text": notiz}));
    assert!(!err, "{text}");
    let erst: Value = serde_json::from_str(&text).unwrap();
    let datei = dir.path().join(erst["datei"].as_str().unwrap());
    let mut stand = erst["stand"].as_str().unwrap().to_string();
    for runde in 0..8u64 {
        let id = 10 + runde;
        let alt = std::fs::read_to_string(&datei).unwrap();
        let von_a = format!("{alt}a{runde}\n");
        let von_b = format!("{alt}b{runde}\n");
        a.schicke(
            id,
            "notiz_schreiben",
            json!({"text": von_a, "aendern": true, "stand": stand}),
        );
        b.schicke(
            id,
            "notiz_schreiben",
            json!({"text": von_b, "aendern": true, "stand": stand}),
        );
        let (fa, ta) = a.antwort(id);
        let (fb, tb) = b.antwort(id);
        assert!(fa != fb, "genau einer gewinnt: {ta} / {tb}");
        let (sieger, verlierer) = if fa { (tb, ta) } else { (ta, tb) };
        assert!(verlierer.contains("hat sich geändert"), "{verlierer}");
        let v: Value = serde_json::from_str(&sieger).unwrap();
        stand = v["stand"].as_str().unwrap().to_string();
        let jetzt = std::fs::read_to_string(&datei).unwrap();
        assert!(jetzt == if fa { von_b } else { von_a }, "{jetzt}");
    }
    let (err, text) = a.call(30, "schreibspur", json!({"anzahl": 100}));
    assert!(!err, "{text}");
    let spur: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(spur["anzahl"], 9, "{text}");
}

/// claude.ai treats a tool without hints as destructive and open-world (MCP defaults) and then
/// offers only "allow once", so every tool states all four hints honestly.
#[test]
fn every_tool_states_all_hints() {
    let dir = tempfile::tempdir().unwrap();
    lern_core::Vault::init(dir.path()).unwrap();
    let mut server = bereit(dir.path(), &[]);
    let list = server.request(2, "tools/list", json!({}));
    for tool in list["tools"].as_array().unwrap() {
        let name = tool["name"].as_str().unwrap();
        let a = &tool["annotations"];
        for hint in [
            "readOnlyHint",
            "destructiveHint",
            "idempotentHint",
            "openWorldHint",
        ] {
            assert!(a[hint].is_boolean(), "{name}: {hint} fehlt in {a}");
        }
        assert!(
            !a["title"].as_str().unwrap_or_default().is_empty(),
            "{name}: title fehlt"
        );
        if a["readOnlyHint"] == json!(true) || name.starts_with("zeige_") {
            assert_eq!(a["destructiveHint"], json!(false), "{name}");
        }
        // The stage tools write to the command log, so they are never read-only.
        if name.starts_with("zeige_") || name == "buehne_bild" {
            assert_eq!(a["readOnlyHint"], json!(false), "{name}");
        }
    }
}

fn beispiel_vault() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    let beispiel =
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../docs/beispiel/vault");
    kopiere(&beispiel, dir.path());
    let vault = lern_core::Vault::open(dir.path()).unwrap();
    lern_core::bruecke::schreiben_setzen(&vault, true).unwrap();
    dir
}

fn werkzeug_namen(server: &mut Server) -> Vec<String> {
    let list = server.request(2, "tools/list", json!({}));
    let mut namen: Vec<String> = list["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["name"].as_str().unwrap().to_string())
        .collect();
    namen.sort();
    namen
}

/// Refused either as a JSON-RPC error or as a tool result with `isError`.
fn abgelehnt(server: &mut Server, id: u64, tool: &str, arguments: Value) -> bool {
    server.schicke(id, tool, arguments);
    loop {
        let line = server.lines.recv_timeout(TIMEOUT).expect("no answer");
        let msg: Value = serde_json::from_str(&line).unwrap();
        if msg["id"] == json!(id) {
            return msg.get("error").is_some() || msg["result"]["isError"] == json!(true);
        }
    }
}

const LEKTION: &str = "01M61H2CRWABBTQCJQ6750P1X2";

/// `--rolle tutor` offers what the tutor of the app has, from the same list, and nothing else.
#[test]
fn the_tutor_role_offers_exactly_the_tools_of_the_tutor() {
    let dir = beispiel_vault();
    let mut server = bereit(dir.path(), &["--rolle", "tutor"]);
    let mut soll: Vec<String> =
        lern_core::skills::werkzeuge_von(&lern_core::skills::waehle(lern_core::skills::FREI))
            .iter()
            .map(|w| w.name.to_string())
            // The card would reach nobody: the motor has no way into the app yet.
            .filter(|n| n != "karte_zeigen")
            .collect();
    soll.sort();
    assert_eq!(werkzeug_namen(&mut server), soll);
    // Every prompt of the bridge names tools the role does not have.
    let prompts = server.request(9, "prompts/list", json!({}));
    assert_eq!(prompts["prompts"], json!([]), "{prompts}");

    let schreiben = json!({"text": "---\ntyp: lektion\n---\nx\n"});
    assert!(abgelehnt(&mut server, 3, "lektion_schreiben", schreiben));
    assert!(abgelehnt(
        &mut server,
        4,
        "lektion_lesen",
        json!({"id": LEKTION})
    ));
}

#[test]
fn the_tutor_role_reads_through_the_view_of_the_tutor() {
    let dir = beispiel_vault();
    let fach = "faecher/01M61H2CE45YKR6N0PCTWSMM3C-testfach-mechanik";
    let verdeckt = "01M61H2E0000000000000000P2";
    std::fs::create_dir_all(dir.path().join(format!("{fach}/pruefungen"))).unwrap();
    std::fs::write(
        dir.path().join(format!("{fach}/pruefungen/{verdeckt}-wise.md")),
        format!("---\nid: {verdeckt}\ntyp: pruefung\nschema: 1\ntitel: WiSe\nfach: 01M61H2CE45YKR6N0PCTWSMM3C\nart: pruefung\nunberuehrt: true\nteilaufgaben:\n- nr: '1'\n  punkte: 10\n---\nGeheime Aufgabe Wellenpaket.\n"),
    )
    .unwrap();
    let mut server = bereit(dir.path(), &["--rolle", "tutor"]);

    // A solution before the attempt.
    let (err, text) = server.call(5, "lies", json!({"id": LEKTION}));
    assert!(!err, "{text}");
    assert!(!text.contains("Zweimal ableiten ergibt"), "{text}");

    // An exam kept back.
    let (err, text) = server.call(6, "lies", json!({"id": verdeckt}));
    assert!(err && !text.contains("Wellenpaket"), "{text}");

    // The bridge without the role still shows both.
    drop(server);
    let mut bruecke = bereit(dir.path(), &[]);
    let (err, text) = bruecke.call(7, "lektion_lesen", json!({"id": LEKTION}));
    assert!(!err && text.contains("Zweimal ableiten ergibt"), "{text}");
}

/// Without a role the server is the whole bridge, as before.
#[test]
fn without_a_role_the_bridge_stays_whole() {
    let dir = beispiel_vault();
    let mut server = bereit(dir.path(), &[]);
    let namen = werkzeug_namen(&mut server);
    for name in ["lektion_schreiben", "lektion_lesen", "status", "lies"] {
        assert!(namen.iter().any(|n| n == name), "{name}");
    }
    assert!(!namen.iter().any(|n| n == "was_ist_dran"));
}

fn eingang_zahl(d: &std::path::Path) -> usize {
    std::fs::read_dir(d.join("eingang")).map_or(0, |r| r.count())
}

fn vorschlag(n: usize) -> Value {
    json!({"titel": format!("Vorschlag {n}"), "text": "Noch eine Aufgabe dazu."})
}

/// `--nur-lesen` holds in the role too, and says so instead of writing.
#[test]
fn the_tutor_role_read_only_writes_nothing() {
    let dir = beispiel_vault();
    let vorher = eingang_zahl(dir.path());
    let mut server = bereit(dir.path(), &["--rolle", "tutor", "--nur-lesen"]);
    let (err, text) = server.call(10, "eingang_vorschlag", vorschlag(1));
    assert!(err && text.contains("--nur-lesen"), "{text}");
    let (err, text) = server.call(
        11,
        "notiz_kommentieren",
        json!({"notiz": "01M61H2CRWABBTQCJQ6750P1X2", "text": "Gut."}),
    );
    assert!(err && text.contains("--nur-lesen"), "{text}");
    assert_eq!(eingang_zahl(dir.path()), vorher);
    let (err, text) = server.call(12, "lies", json!({"id": LEKTION}));
    assert!(!err, "{text}");
}

/// The trail is the learner's control: a write without a click says so, and the limit per answer
/// holds over the calls of one run.
#[test]
fn a_proposal_without_a_click_says_so_in_the_trail_and_is_limited() {
    let dir = beispiel_vault();
    let vorher = eingang_zahl(dir.path());
    let mut server = bereit(dir.path(), &["--rolle", "tutor"]);
    for n in 1..=3 {
        let (err, text) = server.call(20 + n as u64, "eingang_vorschlag", vorschlag(n));
        assert!(!err, "{text}");
    }
    let (err, text) = server.call(30, "eingang_vorschlag", vorschlag(4));
    assert!(err, "{text}");
    assert_eq!(eingang_zahl(dir.path()), vorher + 3);

    let vault = lern_core::Vault::open(dir.path()).unwrap();
    let spur = lern_core::log::read_all(&vault.path(lern_core::bruecke::SPUR_ORDNER)).unwrap();
    let vorhaben: Vec<&str> = spur
        .events
        .iter()
        .filter(|e| e.get("werkzeug").and_then(Value::as_str) == Some("vorhaben"))
        .filter_map(|e| e.get("ergebnis").and_then(Value::as_str))
        .collect();
    assert_eq!(vorhaben, ["ohne_klick"; 3]);
}

/// Review #566: the subscription's tutor gets the kind of the question as `--art`; the first new
/// block of the run takes it, after it he picks.
#[test]
fn the_tutor_role_holds_the_kind_of_the_question_for_the_first_block() {
    let dir = beispiel_vault();
    lern_core::Vault::open(dir.path())
        .unwrap()
        .set_device("pc")
        .unwrap();
    let block = |art: &str, teil: Option<&str>| {
        json!({"elemente": [{"art": "text", "text": "Spin"}],
            "block": {"art": art, "schritte": [{"kachel": 1, "teil": teil, "satz": format!("So ist es, {art}.")}]}})
    };
    let mut server = bereit(dir.path(), &["--rolle", "tutor", "--art", "vergleich"]);
    let (err, text) = server.call(60, "brett_block", block("frei", None));
    assert!(err && text.contains("`vergleich` (Vergleich)"), "{text}");
    let (err, text) = server.call(61, "brett_block", block("vergleich", Some("kopf")));
    assert!(!err, "{text}");
    let (err, text) = server.call(62, "brett_block", block("frei", None));
    assert!(!err, "{text}");
}

/// Z1d-K, review finding 6: how exact the question asks for reaches the subscription's tutor as
/// `--genauigkeit`, held for the first new block as over the API.
#[test]
fn the_tutor_role_holds_how_exact_the_question_asks_for() {
    let dir = beispiel_vault();
    lern_core::Vault::open(dir.path())
        .unwrap()
        .set_device("pc")
        .unwrap();
    let block = |genau: &str| {
        json!({"elemente": [{"art": "text", "text": "Spin"}],
            "block": {"art": "frei", "genauigkeit": genau, "schritte": [{"kachel": 1, "satz": format!("So ist es, {genau}.")}]}})
    };
    let mut server = bereit(dir.path(), &["--rolle", "tutor", "--genauigkeit", "kurz"]);
    let (err, text) = server.call(70, "brett_block", block("normal"));
    assert!(err && text.contains("„kurz“"), "{text}");
    let (err, text) = server.call(71, "brett_block", block("kurz"));
    assert!(!err, "{text}");
}

/// The role offers the board and the logs of the hour and writes them at once; `--nur-lesen`
/// refuses that, while a dry run and reading go on.
#[test]
fn the_tutor_role_writes_on_the_board_and_not_when_read_only() {
    let dir = beispiel_vault();
    lern_core::Vault::open(dir.path())
        .unwrap()
        .set_device("pc")
        .unwrap();
    let bretter = || {
        std::fs::read_dir(dir.path().join("bretter"))
            .unwrap()
            .count()
    };
    let schritt = json!({"lektion": LEKTION, "schritt": 1, "satz": "Ansatz.",
        "elemente": [{"art": "text", "text": "Ansatz", "x": 2, "y": 2}]});
    let mut trocken = schritt.clone();
    trocken["trocken"] = json!(true);

    let mut server = bereit(dir.path(), &["--rolle", "tutor", "--nur-lesen"]);
    let namen = werkzeug_namen(&mut server);
    for n in [
        "brett_lege",
        "brett_lesen",
        "beleg_melden",
        "tutor_beleg_zurueck",
        "aufgabe_stellen",
        "hinweis_geben",
        "schritt_vorrechnen",
        "loesung_zeigen",
        "blatt_stand",
        "tutor_sitzung_eintragen",
    ] {
        assert!(namen.iter().any(|m| m == n), "{n}");
    }
    let aufgabe = json!({"lektion": LEKTION, "schritt": "s-ansatz"});
    let (err, text) = server.call(47, "aufgabe_stellen", aufgabe.clone());
    assert!(err && text.contains("--nur-lesen"), "{text}");
    let mut probe = aufgabe.clone();
    probe["trocken"] = json!(true);
    let (err, text) = server.call(48, "aufgabe_stellen", probe);
    assert!(!err && text.contains("\"trocken\": true"), "{text}");
    let (err, text) = server.call(40, "brett_lege", schritt.clone());
    assert!(err && text.contains("--nur-lesen"), "{text}");
    let (err, text) = server.call(
        45,
        "tutor_beleg_zurueck",
        json!({"beleg": "01M61H2D000000000000000B01"}),
    );
    assert!(err && text.contains("--nur-lesen"), "{text}");
    let (err, text) = server.call(
        46,
        "tutor_beleg_zurueck",
        json!({"beleg": "01M61H2D000000000000000B01", "trocken": true}),
    );
    assert!(err && text.contains("gibt es nicht"), "{text}");
    let (err, text) = server.call(41, "brett_lege", trocken);
    assert!(!err, "{text}");
    let (err, text) = server.call(42, "brett_lesen", json!({"lektion": LEKTION}));
    assert!(!err && text.contains("noch kein Brett"), "{text}");
    assert_eq!(bretter(), 1);
    drop(server);

    let mut server = bereit(dir.path(), &["--rolle", "tutor"]);
    let (err, text) = server.call(43, "brett_lege", schritt);
    assert!(!err, "{text}");
    let (err, text) = server.call(44, "brett_lesen", json!({"lektion": LEKTION}));
    assert!(!err && text.contains("\"kurz\":\"Ansatz\""), "{text}");
    assert_eq!(bretter(), 2);
    // The board opens in the tutor window (B6).
    let v = lern_core::Vault::open(dir.path()).unwrap();
    let befehle = lern_core::buehne::befehle_nach(&v, None).unwrap();
    assert!(
        matches!(befehle.as_slice(), [(_, g)] if matches!(g.befehl, lern_core::buehne::Befehl::Brett { .. })),
        "{befehle:?}"
    );
    let (err, text) = server.call(49, "aufgabe_stellen", aufgabe);
    assert!(!err && !text.contains("Zweimal ableiten"), "{text}");
    let id = serde_json::from_str::<Value>(&text).unwrap()["aufgabe"]["id"]
        .as_str()
        .unwrap()
        .to_string();
    let (err, text) = server.call(50, "loesung_zeigen", json!({"aufgabe": id}));
    assert!(err && text.contains("Versuch"), "{text}");
    let (err, text) = server.call(
        51,
        "loesung_zeigen",
        json!({"aufgabe": id, "weiss_nicht": true}),
    );
    assert!(!err && text.contains("Zweimal ableiten"), "{text}");
}

/// KERN-3b: the bridge (the tutor of the subscription) practises with the tools and rules of the
/// tutor: same schema, writing, the solution only after an attempt, exams kept back stay shut, and
/// without the switch it refuses in words. The session counts in the list and in learning time.
#[test]
fn the_bridge_practises_like_the_tutor() {
    let dir = beispiel_vault();
    let vault = lern_core::Vault::open(dir.path()).unwrap();
    vault.set_device("pc").unwrap();
    let uebe = [
        "aufgabe_stellen",
        "hinweis_geben",
        "schritt_vorrechnen",
        "loesung_zeigen",
    ];
    let tools = |server: &mut Server| server.request(2, "tools/list", json!({}))["tools"].clone();
    let mut tutor = bereit(dir.path(), &["--rolle", "tutor"]);
    let soll = tools(&mut tutor);
    drop(tutor);

    let mut server = bereit(dir.path(), &[]);
    let ist = tools(&mut server);
    let finde = |l: &Value, n: &str| {
        l.as_array()
            .unwrap()
            .iter()
            .find(|t| t["name"] == n)
            .cloned()
            .unwrap_or_else(|| panic!("{n} fehlt"))
    };
    for n in uebe {
        let (b, t) = (finde(&ist, n), finde(&soll, n));
        assert_eq!(b["inputSchema"], t["inputSchema"], "{n}");
        assert!(
            b["description"]
                .as_str()
                .unwrap()
                .starts_with(t["description"].as_str().unwrap()),
            "{n}"
        );
        assert_eq!(b["annotations"]["readOnlyHint"], json!(false), "{n}");
    }

    let (err, text) = server.call(
        3,
        "aufgabe_stellen",
        json!({"lektion": LEKTION, "schritt": "s-ansatz"}),
    );
    assert!(!err && !text.contains("Zweimal ableiten"), "{text}");
    let antwort: Value = serde_json::from_str(&text).unwrap();
    let id = antwort["aufgabe"]["id"].as_str().unwrap().to_string();
    let sitzung = antwort["sitzung"].as_str().unwrap().to_string();
    let (err, text) = server.call(4, "loesung_zeigen", json!({"aufgabe": id}));
    assert!(err && text.contains("Versuch"), "{text}");
    let (err, text) = server.call(5, "schritt_vorrechnen", json!({"aufgabe": id, "text": "x"}));
    assert!(err && text.contains("Versuch"), "{text}");
    let (err, text) = server.call(
        6,
        "hinweis_geben",
        json!({"aufgabe": id, "stufe": 1, "versuch": "omega = D/m"}),
    );
    assert!(!err && text.contains("zweimal"), "{text}");
    let (err, text) = server.call(7, "loesung_zeigen", json!({"aufgabe": id}));
    assert!(!err && text.contains("Zweimal ableiten"), "{text}");

    // The session is in the list of the app and counts as learning time while it is open.
    let liste = lern_core::gefuehrt::liste(&vault).unwrap();
    assert!(liste.iter().any(|z| z.id == sitzung), "{liste:?}");
    let events = lern_core::log::read_shared(&vault.path("sitzungen")).unwrap();
    let zeit = lernzeit_nach_minuten(
        &events.events,
        &sitzung,
        chrono::Local::now().fixed_offset(),
        3,
    );
    assert!(zeit >= chrono::Duration::minutes(2), "{zeit:?}");

    // A lesson of an exam kept back stays shut.
    let fach = "faecher/01M61H2CE45YKR6N0PCTWSMM3C-testfach-mechanik";
    let verdeckt = "01M61H2E0000000000000000P2";
    std::fs::create_dir_all(dir.path().join(format!("{fach}/pruefungen"))).unwrap();
    std::fs::write(
        dir.path().join(format!("{fach}/pruefungen/{verdeckt}-wise.md")),
        format!("---\nid: {verdeckt}\ntyp: pruefung\nschema: 1\ntitel: WiSe\nfach: 01M61H2CE45YKR6N0PCTWSMM3C\nart: pruefung\nunberuehrt: true\nteilaufgaben:\n- nr: '1'\n  punkte: 10\n  lektionen: ['{LEKTION}']\n---\nGeheim.\n"),
    )
    .unwrap();
    let (err, text) = server.call(8, "aufgabe_stellen", json!({"lektion": LEKTION}));
    assert!(err && text.contains("zurückgehalten"), "{text}");
    std::fs::remove_file(
        dir.path()
            .join(format!("{fach}/pruefungen/{verdeckt}-wise.md")),
    )
    .unwrap();

    // Without the switch nothing is written, the answer says why; a dry run still checks.
    lern_core::bruecke::schreiben_setzen(&vault, false).unwrap();
    let zeilen = || {
        lern_core::log::read_shared(&vault.path("sitzungen"))
            .unwrap()
            .events
            .len()
    };
    let vorher = zeilen();
    let (err, text) = server.call(9, "aufgabe_stellen", json!({"lektion": LEKTION}));
    assert!(err && text.contains("Einstellungen › MCP"), "{text}");
    let (err, text) = server.call(
        10,
        "hinweis_geben",
        json!({"aufgabe": id, "weiss_nicht": true}),
    );
    assert!(err && text.contains("Einstellungen › MCP"), "{text}");
    let (err, text) = server.call(
        11,
        "aufgabe_stellen",
        json!({"lektion": LEKTION, "trocken": true}),
    );
    assert!(!err && text.contains("\"trocken\": true"), "{text}");
    assert_eq!(zeilen(), vorher);
}

/// Test point 26: with `LERN_TEST_KAPUTTE_FORMEL=1` in a test vault, the first `brett_block` call
/// (and the first `brett_lege` call) gets a formula rejection and writes nothing; the second call
/// in the same process succeeds.
/// In a real vault the switch never fires.
#[test]
fn kaputte_formel_switch_rejects_first_brett_block_in_test_vault_and_leaves_board_empty() {
    let tmp = tempfile::tempdir().unwrap();
    let test_dir = tmp.path().join("testvault");
    let vorlage =
        std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../docs/beispiel/vault");
    let vault =
        lern_core::testvault::erzeuge(&vorlage, &test_dir, chrono::Local::now().fixed_offset())
            .unwrap();
    let vorher = lern_core::bretter::liste(&vault).unwrap().len();

    let aufruf = json!({
        "elemente": [{
            "art": "rechnung",
            "x": 0, "y": 0,
            "zeilen": [{"herkunft": "hergeleitet", "links": "$E(r)$", "rechts": "$\\frac{Q}{4\\pi\\varepsilon_0 r^2}$"}]
        }],
        "block": {
            "art": "frei",
            "thema": "Gaußsches Gesetz",
            "schritte": [{"kachel": 1, "zeile": 0, "satz": "Wir setzen das Feld an."}]
        }
    });

    let mut server = bereit_mit_env(
        &test_dir,
        &["--rolle", "tutor"],
        &[("LERN_TEST_KAPUTTE_FORMEL", "1")],
    );
    let (err, text) = server.call(2, "brett_block", aufruf.clone());
    assert!(
        err,
        "first call must fail under kaputte_formel switch: {text}"
    );
    assert_eq!(
        lern_core::bretter::liste(&vault).unwrap().len(),
        vorher,
        "failed block must leave no board or tile behind"
    );

    let (err, text) = server.call(3, "brett_block", aufruf.clone());
    assert!(!err, "second call in same process must succeed: {text}");
    assert_eq!(lern_core::bretter::liste(&vault).unwrap().len(), vorher + 1);

    // `brett_lege` goes through the same switch: a fresh process re-arms it.
    let mut lege_server = bereit_mit_env(
        &test_dir,
        &["--rolle", "tutor"],
        &[("LERN_TEST_KAPUTTE_FORMEL", "1")],
    );
    let lege = json!({"elemente": aufruf["elemente"].clone()});
    let kacheln = |v: &lern_core::Vault| {
        let bretter = lern_core::bretter::liste(v).unwrap();
        let n: usize = bretter
            .iter()
            .map(|b| lern_core::bretter::lesen(v, &b.id).unwrap().elemente.len())
            .sum();
        (bretter.len(), n)
    };
    let davor = kacheln(&vault);
    let (err, text) = lege_server.call(2, "brett_lege", lege.clone());
    assert!(err, "first brett_lege must fail under the switch: {text}");
    assert_eq!(kacheln(&vault), davor, "nothing may be written");
    let (err, text) = lege_server.call(3, "brett_lege", lege);
    assert!(!err, "second brett_lege must succeed: {text}");

    let echt_dir = tmp.path().join("echtvault");
    let echt = lern_core::Vault::init(&echt_dir).unwrap();
    echt.set_device("pc").unwrap();
    lern_core::bruecke::schreiben_setzen(&echt, true).unwrap();
    let mut echt_server = bereit_mit_env(
        &echt_dir,
        &["--rolle", "tutor"],
        &[("LERN_TEST_KAPUTTE_FORMEL", "1")],
    );
    let (err, text) = echt_server.call(2, "brett_block", aufruf);
    assert!(!err, "real vault must ignore test switch: {text}");
}

/// T6a: `--rolle tutor --ohne-buehne` (used by the subscription motor for preparing and building)
/// hides all stage tools and keeps `suche` from auto-opening PDFs on the stage.
#[test]
fn the_tutor_role_without_stage_hides_stage_tools_and_keeps_search_silent() {
    let dir = beispiel_vault();
    let vault = lern_core::Vault::open(dir.path()).unwrap();
    let ordner = tempfile::tempdir().unwrap();
    std::fs::write(ordner.path().join("skript.pdf"), "x").unwrap();
    lern_core::pdf::ordner_hinzufuegen(&vault, ordner.path()).unwrap();
    lern_core::pdftext::ablegen(
        &vault,
        "skript.pdf",
        &[lern_core::quelltext::SeitenText {
            seite: 3,
            text: "Zonenplatte fokussiert monochromatisches Licht".into(),
        }],
    )
    .unwrap();

    let mut server = bereit(dir.path(), &["--rolle", "tutor", "--ohne-buehne"]);
    let namen = werkzeug_namen(&mut server);
    for gesperrt in [
        "zeige_pdf",
        "zeige_lektion",
        "zeige_applet",
        "zeige_link",
        "zeige_tafel",
        "karte_zeigen",
    ] {
        assert!(!namen.contains(&gesperrt.to_string()), "{gesperrt} offered");
    }

    let (err, text) = server.call(2, "suche", json!({"text": "Zonenplatte"}));
    assert!(!err, "{text}");
    let antwort: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(antwort["treffer"][0]["quelle"], "skript.pdf", "{antwort}");
    assert_eq!(antwort["treffer"][0]["seite"], 3, "{antwort}");
    assert!(antwort.get("fundstelle").is_none(), "{antwort}");
    assert!(
        lern_core::buehne::befehle_nach(&vault, None)
            .unwrap()
            .is_empty(),
        "silent search must not open a PDF on the stage"
    );

    assert!(abgelehnt(
        &mut server,
        3,
        "zeige_pdf",
        json!({"quelle": "skript.pdf", "seite": 3})
    ));
    assert!(lern_core::buehne::befehle_nach(&vault, None)
        .unwrap()
        .is_empty());
}

#[test]
fn jsonrpc_error_codes_and_broken_json_over_stdio() {
    let dir = tempfile::tempdir().unwrap();
    lern_core::Vault::init(dir.path()).unwrap();
    let mut server = bereit(dir.path(), &[]);

    let recv_for = |server: &mut Server, id: Option<u64>| -> Value {
        loop {
            let line = server
                .lines
                .recv_timeout(TIMEOUT)
                .expect("no answer from stdio server");
            let msg: Value = serde_json::from_str(&line).unwrap();
            match id {
                Some(want) if msg["id"] == json!(want) => return msg,
                None if msg.get("error").is_some() => return msg,
                _ => {}
            }
        }
    };

    // Unknown method -> -32601 Method not found
    server.send(&json!({"jsonrpc": "2.0", "id": 10, "method": "unbekannt/methode", "params": {}}));
    let msg = recv_for(&mut server, Some(10));
    assert_eq!(msg["error"]["code"], -32601, "{msg}");

    // Known method with malformed params -> -32602 Invalid params
    server.send(&json!({"jsonrpc": "2.0", "id": 11, "method": "tools/call", "params": {}}));
    let msg = recv_for(&mut server, Some(11));
    assert_eq!(msg["error"]["code"], -32602, "{msg}");

    // Unknown tool -> -32602 Invalid params
    server.send(&json!({
        "jsonrpc": "2.0",
        "id": 12,
        "method": "tools/call",
        "params": {"name": "gibts_nicht", "arguments": {}}
    }));
    let msg = recv_for(&mut server, Some(12));
    assert_eq!(msg["error"]["code"], -32602, "{msg}");

    // Known tool with missing required argument -> isError tool result (SEP-1303)
    server.send(&json!({
        "jsonrpc": "2.0",
        "id": 14,
        "method": "tools/call",
        "params": {"name": "suche", "arguments": {}}
    }));
    let msg = recv_for(&mut server, Some(14));
    assert_eq!(msg["result"]["isError"], true, "{msg}");

    // Well-formed JSON with invalid JSON-RPC shape -> -32600 Invalid request
    server.send(&json!({"foo": "bar"}));
    let msg = recv_for(&mut server, None);
    assert_eq!(msg["error"]["code"], -32600, "{msg}");

    // Broken JSON line must not crash the server; subsequent requests still succeed.
    {
        let stdin = server.stdin.as_mut().unwrap();
        writeln!(stdin, "{{kaputt").unwrap();
        stdin.flush().unwrap();
    }
    assert_eq!(server.request(13, "ping", json!({})), json!({}));
}

/// Learning time `minuten` after the latest logged event of `sitzung` (or `fallback` if none).
/// `lernzeit_am` counts only events of `jetzt`'s own calendar day (`docs/FORMAT.md`), so when
/// adding `minuten` crosses midnight we shift the events back by `minuten` and query at `bezug`
/// (same day, same open gap) instead of splitting across midnight where the next day is 0 s.
fn lernzeit_nach_minuten(
    events: &[lern_core::log::Event],
    sitzung: &str,
    fallback: chrono::DateTime<chrono::FixedOffset>,
    minuten: i64,
) -> chrono::Duration {
    let bezug = events
        .iter()
        .filter(|e| e.get("sitzung").and_then(Value::as_str) == Some(sitzung))
        .filter_map(|e| {
            e.get("t")
                .and_then(Value::as_str)
                .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok())
        })
        .max()
        .unwrap_or(fallback);
    let delta = chrono::Duration::minutes(minuten);
    let gleich = bezug + delta;
    if gleich.date_naive() == bezug.date_naive() {
        return lern_core::lernzeit::lernzeit_am(events, gleich);
    }
    let verschoben: Vec<_> = events
        .iter()
        .map(|e| {
            let mut e = e.clone();
            if let Some(t) = e
                .get("t")
                .and_then(Value::as_str)
                .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok())
            {
                e.insert("t".into(), json!((t - delta).to_rfc3339()));
            }
            e
        })
        .collect();
    lern_core::lernzeit::lernzeit_am(&verschoben, bezug)
}

#[test]
fn lernzeit_check_handles_midnight_crossing() {
    let ev = |t: &str| {
        json!({"art": "aufgabe_gestellt", "sitzung": "S1", "t": t})
            .as_object()
            .unwrap()
            .clone()
    };
    let events = vec![ev("2026-12-22T23:59:08+00:00")];
    let start = chrono::DateTime::parse_from_rfc3339("2026-12-22T23:59:08+00:00").unwrap();
    let gleich = start + chrono::Duration::minutes(3);
    let tagesende = chrono::DateTime::parse_from_rfc3339("2026-12-22T23:59:59+00:00").unwrap();
    // Documents why the old MT1 formula failed at 23:59:08 -> 00:02:08 (51 s < 2 min).
    assert_eq!(
        lern_core::lernzeit::lernzeit_am(&events, gleich),
        chrono::Duration::zero()
    );
    assert_eq!(
        lern_core::lernzeit::lernzeit_am(&events, tagesende),
        chrono::Duration::seconds(51)
    );
    // Regression: checking three minutes after a 23:59:08 start yields the full 3 min.
    assert_eq!(
        lernzeit_nach_minuten(&events, "S1", start, 3),
        chrono::Duration::minutes(3)
    );
    // Also when Local::now() has already ticked to 00:00:00 on the next day.
    let nach_mitternacht =
        chrono::DateTime::parse_from_rfc3339("2026-12-23T00:00:00+00:00").unwrap();
    assert_eq!(
        lernzeit_nach_minuten(&events, "S1", nach_mitternacht, 3),
        chrono::Duration::minutes(3)
    );
    // Normal daytime case is unaffected.
    let tag = chrono::DateTime::parse_from_rfc3339("2026-12-22T12:00:00+00:00").unwrap();
    let tag_events = vec![ev("2026-12-22T12:00:00+00:00")];
    assert_eq!(
        lernzeit_nach_minuten(&tag_events, "S1", tag, 3),
        chrono::Duration::minutes(3)
    );
}

/// Canary (b2) for PC1 & exam isolation over real JSON-RPC stdio (`--rolle tutor`):
/// `tools/list` exposes `pdf_seiten`, `pdf_seiten(4..=4)` returns only page 4, and every
/// tutor-facing read/search/stage path against an `unberuehrt: true` exam and its linked PDF
/// refuses or returns nothing without leaking any sentinel string.
#[test]
fn canary_b2_tutor_role_stdio_loads_pdf_seiten_and_blocks_unberuehrt_exam_pdf() {
    const SEITE_4: &str = "FAKT_AUS_SEITE_4_FERMAT_42";
    const GEHEIM_PDF: &str = "KLAUSURGEHEIMPDF99";
    const GEHEIM_EXAM: &str = "KLAUSURGEHEIMAUFGABE77";

    let dir = beispiel_vault();
    let vault = lern_core::Vault::open(dir.path()).unwrap();
    vault.set_device("pc").unwrap();

    let drive = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(drive.path().join("T3")).unwrap();
    std::fs::write(
        drive.path().join("T3/Skript.pdf"),
        lern_core::testvault::pdf("Skript", 6),
    )
    .unwrap();
    std::fs::write(
        drive.path().join("T3/geheim-klausur.pdf"),
        lern_core::testvault::pdf("Klausur", 2),
    )
    .unwrap();

    let vid = lern_core::dateien::einrichten(&vault, drive.path())
        .unwrap()
        .id;
    lern_core::dateien::einlesen(&vault, vid).unwrap();
    lern_core::pdf::ordner_hinzufuegen(&vault, drive.path()).unwrap();

    let geheim_kennung = lern_core::dateien::dateien(&vault, vid)
        .unwrap()
        .into_iter()
        .find(|d| d.pfad == "T3/geheim-klausur.pdf")
        .unwrap()
        .kennung
        .to_string();

    let skript_seiten: Vec<lern_core::quelltext::SeitenText> = (1..=6)
        .map(|p| lern_core::quelltext::SeitenText {
            seite: p,
            text: if p == 4 {
                SEITE_4.into()
            } else {
                format!("TEXT_SEITE_{p}")
            },
        })
        .collect();
    lern_core::pdftext::ablegen(&vault, "T3/Skript.pdf", &skript_seiten).unwrap();
    lern_core::pdftext::ablegen(
        &vault,
        "T3/geheim-klausur.pdf",
        &[lern_core::quelltext::SeitenText {
            seite: 1,
            text: GEHEIM_PDF.into(),
        }],
    )
    .unwrap();

    let fach = "faecher/01M61H2CE45YKR6N0PCTWSMM3C-testfach-mechanik";
    let verdeckt = "01M61H2E0000000000000000P2";
    std::fs::create_dir_all(dir.path().join(format!("{fach}/pruefungen"))).unwrap();
    std::fs::write(
        dir.path()
            .join(format!("{fach}/pruefungen/{verdeckt}-wise.md")),
        format!(
            "---\nid: {verdeckt}\ntyp: pruefung\nschema: 1\ntitel: WiSe\n\
             fach: 01M61H2CE45YKR6N0PCTWSMM3C\nart: pruefung\nunberuehrt: true\n\
             link: 'geheim-klausur.pdf'\nteilaufgaben:\n- nr: '1'\n  punkte: 10\n  \
             lektionen: ['{LEKTION}']\n---\n{GEHEIM_EXAM}\n"
        ),
    )
    .unwrap();

    let mut server = bereit(dir.path(), &["--rolle", "tutor"]);

    let namen = werkzeug_namen(&mut server);
    assert!(
        namen.iter().any(|n| n == "pdf_seiten"),
        "pdf_seiten missing from tutor tools/list: {namen:?}"
    );

    let (err, text) = server.call(
        10,
        "pdf_seiten",
        json!({"quelle": "T3/Skript.pdf", "von": 4, "bis": 4}),
    );
    assert!(!err, "{text}");
    assert!(text.contains(SEITE_4), "{text}");
    for andere in [1, 2, 3, 5, 6] {
        assert!(!text.contains(&format!("TEXT_SEITE_{andere}")), "{text}");
    }

    let call_raw = |server: &mut Server, id: u64, tool: &str, arguments: Value| -> (bool, String) {
        server.schicke(id, tool, arguments);
        loop {
            let line = server.lines.recv_timeout(TIMEOUT).expect("no answer");
            let msg: Value = serde_json::from_str(&line).unwrap();
            if msg["id"] == json!(id) {
                let refused = msg.get("error").is_some() || msg["result"]["isError"] == json!(true);
                return (refused, line);
            }
        }
    };

    for (id, tool, args) in [
        (
            20,
            "pdf_seiten",
            json!({"quelle": "T3/geheim-klausur.pdf", "von": 1, "bis": 1}),
        ),
        (21, "datei_lesen", json!({"datei": geheim_kennung})),
        (22, "pruefung_lesen", json!({"id": verdeckt})),
        (23, "zeige_lektion", json!({"id": LEKTION})),
    ] {
        let (refused, raw) = call_raw(&mut server, id, tool, args);
        assert!(refused, "{tool} must refuse unberuehrt exam/PDF: {raw}");
        assert!(
            !raw.contains(GEHEIM_PDF),
            "{tool} leaked PDF sentinel: {raw}"
        );
        assert!(
            !raw.contains(GEHEIM_EXAM),
            "{tool} leaked exam sentinel: {raw}"
        );
    }

    for (id, query) in [(24, GEHEIM_PDF), (25, GEHEIM_EXAM)] {
        let (refused, raw) = call_raw(&mut server, id, "suche", json!({"text": query}));
        assert!(
            !raw.contains(GEHEIM_PDF),
            "suche leaked PDF sentinel: {raw}"
        );
        assert!(
            !raw.contains(GEHEIM_EXAM),
            "suche leaked exam sentinel: {raw}"
        );
        if !refused {
            let msg: Value = serde_json::from_str(&raw).unwrap();
            let body: Value =
                serde_json::from_str(msg["result"]["content"][0]["text"].as_str().unwrap())
                    .unwrap();
            assert_eq!(body["treffer"], json!([]), "{raw}");
        }
    }
}

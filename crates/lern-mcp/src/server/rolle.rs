//! `lern-mcp --rolle <profil>` (KERN-1): the server as the tutor of the app, for a motor that only
//! speaks MCP (the subscription motor). The profile picks the classes of tools
//! ([`lern_core::profil`]); view and limits are those of [`TutorKasten`] with the skills of a free
//! question, the same as with an API key. No tool of the bridge is reachable.

use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, Mutex};

use lern_core::dialog::{Ergebnis, WerkzeugAufruf, Werkzeugkasten};
use lern_core::profil::Profil;
use lern_core::skills::{self, Klasse, Skill};
use rmcp::handler::server::router::prompt::PromptRouter;
use rmcp::handler::server::router::tool::{ToolRoute, ToolRouter};
use rmcp::handler::server::tool::ToolCallContext;
use rmcp::model::{
    CallToolRequestParams, CallToolResponse, CallToolResult, ContentBlock, CustomRequest,
    CustomResult, ErrorCode, Implementation, ListToolsResult, PaginatedRequestParams,
    ServerCapabilities, ServerConfig, Tool, ToolAnnotations,
};
use rmcp::service::RequestContext;
use rmcp::{ErrorData as McpError, RoleServer, ServerHandler};
use serde_json::Value;

use super::LernServer;
use crate::tutor::{
    ist_such_werkzeug, Runde, TutorKasten, MAX_ANMERKUNGEN, MAX_VORHABEN, SUCH_BUDGET_HINWEIS,
};
use crate::werkzeuge::Werkzeuge;

const ANLEITUNG: &str = "Werkzeuge des Tutors der Lernplattform, mit denselben Grenzen wie in der \
App: Lösungen erst nach dem eigenen Versuch, Zurückgehaltenes bleibt verdeckt. Lerninhalte des Vaults \
schreibt diese Rolle nicht selbst; Vorschläge und Entwürfe landen im Eingang, wo der Lernende entscheidet. \
Was zur laufenden Stunde gehört (Brett, Belege, Stand am Blatt, Sitzung), schreibt sie sofort. \
Textdateien des Lernenden (`.md`, `.tex`, `.txt`, `.bib`) bearbeitet oder erstellt sie mit `datei_bearbeiten`, nur auf seine ausdrückliche Bitte.";

type Antwort<'a> = Pin<Box<dyn Future<Output = Result<CallToolResponse, McpError>> + Send + 'a>>;

fn start_skills(skills: Vec<String>) -> Vec<String> {
    if skills.is_empty() {
        skills::FREI.iter().map(|s| (*s).to_string()).collect()
    } else {
        skills
    }
}

fn wahl_aus(namen: &[String]) -> Vec<Skill> {
    let refs: Vec<&str> = namen.iter().map(String::as_str).collect();
    skills::waehle(&refs)
}

/// Writes in this run of the server. The motor starts one per answer, so the limits per answer of
/// [`TutorKasten`] hold here per run.
struct Zaehler {
    vorhaben: usize,
    anmerkungen: usize,
    runde: Runde,
    profil: Profil,
    skills: Arc<Mutex<Vec<String>>>,
}

fn werkzeug_liste(
    profil: &Profil,
    ohne_buehne: bool,
    kein_zeige_pdf: bool,
    aktive_skills: &[String],
) -> Vec<Tool> {
    crate::tutor::mcp_rolle_werkzeuge(
        profil,
        &wahl_aus(aktive_skills),
        ohne_buehne,
        kein_zeige_pdf,
    )
    .into_iter()
    .map(|w| {
        let schema = match w.def().schema {
            Value::Object(o) => o,
            _ => Default::default(),
        };
        let lesen = w.klasse == Klasse::Lesen;
        let hinweise =
            ToolAnnotations::from_raw(None, Some(lesen), Some(false), Some(lesen), Some(false));
        Tool::new(w.name, w.beschreibung, Arc::new(schema)).annotate(hinweise)
    })
    .collect()
}

/// Dynamic tutor MCP server (`lern-mcp --rolle tutor [--skill ...]`) whose active skill set starts
/// from the CLI selection (or `skills::FREI` when omitted) and expands immediately when
/// `faehigkeit_holen` succeeds, notifying the client via `notifications/tools/list_changed`.
#[derive(Clone)]
struct TutorServer {
    werkzeuge: Werkzeuge,
    zaehler: Arc<Mutex<Zaehler>>,
    profil: Profil,
    ohne_buehne: bool,
    kein_zeige_pdf: bool,
    skills: Arc<Mutex<Vec<String>>>,
}

impl TutorServer {
    fn neu(werkzeuge: Werkzeuge, profil: &Profil, runde: Runde, skills: Vec<String>) -> Self {
        let ohne_buehne = runde.ohne_buehne;
        let kein_zeige_pdf = runde.kein_zeige_pdf;
        let aktiv = Arc::new(Mutex::new(start_skills(skills)));
        let zaehler = Arc::new(Mutex::new(Zaehler {
            vorhaben: 0,
            anmerkungen: 0,
            runde,
            profil: *profil,
            skills: Arc::clone(&aktiv),
        }));
        Self {
            werkzeuge,
            zaehler,
            profil: *profil,
            ohne_buehne,
            kein_zeige_pdf,
            skills: aktiv,
        }
    }

    fn aktuelle_werkzeuge(&self) -> Vec<Tool> {
        let aktiv = self.skills.lock().unwrap_or_else(|e| e.into_inner());
        werkzeug_liste(&self.profil, self.ohne_buehne, self.kein_zeige_pdf, &aktiv)
    }
}

impl ServerHandler for TutorServer {
    fn list_tools(
        &self,
        _request: Option<PaginatedRequestParams>,
        _context: RequestContext<RoleServer>,
    ) -> impl Future<Output = Result<ListToolsResult, McpError>> + Send + '_ {
        let tools = self.aktuelle_werkzeuge();
        std::future::ready(Ok(ListToolsResult {
            tools,
            ..ListToolsResult::default()
        }))
    }

    fn get_tool(&self, name: &str) -> Option<Tool> {
        self.aktuelle_werkzeuge()
            .into_iter()
            .find(|t| t.name == name)
    }

    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        context: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, McpError> {
        // Fail-closed mock-exam guard (matches `LernServer::call_tool`).
        let vault = self.werkzeuge.vault().clone();
        let sperre = tokio::task::spawn_blocking(move || crate::tutor::pruefe_nicht_stumm(&vault))
            .await
            .unwrap_or_else(|e| Err(format!("Fehler: Prüfungsstatus abgebrochen ({e}).")));
        if let Err(text) = sperre {
            return Ok(CallToolResult::error(vec![ContentBlock::text(text)]).into());
        }
        if self.get_tool(request.name.as_ref()).is_none() {
            return Err(McpError::invalid_params(
                format!("tool not found: {}", request.name),
                None,
            ));
        }
        let werkzeuge = self.werkzeuge.clone();
        let zaehler = Arc::clone(&self.zaehler);
        let aufruf = WerkzeugAufruf {
            id: String::new(),
            name: request.name.into_owned(),
            eingabe: Value::Object(request.arguments.unwrap_or_default()),
        };
        let (e, geaendert) = tokio::task::spawn_blocking(move || {
            let mut z = zaehler.lock().unwrap_or_else(|e| e.into_inner());
            ausfuehren(&werkzeuge, &mut z, &aufruf)
        })
        .await
        .unwrap_or_else(|e| {
            (
                Ergebnis::nein(format!("Fehler: Werkzeug abgebrochen ({e}).")),
                false,
            )
        });
        if geaendert {
            let _ = context.peer.notify_tool_list_changed().await;
        }
        let text = vec![ContentBlock::text(e.text)];
        Ok(if e.fehler {
            CallToolResult::error(text)
        } else {
            CallToolResult::success(text)
        }
        .into())
    }

    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(
            ServerCapabilities::builder()
                .enable_tools()
                .enable_tool_list_changed()
                .build(),
        )
        .with_server_info(Implementation::new("lern-mcp", env!("CARGO_PKG_VERSION")))
        .with_instructions(ANLEITUNG)
    }

    fn on_custom_request(
        &self,
        request: CustomRequest,
        _context: RequestContext<RoleServer>,
    ) -> impl Future<Output = Result<CustomResult, McpError>> + Send + '_ {
        let err = match request.method.as_str() {
            "initialize" | "ping" | "tools/list" | "tools/call" | "prompts/list"
            | "prompts/get" => {
                McpError::invalid_params(format!("invalid params for {}", request.method), None)
            }
            _ => McpError::new(ErrorCode::METHOD_NOT_FOUND, request.method, None),
        };
        std::future::ready(Err(err))
    }
}

impl LernServer {
    /// The tutor under a profile: only the tools of [`TutorKasten`] it allows, nothing of the bridge.
    /// No prompts either: they all name tools of the bridge. `runde` holds the kind and how exact
    /// the question asks for (`--art`, `--genauigkeit`) for the first new block, as with an API key.
    pub fn tutor(werkzeuge: Werkzeuge, profil: &Profil, runde: Runde) -> Self {
        let mut s = Self::new(werkzeuge);
        let ohne_buehne = runde.ohne_buehne;
        let kein_zeige_pdf = runde.kein_zeige_pdf;
        let aktiv = Arc::new(Mutex::new(start_skills(Vec::new())));
        let zaehler = Arc::new(Mutex::new(Zaehler {
            vorhaben: 0,
            anmerkungen: 0,
            runde,
            profil: *profil,
            skills: Arc::clone(&aktiv),
        }));
        let mut router = ToolRouter::new();
        let initial = aktiv.lock().unwrap_or_else(|e| e.into_inner()).clone();
        for tool in werkzeug_liste(profil, ohne_buehne, kein_zeige_pdf, &initial) {
            let z = zaehler.clone();
            router.add_route(ToolRoute::new_dyn(tool, move |ctx| rufe(ctx, z.clone())));
        }
        s.tool_router = router;
        s.prompt_router = PromptRouter::new();
        s.anleitung = ANLEITUNG;
        s
    }

    /// Dynamic tutor server for `lern-mcp --rolle tutor [--skill ...]`. Empty `skills` falls back
    /// to [`skills::FREI`]. Calling `faehigkeit_holen` unlocks the fetched skill's tools live and
    /// emits `notifications/tools/list_changed`.
    pub fn tutor_mit_skills(
        werkzeuge: Werkzeuge,
        profil: &Profil,
        runde: Runde,
        skills: Vec<String>,
    ) -> impl ServerHandler {
        TutorServer::neu(werkzeuge, profil, runde, skills)
    }
}

fn rufe(ctx: ToolCallContext<'_, LernServer>, zaehler: Arc<Mutex<Zaehler>>) -> Antwort<'_> {
    let werkzeuge = ctx.service.werkzeuge.clone();
    let aufruf = WerkzeugAufruf {
        id: String::new(),
        name: ctx.name.to_string(),
        eingabe: Value::Object(ctx.arguments.unwrap_or_default()),
    };
    Box::pin(async move {
        let (e, _) = tokio::task::spawn_blocking(move || {
            let mut z = zaehler.lock().unwrap_or_else(|e| e.into_inner());
            ausfuehren(&werkzeuge, &mut z, &aufruf)
        })
        .await
        .unwrap_or_else(|e| {
            (
                Ergebnis::nein(format!("Fehler: Werkzeug abgebrochen ({e}).")),
                false,
            )
        });
        let text = vec![ContentBlock::text(e.text)];
        Ok(if e.fehler {
            CallToolResult::error(text)
        } else {
            CallToolResult::success(text)
        }
        .into())
    })
}

/// A fresh kasten per call, so the view is read at the moment of the call and fails closed, while
/// sharing the server's cached search index. Returns `(result, tool_list_changed)`.
fn ausfuehren(werkzeuge: &Werkzeuge, z: &mut Zaehler, a: &WerkzeugAufruf) -> (Ergebnis, bool) {
    let vault = werkzeuge.vault();
    let nur_lesen = werkzeuge.nur_lesen;
    let klasse = skills::werkzeug(&a.name).map(|w| w.klasse);
    let trocken = a.eingabe["trocken"].as_bool() == Some(true);
    let zaehlt = match klasse {
        Some(Klasse::Vorschlagen) if !trocken => Some((&mut z.vorhaben, MAX_VORHABEN)),
        Some(Klasse::Anmerken) if !trocken => Some((&mut z.anmerkungen, MAX_ANMERKUNGEN)),
        _ => None,
    };
    if nur_lesen && !trocken && klasse == Some(Klasse::Stunde) {
        return (
            Ergebnis::nein(
                "Fehler: Dieser Server läuft mit --nur-lesen (LERN_MCP_NUR_LESEN) und schreibt \
                 nichts, auch nicht aufs Brett oder in die Sitzung. `trocken: true` prüft.",
            ),
            false,
        );
    }
    if let Some((n, max)) = &zaehlt {
        if nur_lesen {
            return (
                Ergebnis::nein(
                    "Fehler: Dieser Server läuft mit --nur-lesen (LERN_MCP_NUR_LESEN) und schreibt \
                     nichts, auch nicht in den Eingang oder neben eine Notiz. `trocken: true` prüft.",
                ),
                false,
            );
        }
        if **n >= *max {
            return (
                Ergebnis::nein(format!(
                    "Fehler: Mehr als {max} solche Aufrufe pro Antwort gibt es nicht."
                )),
                false,
            );
        }
    }
    if ist_such_werkzeug(&a.name)
        && z.runde
            .max_suche
            .is_some_and(|max| z.runde.suche_aufrufe >= max)
    {
        return (Ergebnis::nein(SUCH_BUDGET_HINWEIS), false);
    }
    let aktive = z.skills.lock().unwrap_or_else(|e| e.into_inner()).clone();
    let wahl = wahl_aus(&aktive);
    let jetzt = chrono::Local::now().fixed_offset();
    let mut k = match TutorKasten::mit_werkzeugen(werkzeuge.clone(), &wahl, jetzt) {
        Ok(k) => k.mit_profil(&z.profil).mit_runde(z.runde.clone()),
        Err(e) => return (Ergebnis::nein(format!("Fehler: {e}")), false),
    };
    let mut e = k.ausfuehren(a);
    z.runde = k.runde().clone();
    let mut geaendert = false;
    if !e.fehler && !k.geholt().is_empty() {
        let mut aktiv = z.skills.lock().unwrap_or_else(|e| e.into_inner());
        for name in k.geholt() {
            if !aktiv.iter().any(|s| s == name) {
                aktiv.push(name.clone());
                geaendert = true;
            }
        }
    }
    // Nobody clicks in this role: a proposal goes to the inbox at once, where the learner decides
    // (11. 11.). It is checked once more there, as on a click, and the trail says
    // `ohne_klick`.
    if let (false, Some(v)) = (e.fehler || trocken, k.vorhaben().first()) {
        e = match v.ohne_klick(vault) {
            Ok(t) => Ergebnis::gut(t),
            Err(t) => Ergebnis::nein(t),
        };
    }
    if let (false, Some((n, _))) = (e.fehler, zaehlt) {
        *n += 1;
    }
    (e, geaendert)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testhilfe::beispiel;
    use rmcp::ServiceExt;
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

    /// #2453: `--kein-zeige-pdf` removes `zeige_pdf` from the MCP tutor router while keeping
    /// other stage tools and silent file reading available.
    #[test]
    fn tutor_router_drops_zeige_pdf_when_kein_zeige_pdf_is_set() {
        let (_dir, w) = beispiel();
        let profil = &lern_core::profil::TUTOR;
        let namen = |runde: Runde| -> Vec<String> {
            LernServer::tutor(w.clone(), profil, runde)
                .tool_router
                .list_all()
                .into_iter()
                .map(|t| t.name.into_owned())
                .collect()
        };

        let normal = namen(Runde::default());
        assert!(normal.iter().any(|n| n == "zeige_pdf"));

        let brett = namen(Runde {
            kein_zeige_pdf: true,
            ..Runde::default()
        });
        assert!(!brett.iter().any(|n| n == "zeige_pdf"));
        assert!(brett.iter().any(|n| n == "zeige_tafel"));
        assert!(brett.iter().any(|n| n == "datei_lesen"));
        assert!(brett.iter().any(|n| n == "suche"));
    }

    /// Karte 3307 (BF-T02): PA3 dynamic skill subset reduces `tools/list` on Tutor page and
    /// unlocks `uebung` tools (`ansatz_bewerten`) immediately after `faehigkeit_holen("uebung")`
    /// with a `notifications/tools/list_changed` notification.
    #[tokio::test]
    async fn canary_bf_t02_tutor_mit_skills_filters_and_unlocks_via_faehigkeit_holen() {
        let (_dir, w) = beispiel();
        let profil = &lern_core::profil::TUTOR;
        let voll = LernServer::tutor(w.clone(), profil, Runde::default())
            .tool_router
            .list_all()
            .len();

        let lage_skills: Vec<String> = skills::fuer_lage(skills::Lage {
            ansicht: "tutor",
            uebung: false,
        })
        .into_iter()
        .map(String::from)
        .collect();

        let server = LernServer::tutor_mit_skills(w, profil, Runde::default(), lage_skills);
        let (client_io, server_io) = tokio::io::duplex(64 * 1024);
        let srv = tokio::spawn(async move {
            let running = server.serve(server_io).await.unwrap();
            let _ = running.waiting().await;
        });

        let (reader, mut writer) = tokio::io::split(client_io);
        let mut lines = BufReader::new(reader).lines();

        async fn sende(w: &mut tokio::io::WriteHalf<tokio::io::DuplexStream>, msg: Value) {
            w.write_all(format!("{msg}\n").as_bytes()).await.unwrap();
            w.flush().await.unwrap();
        }

        // 1. Initialize and verify `tools.listChanged` capability.
        sende(
            &mut writer,
            serde_json::json!({
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {
                    "protocolVersion": "2025-03-26",
                    "capabilities": {},
                    "clientInfo": {"name": "test", "version": "0"}
                }
            }),
        )
        .await;
        let init: Value = serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap();
        assert_eq!(init["result"]["capabilities"]["tools"]["listChanged"], true);

        sende(
            &mut writer,
            serde_json::json!({"jsonrpc": "2.0", "method": "notifications/initialized"}),
        )
        .await;

        // 2. Initial `tools/list` is significantly reduced and omits non-tutor skills' tools.
        sende(
            &mut writer,
            serde_json::json!({"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}}),
        )
        .await;
        let list1: Value =
            serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap();
        let namen1: Vec<&str> = list1["result"]["tools"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| t["name"].as_str().unwrap())
            .collect();
        assert!(
            namen1.len() < voll,
            "PA3 tutor skill set must expose fewer tools ({}) than full FREI ({voll})",
            namen1.len()
        );
        for weggelassen in [
            "ansatz_bewerten",
            "erklaer_bauen",
            "plan_vorschlagen",
            "app_hilfe",
            "vorlesung_karte",
        ] {
            assert!(
                !namen1.contains(&weggelassen),
                "{weggelassen} must be omitted before faehigkeit_holen"
            );
        }
        assert!(namen1.contains(&"faehigkeit_holen"));

        // 3. Calling `ansatz_bewerten` before unlocking is rejected.
        sende(
            &mut writer,
            serde_json::json!({
                "jsonrpc": "2.0",
                "id": 3,
                "method": "tools/call",
                "params": {"name": "ansatz_bewerten", "arguments": {}}
            }),
        )
        .await;
        let call_vorher: Value =
            serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap();
        assert!(
            call_vorher.get("error").is_some(),
            "ansatz_bewerten must be rejected before unlock: {call_vorher}"
        );

        // 4. Calling `faehigkeit_holen("uebung")` unlocks `ansatz_bewerten` and emits list_changed.
        sende(
            &mut writer,
            serde_json::json!({
                "jsonrpc": "2.0",
                "id": 4,
                "method": "tools/call",
                "params": {"name": "faehigkeit_holen", "arguments": {"name": "uebung"}}
            }),
        )
        .await;
        let mut got_notification = false;
        let mut call_holen: Option<Value> = None;
        for _ in 0..2 {
            let msg: Value =
                serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap();
            if msg.get("method").and_then(Value::as_str) == Some("notifications/tools/list_changed")
            {
                got_notification = true;
            } else if msg.get("id") == Some(&serde_json::json!(4)) {
                call_holen = Some(msg);
            }
        }
        assert!(
            got_notification,
            "expected notifications/tools/list_changed after faehigkeit_holen"
        );
        let call_holen = call_holen.expect("expected response for faehigkeit_holen");
        assert_ne!(call_holen["result"]["isError"], true, "{call_holen}");

        // 5. Subsequent `tools/list` now includes `ansatz_bewerten`.
        sende(
            &mut writer,
            serde_json::json!({"jsonrpc": "2.0", "id": 5, "method": "tools/list", "params": {}}),
        )
        .await;
        let list2: Value =
            serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap();
        let namen2: Vec<&str> = list2["result"]["tools"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| t["name"].as_str().unwrap())
            .collect();
        assert!(
            namen2.contains(&"ansatz_bewerten"),
            "ansatz_bewerten must be unlocked after faehigkeit_holen(uebung)"
        );

        // 6. Calling `ansatz_bewerten` is now routed to TutorKasten (no longer `tool not found`).
        sende(
            &mut writer,
            serde_json::json!({
                "jsonrpc": "2.0",
                "id": 6,
                "method": "tools/call",
                "params": {"name": "ansatz_bewerten", "arguments": {}}
            }),
        )
        .await;
        let call_nachher: Value =
            serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap();
        assert!(
            call_nachher.get("error").is_none() && call_nachher.get("result").is_some(),
            "ansatz_bewerten must reach TutorKasten after unlock: {call_nachher}"
        );

        drop(writer);
        drop(lines);
        let _ = srv.await;
    }

    #[test]
    fn tutor_mit_skills_empty_falls_back_to_full_frei_set() {
        let (_dir, w) = beispiel();
        let profil = &lern_core::profil::TUTOR;
        let voll: Vec<String> = LernServer::tutor(w.clone(), profil, Runde::default())
            .tool_router
            .list_all()
            .into_iter()
            .map(|t| t.name.into_owned())
            .collect();
        let fallback: Vec<String> = TutorServer::neu(w, profil, Runde::default(), Vec::new())
            .aktuelle_werkzeuge()
            .into_iter()
            .map(|t| t.name.into_owned())
            .collect();
        assert_eq!(fallback, voll);
    }

    /// Karte 3343 (IDX-06): `max_suche = Some(1)` allows the 1st pure search/read call,
    /// rejects the 2nd with `SUCH_BUDGET_HINWEIS` without changing `tools/list`, keeps write/stage
    /// tools working, and `None` stays unlimited.
    #[test]
    fn idx06_rolle_enforces_cache_stable_search_budget() {
        let (_dir, w) = beispiel();
        w.vault().set_device("pc").unwrap();
        let profil = &lern_core::profil::TUTOR;

        let namen = |runde: Runde| -> Vec<String> {
            LernServer::tutor(w.clone(), profil, runde)
                .tool_router
                .list_all()
                .into_iter()
                .map(|t| t.name.into_owned())
                .collect()
        };
        assert_eq!(
            namen(Runde::default()),
            namen(Runde {
                max_suche: Some(1),
                ..Runde::default()
            }),
            "max_suche must keep the MCP tool list byte-identical"
        );

        let mut z = Zaehler {
            vorhaben: 0,
            anmerkungen: 0,
            runde: Runde {
                max_suche: Some(1),
                ..Runde::default()
            },
            profil: *profil,
            skills: Arc::new(Mutex::new(start_skills(Vec::new()))),
        };
        let rufe = |z: &mut Zaehler, name: &str, eingabe: Value| -> Ergebnis {
            ausfuehren(
                &w,
                z,
                &WerkzeugAufruf {
                    id: String::new(),
                    name: name.into(),
                    eingabe,
                },
            )
            .0
        };

        let e1 = rufe(&mut z, "suche", serde_json::json!({"text": "Federpendel"}));
        assert!(!e1.fehler, "1st search call must pass: {}", e1.text);
        assert_eq!(z.runde.suche_aufrufe, 1);

        let e2 = rufe(&mut z, "dateien_ordner", serde_json::json!({}));
        assert!(e2.fehler, "2nd search/read call must be rejected");
        assert_eq!(e2.text, SUCH_BUDGET_HINWEIS);
        assert_eq!(z.runde.suche_aufrufe, 1);

        let tafel = rufe(
            &mut z,
            "zeige_tafel",
            serde_json::json!({"titel": "Skizze", "inhalt": "$F = m a$"}),
        );
        assert!(
            !tafel.fehler,
            "stage/write tools must remain allowed after search budget: {}",
            tafel.text
        );

        let mut z_unbegrenzt = Zaehler {
            vorhaben: 0,
            anmerkungen: 0,
            runde: Runde::default(),
            profil: *profil,
            skills: Arc::new(Mutex::new(start_skills(Vec::new()))),
        };
        for _ in 0..3 {
            let e = rufe(
                &mut z_unbegrenzt,
                "suche",
                serde_json::json!({"text": "Federpendel"}),
            );
            assert!(!e.fehler, "unlimited max_suche must pass: {}", e.text);
        }
        assert_eq!(z_unbegrenzt.runde.suche_aufrufe, 3);
    }
}

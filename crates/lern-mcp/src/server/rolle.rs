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
use rmcp::model::{CallToolResponse, CallToolResult, ContentBlock, Tool, ToolAnnotations};
use rmcp::ErrorData as McpError;
use serde_json::Value;

use super::LernServer;
use crate::tutor::{Runde, TutorKasten, MAX_ANMERKUNGEN, MAX_VORHABEN};
use crate::werkzeuge::Werkzeuge;

const ANLEITUNG: &str = "Werkzeuge des Tutors der Lernplattform, mit denselben Grenzen wie in der \
App: Lösungen erst nach dem eigenen Versuch, Zurückgehaltenes bleibt verdeckt. Lerninhalte des Vaults \
schreibt diese Rolle nicht selbst; Vorschläge und Entwürfe landen im Eingang, wo der Lernende entscheidet. \
Was zur laufenden Stunde gehört (Brett, Belege, Stand am Blatt, Sitzung), schreibt sie sofort. \
Textdateien des Lernenden (`.md`, `.tex`, `.txt`, `.bib`) bearbeitet oder erstellt sie mit `datei_bearbeiten`, nur auf seine ausdrückliche Bitte.";

type Antwort<'a> = Pin<Box<dyn Future<Output = Result<CallToolResponse, McpError>> + Send + 'a>>;

fn wahl() -> Vec<Skill> {
    skills::waehle(skills::FREI)
}

/// No way from the motor into the app yet: the card would be checked and then seen by nobody.
const OHNE_WEG: &[&str] = &["karte_zeigen"];

/// Writes in this run of the server. The motor starts one per answer, so the limits per answer of
/// [`TutorKasten`] hold here per run.
struct Zaehler {
    vorhaben: usize,
    anmerkungen: usize,
    runde: Runde,
    profil: Profil,
}

impl LernServer {
    /// The tutor under a profile: only the tools of [`TutorKasten`] it allows, nothing of the bridge.
    /// No prompts either: they all name tools of the bridge. `runde` holds the kind and how exact
    /// the question asks for (`--art`, `--genauigkeit`) for the first new block, as with an API key.
    pub fn tutor(werkzeuge: Werkzeuge, profil: &Profil, runde: Runde) -> Self {
        let mut s = Self::new(werkzeuge);
        let ohne_buehne = runde.ohne_buehne;
        let kein_zeige_pdf = runde.kein_zeige_pdf;
        let zaehler = Arc::new(Mutex::new(Zaehler {
            vorhaben: 0,
            anmerkungen: 0,
            runde,
            profil: *profil,
        }));
        let mut router = ToolRouter::new();
        for w in profil.werkzeuge(&wahl()) {
            if OHNE_WEG.contains(&w.name)
                || (ohne_buehne && w.klasse == Klasse::Zeigen)
                || (kein_zeige_pdf && w.name == "zeige_pdf")
            {
                continue;
            }
            let schema = match w.def().schema {
                Value::Object(o) => o,
                _ => Default::default(),
            };
            let lesen = w.klasse == Klasse::Lesen;
            let hinweise =
                ToolAnnotations::from_raw(None, Some(lesen), Some(false), Some(lesen), Some(false));
            let tool = Tool::new(w.name, w.beschreibung, Arc::new(schema)).annotate(hinweise);
            let z = zaehler.clone();
            router.add_route(ToolRoute::new_dyn(tool, move |ctx| rufe(ctx, z.clone())));
        }
        s.tool_router = router;
        s.prompt_router = PromptRouter::new();
        s.anleitung = ANLEITUNG;
        s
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
        let e = tokio::task::spawn_blocking(move || {
            let mut z = zaehler.lock().unwrap_or_else(|e| e.into_inner());
            ausfuehren(&werkzeuge, &mut z, &aufruf)
        })
        .await
        .unwrap_or_else(|e| Ergebnis::nein(format!("Fehler: Werkzeug abgebrochen ({e}).")));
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
/// sharing the server's cached search index.
fn ausfuehren(werkzeuge: &Werkzeuge, z: &mut Zaehler, a: &WerkzeugAufruf) -> Ergebnis {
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
        return Ergebnis::nein(
            "Fehler: Dieser Server läuft mit --nur-lesen (LERN_MCP_NUR_LESEN) und schreibt \
             nichts, auch nicht aufs Brett oder in die Sitzung. `trocken: true` prüft.",
        );
    }
    if let Some((n, max)) = &zaehlt {
        if nur_lesen {
            return Ergebnis::nein(
                "Fehler: Dieser Server läuft mit --nur-lesen (LERN_MCP_NUR_LESEN) und schreibt \
                 nichts, auch nicht in den Eingang oder neben eine Notiz. `trocken: true` prüft.",
            );
        }
        if **n >= *max {
            return Ergebnis::nein(format!(
                "Fehler: Mehr als {max} solche Aufrufe pro Antwort gibt es nicht."
            ));
        }
    }
    let jetzt = chrono::Local::now().fixed_offset();
    let mut k = match TutorKasten::mit_werkzeugen(werkzeuge.clone(), &wahl(), jetzt) {
        Ok(k) => k.mit_profil(&z.profil).mit_runde(z.runde.clone()),
        Err(e) => return Ergebnis::nein(format!("Fehler: {e}")),
    };
    let mut e = k.ausfuehren(a);
    z.runde = k.runde().clone();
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
    e
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testhilfe::beispiel;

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
}

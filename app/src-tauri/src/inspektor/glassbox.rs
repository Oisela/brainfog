//! The detached, read-only Glasbox window `glassbox` (0.8.91, GB-03): opened on demand, fed by one
//! `tauri::ipc::Channel` that bundles turns for 33 ms. Without the window there is no subscriber,
//! so the worker only checks an empty slot.

use super::*;
use lern_core::assembler_abgleich::GedaechtnisId;
use tauri::ipc::Channel;
use tauri::Manager;

pub const LABEL: &str = "glassbox";
/// Carries the redacted excerpt to `main`, which opens the normal feedback dialog with it.
const FEEDBACK_EVENT: &str = "inspektor:glassbox-feedback";
const TAKT: std::time::Duration = std::time::Duration::from_millis(33);
/// A turn with very many candidates must not blow up the feedback file.
const AUSZUG_MAX_BYTES: usize = 16 * 1024;

/// Input tokens the provider itself reported as read from its prompt cache.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct CacheMessung {
    treffer: u64,
    eingabe: u64,
}

#[derive(Debug, Clone, Serialize)]
struct FensterZug {
    #[serde(flatten)]
    zug: GlasboxZug,
    /// `None`: the provider reported nothing, never an estimate.
    cache: Option<CacheMessung>,
}

#[derive(Debug, Clone, Serialize)]
pub struct GlasboxSchub {
    kapazitaet: usize,
    dropped_total: u64,
    zuege: Vec<FensterZug>,
}

pub(super) struct Abo {
    kanal: Channel<GlasboxSchub>,
    wartend: Vec<GlasboxZug>,
    geplant: bool,
}

pub(super) type AboPlatz = Arc<Mutex<Option<Abo>>>;

/// What a flush needs; cheap handles onto the running service.
#[derive(Clone)]
pub(super) struct Quelle {
    pub abo: AboPlatz,
    pub puffer: Arc<Mutex<GlasboxPuffer>>,
    pub dropped_total: Arc<AtomicU64>,
}

impl Quelle {
    /// Starts with everything in the ring buffer. The buffer stays locked until the subscriber is
    /// in place, so no turn can fall between the two. Replaces an older subscriber.
    fn abonnieren(&self, kanal: Channel<GlasboxSchub>) {
        let puffer = self.puffer.lock().unwrap_or_else(|e| e.into_inner());
        let wartend = puffer.eintraege.iter().map(|e| e.zug.clone()).collect();
        *self.abo.lock().unwrap_or_else(|e| e.into_inner()) = Some(Abo {
            kanal,
            wartend,
            geplant: true,
        });
        self.plane();
    }

    fn abmelden(&self) {
        *self.abo.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }

    /// Called by the worker for every ingested or completed turn.
    pub(super) fn melde(&self, zug: &GlasboxZug) {
        let mut platz = self.abo.lock().unwrap_or_else(|e| e.into_inner());
        let Some(abo) = platz.as_mut() else { return };
        // The assembler report completes a turn that may still be waiting.
        match abo.wartend.iter_mut().find(|z| z.seq == zug.seq) {
            Some(alt) => *alt = zug.clone(),
            None => abo.wartend.push(zug.clone()),
        }
        if !abo.geplant {
            abo.geplant = true;
            self.plane();
        }
    }

    fn plane(&self) {
        let quelle = self.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(TAKT).await;
            quelle.sende();
        });
    }

    fn sende(&self) {
        let (kanal, wartend) = {
            let mut platz = self.abo.lock().unwrap_or_else(|e| e.into_inner());
            let Some(abo) = platz.as_mut() else { return };
            abo.geplant = false;
            (abo.kanal.clone(), std::mem::take(&mut abo.wartend))
        };
        // Only O(1) `Bytes` handles under the lock; reading the usage out of them happens after.
        let (kapazitaet, antworten): (usize, Vec<_>) = {
            let p = self.puffer.lock().unwrap_or_else(|e| e.into_inner());
            let blob = |z: &GlasboxZug| p.blob(&z.ausgabe.as_ref()?.blob_id);
            (p.kapazitaet, wartend.iter().map(blob).collect())
        };
        let zuege = wartend
            .into_iter()
            .zip(antworten)
            .map(|(zug, antwort)| FensterZug {
                cache: cache_messung(&zug, antwort.as_deref()),
                zug,
            })
            .collect();
        // Fails only when the window is just closing; its Destroyed event then unsubscribes.
        let _ = kanal.send(GlasboxSchub {
            kapazitaet,
            dropped_total: self.dropped_total.load(Ordering::Relaxed),
            zuege,
        });
    }

    fn zug(&self, seq: u64) -> Option<GlasboxZug> {
        let p = self.puffer.lock().unwrap_or_else(|e| e.into_inner());
        let eintrag = p.eintraege.iter().find(|e| e.zug.seq == seq)?;
        Some(eintrag.zug.clone())
    }
}

/// Reads the cache usage the provider reported: from the CLI `usage`, or from the captured HTTP
/// answer (one JSON object or SSE `data:` lines of Anthropic, OpenAI Responses and Gemini).
fn cache_messung(zug: &GlasboxZug, antwort: Option<&[u8]>) -> Option<CacheMessung> {
    let messung = |treffer: u64, eingabe: u64| {
        (eingabe > 0 && treffer <= eingabe).then_some(CacheMessung { treffer, eingabe })
    };
    if zug.wahrheits_grenze == WahrheitsGrenze::CliSubprocessStdio {
        let u = zug.cli_usage.as_ref()?;
        return messung(u.cache_treffer?, u.tokens_ein);
    }
    let aus_json = |v: serde_json::Value| {
        let u = [&v["usage"], &v["message"]["usage"], &v["response"]["usage"]]
            .into_iter()
            .chain([&v["usageMetadata"]])
            .find(|u| u.is_object())?;
        if let Some(gelesen) = u["cache_read_input_tokens"].as_u64() {
            // Anthropic counts the cached tokens beside `input_tokens`, the others inside.
            let geschrieben = u["cache_creation_input_tokens"].as_u64().unwrap_or(0);
            return messung(gelesen, u["input_tokens"].as_u64()? + gelesen + geschrieben);
        }
        if let Some(gelesen) = u["input_tokens_details"]["cached_tokens"].as_u64() {
            return messung(gelesen, u["input_tokens"].as_u64()?);
        }
        messung(
            u["cachedContentTokenCount"].as_u64()?,
            u["promptTokenCount"].as_u64()?,
        )
    };
    let text = std::str::from_utf8(antwort?).ok()?;
    if let Ok(v) = serde_json::from_str(text) {
        return aus_json(v);
    }
    // From the end: the last report of a stream is the complete one.
    text.lines()
        .rev()
        .filter_map(|z| z.strip_prefix("data:"))
        .filter(|z| z.contains("\"usage"))
        .find_map(|z| aus_json(serde_json::from_str(z).ok()?))
}

/// The part of a turn that belongs to one step of the window; `None` for an unknown step.
fn schritt_auszug(zug: &GlasboxZug, schritt: &str) -> Option<serde_json::Value> {
    use serde_json::json;
    let asm = zug.assembler.as_ref();
    Some(match schritt {
        "zug" => json!({}),
        "eingabe" => json!(zug.eingabe),
        "ausgabe" => json!(zug.ausgabe),
        "cli_flags" => json!(zug.cli_flags),
        "praefix" => json!(asm.map(|a| &a.praefix_balken)),
        "steuerung" => json!(asm.map(|a| &a.verdicts)),
        "cache" => json!({
            "vergleich": asm.and_then(|a| a.cache_diff.as_ref()),
            "cli_usage": zug.cli_usage,
        }),
        g => {
            let id = GedaechtnisId::ALLE.into_iter().find(|id| id.id() == g)?;
            json!(asm.and_then(|a| a.gedaechtnisse.iter().find(|b| b.id == id)))
        }
    })
}

/// Markdown section for the feedback file. The finished text goes through `redaktiere_mit_vault`
/// as a whole, so nothing reaches the dialog that was not redacted here.
fn feedback_auszug(
    zug: &GlasboxZug,
    schritt: &str,
    dropped_total: u64,
    vault_root: Option<&Path>,
) -> Option<String> {
    let inhalt = serde_json::json!({
        "schritt": schritt,
        "auszug": schritt_auszug(zug, schritt)?,
        "zug": {
            "seq": zug.seq,
            "zeit": zug.zeit,
            "wahrheits_grenze": zug.wahrheits_grenze,
            "anbieter": zug.anbieter,
            "modell": zug.modell,
            "dauer_ms": zug.dauer_ms,
            "erstes_wort_ms": zug.erstes_wort_ms,
            "status": zug.status,
            "http_status": zug.http_status,
            "exit_code": zug.exit_code,
            "fehlercode": zug.fehlercode,
            "ausgabe_gekappt": zug.ausgabe_gekappt,
            "eingabe_sha256": zug.eingabe.as_ref().map(|p| &p.sha256_hex),
            "ausgabe_sha256": zug.ausgabe.as_ref().map(|p| &p.sha256_hex),
            "dropped_total": dropped_total,
        },
    });
    let json = serde_json::to_string_pretty(&inhalt).ok()?;
    let redaktiert = redaktiere_text(&json, vault_root);
    let kurz = kuerze_utf8_bytes(&redaktiert, AUSZUG_MAX_BYTES);
    let rest = if kurz.len() < redaktiert.len() {
        "\n… (gekürzt)"
    } else {
        ""
    };
    Some(format!(
        "## Glasbox-Ausschnitt (automatisch bereinigt)\n\n```json\n{kurz}{rest}\n```\n"
    ))
}

/// Opens the window or brings the open one to the front; there is never a second one.
fn oeffnen<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> tauri::Result<()> {
    if let Some(fenster) = app.get_webview_window(LABEL) {
        nach_vorn(&fenster);
        return Ok(());
    }
    let titel = crate::ipc_fehler(
        crate::sprache_von(app),
        "Brainfog — Glasbox",
        "Brainfog — Glass Box",
    );
    let url = tauri::WebviewUrl::App("index.html#glassbox".into());
    tauri::WebviewWindowBuilder::new(app, LABEL, url)
        .title(titel)
        .inner_size(1120.0, 760.0)
        .min_inner_size(480.0, 420.0)
        .build()?;
    Ok(())
}

fn nach_vorn<R: tauri::Runtime>(fenster: &tauri::WebviewWindow<R>) {
    let _ = fenster.show();
    let _ = fenster.unminimize();
    let _ = fenster.set_focus();
}

/// Closing the window ends the subscription. It never outlives the main window, or the app would
/// keep running without one.
pub fn fenster_zerstoert<R: tauri::Runtime>(app: &tauri::AppHandle<R>, label: &str) {
    match label {
        LABEL => glasbox_dienst().quelle().abmelden(),
        "main" => {
            if let Some(fenster) = app.get_webview_window(LABEL) {
                let _ = fenster.destroy();
            }
        }
        _ => {}
    }
}

// async: building a window inside a synchronous command deadlocks on Windows.
#[tauri::command]
pub async fn inspektor_glassbox_oeffnen(app: tauri::AppHandle) -> Result<(), String> {
    oeffnen(&app).map_err(|e| {
        crate::ipc_fehler(
            crate::sprache_von(&app),
            format!("Die Glasbox ließ sich nicht öffnen: {e}"),
            format!("The glass box could not be opened: {e}"),
        )
    })
}

/// Streams the buffered and all following turns to the window until it closes.
#[tauri::command]
pub fn inspektor_glassbox_abonnieren(kanal: Channel<GlasboxSchub>) {
    glasbox_dienst().quelle().abonnieren(kanal);
}

/// Hands a redacted excerpt of one step to the main window, which opens the feedback dialog.
/// Nothing is stored here: he still writes and sends it himself.
#[tauri::command]
pub async fn inspektor_glassbox_feedback(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    seq: u64,
    schritt: String,
) -> Result<(), String> {
    let sprache = crate::aktuelle_sprache(&state);
    let vault = aktueller_vault(&state).map_err(|_| crate::no_vault(sprache))?;
    let dienst = glasbox_dienst();
    let auszug = dienst.quelle().zug(seq).and_then(|zug| {
        let verloren = dienst.kanal.dropped_total();
        feedback_auszug(&zug, &schritt, verloren, Some(vault.root()))
    });
    let (Some(auszug), Some(haupt)) = (auszug, app.get_webview_window("main")) else {
        return Err(crate::ipc_fehler(
            sprache,
            "Dieser Zug ist nicht mehr im Puffer.",
            "This turn is no longer in the buffer.",
        ));
    };
    app.emit_to("main", FEEDBACK_EVENT, auszug)
        .map_err(|e| e.to_string())?;
    nach_vorn(&haupt);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;
    use std::time::Duration;
    use tauri::ipc::InvokeResponseBody;

    const FRIST: Duration = Duration::from_secs(20);

    fn http(antwort: &str) -> GlasboxRohZug {
        GlasboxRohZug::Http(lern_ki_http::HttpWireAufnahme {
            wahrheits_grenze: WahrheitsGrenze::HttpWireBytes,
            anbieter: "anthropic",
            modell: "test-modell".into(),
            endpunkt: "https://example.invalid/v1/messages".into(),
            request_body: Bytes::from_static(br#"{"system":"Beispiel"}"#),
            response_status: Some(200),
            response_body: Some(Bytes::copy_from_slice(antwort.as_bytes())),
            response_gekappt: false,
            dauer_ms: 12,
            fehler: None,
        })
    }

    fn kanal() -> (Channel<GlasboxSchub>, mpsc::Receiver<serde_json::Value>) {
        let (tx, rx) = mpsc::channel();
        let kanal = Channel::new(move |body| {
            let InvokeResponseBody::Json(json) = body else {
                panic!("expected JSON");
            };
            let _ = tx.send(serde_json::from_str(&json).unwrap());
            Ok(())
        });
        (kanal, rx)
    }

    fn seqs(schub: &serde_json::Value) -> Vec<u64> {
        let zuege = schub["zuege"].as_array().unwrap();
        zuege.iter().map(|z| z["seq"].as_u64().unwrap()).collect()
    }

    #[test]
    fn abo_liefert_bestand_dann_gebuendelt_neues_und_endet_mit_dem_fenster() {
        let dienst = GlasboxDienst::<tauri::test::MockRuntime>::starten(64);
        let quelle = dienst.quelle();
        assert!(dienst.kanal.try_send(http("{}")));
        while quelle.zug(1).is_none() {
            std::thread::yield_now();
        }
        // Nobody subscribed: nothing is collected for a window.
        assert!(quelle.abo.lock().unwrap().is_none());

        let (k, rx) = kanal();
        quelle.abonnieren(k);
        let erster = rx.recv_timeout(FRIST).unwrap();
        assert_eq!(seqs(&erster), [1]);
        assert_eq!(erster["kapazitaet"], MAX_GLASBOX_ZUEGE);

        for _ in 0..10 {
            assert!(dienst.kanal.try_send(http("{}")));
        }
        let (mut da, mut schuebe) = (Vec::new(), 0);
        while da.len() < 10 {
            da.extend(seqs(&rx.recv_timeout(FRIST).unwrap()));
            schuebe += 1;
        }
        assert_eq!(da, (2..=11).collect::<Vec<_>>());
        assert!(schuebe < 10, "every turn came alone: {schuebe}");

        quelle.abmelden();
        // The channel is dropped with the subscriber, so nothing can arrive any more.
        assert!(rx.recv_timeout(FRIST).is_err());
        assert!(quelle.abo.lock().unwrap().is_none());
    }

    #[test]
    fn spaeter_ergaenzter_zug_ersetzt_den_wartenden() {
        let dienst = GlasboxDienst::<tauri::test::MockRuntime>::starten(64);
        let quelle = dienst.quelle();
        let (k, _rx) = kanal();
        *quelle.abo.lock().unwrap() = Some(Abo {
            kanal: k,
            wartend: Vec::new(),
            geplant: true,
        });
        let mut zug = GlasboxPuffer::default().aufnehmen(http("{}"), None);
        quelle.melde(&zug);
        zug.assembler = Some(ZugAssemblerBericht::default());
        quelle.melde(&zug);
        let platz = quelle.abo.lock().unwrap();
        assert_eq!(platz.as_ref().unwrap().wartend, [zug]);
    }

    #[test]
    fn cache_treffer_nur_wenn_der_anbieter_ihn_meldet() {
        let miss = |antwort: &str| {
            let zug = GlasboxPuffer::default().aufnehmen(http(antwort), None);
            cache_messung(&zug, Some(antwort.as_bytes())).map(|c| (c.treffer, c.eingabe))
        };
        let anthropic = concat!(
            "event: message_start\n",
            r#"data: {"type":"message_start","message":{"usage":{"input_tokens":10,"cache_read_input_tokens":80,"cache_creation_input_tokens":10}}}"#,
            "\n\n",
            r#"data: {"type":"message_delta","usage":{"output_tokens":5}}"#,
            "\n\n",
        );
        assert_eq!(miss(anthropic), Some((80, 100)));
        let openai = r#"data: {"type":"response.completed","response":{"usage":{"input_tokens":50,"input_tokens_details":{"cached_tokens":0}}}}"#;
        assert_eq!(miss(openai), Some((0, 50)));
        let gemini = r#"{"usageMetadata":{"promptTokenCount":40,"cachedContentTokenCount":30}}"#;
        assert_eq!(miss(gemini), Some((30, 40)));
        // Not reported, broken or impossible: not measured.
        assert_eq!(miss(r#"{"usageMetadata":{"promptTokenCount":40}}"#), None);
        assert_eq!(miss("kaputt"), None);
        assert_eq!(
            miss(r#"{"usage":{"input_tokens":1,"input_tokens_details":{"cached_tokens":2}}}"#),
            None
        );
    }

    #[test]
    fn feedback_auszug_ist_immer_redigiert() {
        let root = Path::new("/home/erfunden/Mein Vault");
        let geheim = format!(
            "Schau in {}/notizen/a.md, key sk-ant-test-abcdefghijklmnop, mail wer@example.org",
            root.display()
        );
        // As if ingest had not redacted: the excerpt must not rely on it.
        let mut zug = GlasboxPuffer::default().aufnehmen(http("{}"), None);
        zug.modell = geheim.clone();
        zug.eingabe.as_mut().unwrap().vorschau_utf8 = geheim.clone();
        zug.assembler = Some(ZugAssemblerBericht {
            gedaechtnisse: buchhaltung_aus_kandidaten(vec![KandidatEintrag {
                gedaechtnis: GedaechtnisId::G4,
                quelle: geheim.clone(),
                titel: "Schwingung".into(),
                status: KandidatStatus::Verworfen,
                tokens: 7,
                grund: Some(Ablehnungsgrund::Budget),
                detail: Some(geheim),
            }]),
            ..Default::default()
        });
        for schritt in [
            "zug",
            "eingabe",
            "ausgabe",
            "cli_flags",
            "praefix",
            "steuerung",
            "cache",
            "G4",
        ] {
            let text = feedback_auszug(&zug, schritt, 0, Some(root)).unwrap();
            for verboten in [
                "erfunden",
                "Mein Vault",
                "sk-ant-test-abc",
                "wer@example.org",
            ] {
                assert!(!text.contains(verboten), "{schritt}: {verboten}\n{text}");
            }
        }
        let g4 = feedback_auszug(&zug, "G4", 3, Some(root)).unwrap();
        assert!(g4.contains("Schwingung") && g4.contains("\"dropped_total\": 3"));
        assert!(feedback_auszug(&zug, "vault", 0, Some(root)).is_none());
    }

    #[test]
    fn feedback_auszug_bleibt_klein() {
        let mut zug = GlasboxPuffer::default().aufnehmen(http("{}"), None);
        zug.eingabe.as_mut().unwrap().vorschau_utf8 = "ä".repeat(AUSZUG_MAX_BYTES);
        let text = feedback_auszug(&zug, "eingabe", 0, None).unwrap();
        assert!(text.len() < AUSZUG_MAX_BYTES + 200);
        assert!(text.contains("(gekürzt)") && text.ends_with("```\n"));
    }

    #[test]
    fn zweites_oeffnen_legt_kein_zweites_fenster_an() {
        let app = tauri::test::mock_app();
        oeffnen(app.handle()).unwrap();
        oeffnen(app.handle()).unwrap();
        assert_eq!(app.webview_windows().len(), 1);
        assert!(app.get_webview_window(LABEL).is_some());
    }

    #[test]
    fn capability_gibt_dem_fenster_kein_einziges_plugin_recht() {
        let eigene: serde_json::Value =
            serde_json::from_str(include_str!("../../capabilities/glassbox.json")).unwrap();
        assert_eq!(eigene["windows"], serde_json::json!([LABEL]));
        assert_eq!(eigene["permissions"], serde_json::json!([]));
        for andere in [
            include_str!("../../capabilities/default.json"),
            include_str!("../../capabilities/liveblick.json"),
        ] {
            let c: serde_json::Value = serde_json::from_str(andere).unwrap();
            let fenster = c["windows"].as_array().unwrap();
            assert!(fenster.iter().all(|f| f != LABEL && f != "*"));
        }
    }
}

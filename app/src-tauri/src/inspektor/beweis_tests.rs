//! CI proof that the Live Glasbox is real (0.8.90, GB-04): the production clients of `lern-ki-http`
//! talk to a local HTTP server, and what the server saw on the socket is compared with what the
//! production worker emits as live event and hands out as blob.
//!
//! What the hashes cover: the HTTP body of request and response, byte for byte, without the
//! chunked transfer framing. Headers are not part of the event at all (they carry the API key), so
//! they are checked against the metadata (`endpunkt`, `raw_bytes`) and for the absence of the key.

use super::*;
use lern_core::dialog::{Bitte, Nachricht, Wahl, Zug};
use lern_ki_http::{
    Anbieter, Client, Gemini, GeminiKonfig, HttpFehler, Konfig, OpenAi, OpenAiKonfig, Wiretap,
};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::io::Write;
use std::net::{TcpListener, TcpStream};
use std::sync::mpsc;
use std::thread::JoinHandle;
use std::time::Duration;
use tauri::ipc::{InvokeResponseBody, IpcResponse};
use tauri::test::MockRuntime;
use tauri::Listener;

const SCHLUESSEL: &str = "sk-ant-test-glasbox-beweis";
const ANBIETER: [&str; 3] = ["anthropic", "openai", "gemini"];
const FRIST: Duration = Duration::from_secs(20);

/// Hashes without `lern_core::sha256_hex`, so a bug there cannot confirm itself.
fn sha(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// One request exactly as it arrived on the socket.
struct Empfangen {
    kopf: String,
    body: Vec<u8>,
}

impl Empfangen {
    fn kopfzeile(&self, name: &str) -> Option<&str> {
        self.kopf.lines().skip(1).find_map(|z| {
            let (k, v) = z.split_once(':')?;
            k.eq_ignore_ascii_case(name).then(|| v.trim())
        })
    }

    fn pfad(&self) -> &str {
        let ziel = self.kopf.split(' ').nth(1).unwrap();
        ziel.split('?').next().unwrap()
    }
}

fn lese_anfrage(socket: &mut TcpStream) -> Empfangen {
    let mut roh = Vec::new();
    let mut puffer = [0u8; 4096];
    loop {
        if let Some(ende) = roh.windows(4).position(|w| w == b"\r\n\r\n") {
            let mut anfrage = Empfangen {
                kopf: String::from_utf8(roh[..ende].to_vec()).unwrap(),
                body: Vec::new(),
            };
            let laenge: usize = anfrage
                .kopfzeile("content-length")
                .unwrap()
                .parse()
                .unwrap();
            let rest = ende + 4 + laenge - roh.len();
            let start = roh.len();
            roh.resize(start + rest, 0);
            socket.read_exact(&mut roh[start..]).unwrap();
            anfrage.body = roh.split_off(ende + 4);
            return anfrage;
        }
        let n = socket.read(&mut puffer).unwrap();
        assert!(n > 0, "connection closed inside the request head");
        roh.extend_from_slice(&puffer[..n]);
    }
}

/// Answers `anzahl` calls with `body`, in small transfer chunks that cut through UTF-8 characters.
fn server(
    status: &'static str,
    body: String,
    anzahl: usize,
) -> (String, JoinHandle<Vec<Empfangen>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let basis = format!("http://{}", listener.local_addr().unwrap());
    let faden = std::thread::spawn(move || {
        (0..anzahl)
            .map(|_| {
                let (mut socket, _) = listener.accept().unwrap();
                socket.set_read_timeout(Some(FRIST)).unwrap();
                let anfrage = lese_anfrage(&mut socket);
                write!(
                    socket,
                    "HTTP/1.1 {status}\r\ncontent-type: text/event-stream\r\ntransfer-encoding: chunked\r\nconnection: close\r\n\r\n"
                )
                .unwrap();
                for stueck in body.as_bytes().chunks(7) {
                    write!(socket, "{:x}\r\n", stueck.len()).unwrap();
                    socket.write_all(stueck).unwrap();
                    socket.write_all(b"\r\n").unwrap();
                }
                socket.write_all(b"0\r\n\r\n").unwrap();
                anfrage
            })
            .collect()
    });
    (basis, faden)
}

fn antwort_text() -> String {
    "Die Schwingung klingt ab: ω² = k/m – häufig geübt 🧪. ".repeat(20)
}

fn sse(anbieter: &str) -> String {
    let text = antwort_text();
    let ereignisse = match anbieter {
        "anthropic" => vec![
            json!({"type": "message_start", "message": {"model": "test-modell", "usage": {"input_tokens": 3, "output_tokens": 0}}}),
            json!({"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}}),
            json!({"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": text}}),
            json!({"type": "content_block_stop", "index": 0}),
            json!({"type": "message_delta", "delta": {"stop_reason": "end_turn"}, "usage": {"output_tokens": 2}}),
            json!({"type": "message_stop"}),
        ],
        "openai" => vec![
            json!({"type": "response.created", "response": {"model": "test-modell"}}),
            json!({"type": "response.output_text.delta", "delta": text}),
            json!({"type": "response.completed", "response": {"model": "test-modell", "usage": {"input_tokens": 3, "output_tokens": 2}}}),
        ],
        _ => vec![
            json!({"candidates": [{"content": {"parts": [{"text": text}]}, "finishReason": "STOP"}],
                "usageMetadata": {"promptTokenCount": 3, "candidatesTokenCount": 2}}),
        ],
    };
    ereignisse
        .iter()
        .map(|e| match e["type"].as_str() {
            Some(typ) => format!("event: {typ}\ndata: {e}\n\n"),
            None => format!("data: {e}\n\n"),
        })
        .collect()
}

/// One tutor call through the production client: streamed text and the final result.
async fn frage(
    anbieter: &str,
    basis_url: &str,
    wiretap: Option<Wiretap>,
) -> (String, Result<Zug, HttpFehler>) {
    let bitte = Bitte {
        system: "Du bist Tutor für Physik. ".repeat(40),
        nachrichten: vec![Nachricht::nutzer("Was heißt „gedämpft“? 🧪")],
        werkzeuge: Vec::new(),
        wahl: Wahl::Auto,
    };
    let (basis_url, modell) = (basis_url.to_string(), "test-modell".to_string());
    let mut gestreamt = String::new();
    let mut text = |t: &str| gestreamt.push_str(t);
    macro_rules! sende {
        ($client:expr) => {{
            let mut client = $client.unwrap();
            if let Some(w) = wiretap {
                client = client.mit_wiretap(w);
            }
            client.sende_bitte(&bitte, &mut text).await
        }};
    }
    let ergebnis = match anbieter {
        "anthropic" => sende!(Client::neu(
            SCHLUESSEL,
            Konfig {
                basis_url,
                modell,
                max_tokens: 64,
                aufwand: "low".into(),
            },
        )),
        "openai" => sende!(OpenAi::neu(
            SCHLUESSEL,
            OpenAiKonfig {
                basis_url,
                modell,
                max_tokens: 64,
                abo: false,
                aufwand: None,
                chat: false,
            },
        )),
        _ => sende!(Gemini::neu(
            SCHLUESSEL,
            GeminiKonfig {
                basis_url,
                modell,
                max_tokens: 64,
                aufwand: None,
            },
        )),
    };
    (gestreamt, ergebnis)
}

/// The production worker with a mock window `main` that receives the live events as raw JSON.
struct Glasbox {
    dienst: GlasboxDienst<MockRuntime>,
    ereignisse: mpsc::Receiver<String>,
    _app: tauri::App<MockRuntime>,
}

fn glasbox(kapazitaet: usize) -> Glasbox {
    let app = tauri::test::mock_app();
    let fenster = tauri::WebviewWindowBuilder::new(&app, "main", tauri::WebviewUrl::default())
        .build()
        .unwrap();
    let (tx, ereignisse) = mpsc::channel();
    fenster.listen(GLASBOX_EVENT_NAME, move |e| {
        let _ = tx.send(e.payload().to_string());
    });
    let dienst = GlasboxDienst::starten(kapazitaet);
    *dienst.app_handle.lock().unwrap() = Some(app.handle().clone());
    Glasbox {
        dienst,
        ereignisse,
        _app: app,
    }
}

impl Glasbox {
    fn wiretap(&self) -> Wiretap {
        kanal_wiretap(self.dienst.kanal.clone())
    }

    fn ereignis(&self) -> (String, GlasboxLiveEreignis) {
        let roh = self.ereignisse.recv_timeout(FRIST).expect("live event");
        let ereignis = serde_json::from_str(&roh).unwrap();
        (roh, ereignis)
    }

    fn blob(&self, id: &str) -> Vec<u8> {
        match self.dienst.blob_antwort(id).unwrap().body().unwrap() {
            InvokeResponseBody::Raw(bytes) => bytes,
            InvokeResponseBody::Json(_) => panic!("expected raw ArrayBuffer response"),
        }
    }

    /// The event describes exactly `draht` (over 512 B): size, hash, cut preview, and full blob.
    fn pruefe_payload(&self, meta: &PayloadVorschau, draht: &[u8]) {
        assert!(draht.len() > VORSCHAU_MAX_BYTES);
        assert_eq!(meta.raw_bytes, draht.len());
        assert_eq!(meta.sha256_hex, sha(draht));
        assert!(meta.gekuerzt);
        assert!(!meta.vorschau_utf8.is_empty());
        assert!(meta.vorschau_utf8.len() <= VORSCHAU_MAX_BYTES);
        // Nothing to redact in these payloads, so the preview must be the true beginning.
        assert!(draht.starts_with(meta.vorschau_utf8.as_bytes()));
        assert_eq!(self.blob(&meta.blob_id), draht);
    }
}

/// GB-04 no. 1 and 2: bytes on the socket == live event == on-demand blob, for every provider.
#[tokio::test]
async fn draht_bytes_live_ereignis_und_blob_sind_identisch() {
    let glasbox = glasbox(GLASBOX_KANAL_KAPAZITAET);
    for anbieter in ANBIETER {
        let sse = sse(anbieter);
        let (basis, faden) = server("200 OK", sse.clone(), 1);
        let (gestreamt, ergebnis) = frage(anbieter, &basis, Some(glasbox.wiretap())).await;
        assert_eq!(ergebnis.unwrap().text, antwort_text());
        assert_eq!(gestreamt, antwort_text());
        let empfangen = faden.join().unwrap().remove(0);

        let (roh, ereignis) = glasbox.ereignis();
        let zug = ereignis.zug;
        assert_eq!(zug.wahrheits_grenze, WahrheitsGrenze::HttpWireBytes);
        assert_eq!(zug.anbieter, anbieter);
        assert_eq!(zug.http_status, Some(200));
        assert_eq!(zug.status, TraceStatus::Ok);
        assert!(!zug.ausgabe_gekappt);
        assert_eq!(ereignis.dropped_total, 0);

        let eingabe = zug.eingabe.as_ref().unwrap();
        glasbox.pruefe_payload(eingabe, &empfangen.body);
        glasbox.pruefe_payload(zug.ausgabe.as_ref().unwrap(), sse.as_bytes());

        // Headers: what the event claims about them is true, and the key stays out of everything.
        assert_eq!(
            zug.endpunkt.as_deref(),
            Some(format!("{basis}{}", empfangen.pfad()).as_str())
        );
        assert_eq!(
            empfangen.kopfzeile("content-length"),
            Some(eingabe.raw_bytes.to_string().as_str())
        );
        // With automatic decompression the captured response would no longer be the wire bytes.
        assert_eq!(empfangen.kopfzeile("accept-encoding"), None);
        assert!(empfangen.kopf.contains(SCHLUESSEL));
        assert!(!roh.contains(SCHLUESSEL));
        assert!(!String::from_utf8_lossy(&empfangen.body).contains(SCHLUESSEL));
    }
}

/// GB-04 no. 3: a full or closed trace queue changes neither answers nor errors of the tutor.
#[tokio::test]
async fn volle_oder_geschlossene_queue_laesst_tutor_antwort_unveraendert() {
    const AUFRUFE: usize = 3;
    for anbieter in ANBIETER {
        for (status, body) in [
            ("200 OK", sse(anbieter)),
            (
                "400 Bad Request",
                r#"{"error":{"message":"kaputt"}}"#.to_string(),
            ),
        ] {
            let (basis, faden) = server(status, body, 1 + 2 * AUFRUFE);
            let ohne = frage(anbieter, &basis, None).await;
            assert_eq!(ohne.1.is_ok(), status == "200 OK");

            let (voll, _rx) = GlasboxKanal::neu(1);
            let (zu, rx) = GlasboxKanal::neu(1);
            drop(rx);
            // The full queue takes the first capture, the closed one none.
            for (kanal, angenommen) in [(voll, 1), (zu, 0)] {
                for nr in 1..=AUFRUFE {
                    let mit = frage(anbieter, &basis, Some(kanal_wiretap(kanal.clone()))).await;
                    assert_eq!(mit, ohne);
                    assert_eq!(kanal.dropped_total(), (nr - angenommen) as u64);
                }
            }
            assert_eq!(faden.join().unwrap().len(), 1 + 2 * AUFRUFE);
        }
    }
}

/// The worker hangs on the locked ring buffer: the tutor still answers, and the next live event
/// reports exactly the lost captures.
// Holding the lock across the calls is the point: it stalls the worker, never the tutor.
#[allow(clippy::await_holding_lock)]
#[tokio::test]
async fn haengender_glasbox_worker_stoert_nicht_und_meldet_dropped_total() {
    const VERLOREN: usize = 4;
    let glasbox = glasbox(1);
    let (basis, faden) = server("200 OK", sse("anthropic"), 2 + VERLOREN);
    let puffer = Arc::clone(&glasbox.dienst.puffer);
    let sperre = puffer.lock().unwrap();
    for nr in 0..2 + VERLOREN {
        let (_, ergebnis) = frage("anthropic", &basis, Some(glasbox.wiretap())).await;
        assert_eq!(ergebnis.unwrap().text, antwort_text());
        if nr == 0 {
            // Wait until the worker took the first capture and waits for the lock.
            let start = std::time::Instant::now();
            while glasbox.dienst.kanal.tx.capacity() == 0 {
                assert!(start.elapsed() < FRIST, "worker never took the capture");
                std::thread::sleep(Duration::from_millis(1));
            }
        }
    }
    drop(sperre);
    faden.join().unwrap();

    for seq in 1..=2 {
        let (_, ereignis) = glasbox.ereignis();
        assert_eq!(ereignis.zug.seq, seq);
        assert_eq!(ereignis.dropped_total, VERLOREN as u64);
    }
    assert!(glasbox.ereignisse.try_recv().is_err());
}

#[test]
fn dropped_total_zaehlt_auch_bei_gleichzeitigen_aufrufen_exakt() {
    let (kanal, _rx) = GlasboxKanal::neu(GLASBOX_KANAL_KAPAZITAET);
    std::thread::scope(|s| {
        for _ in 0..8 {
            s.spawn(|| {
                for _ in 0..100 {
                    kanal.try_send(GlasboxRohZug::Cli(CliSubprozessAufnahme {
                        programm: "claude".into(),
                        flags: Vec::new(),
                        modell: "test-modell".into(),
                        stdin: Bytes::new(),
                        stdout_jsonl: Bytes::new(),
                        stdout_gekappt: false,
                        usage: None,
                        dauer_ms: 0,
                        erstes_wort_ms: None,
                        exit_code: None,
                        fehler: None,
                        lauf_id: None,
                    }));
                }
            });
        }
    });
    assert_eq!(
        kanal.dropped_total(),
        (800 - GLASBOX_KANAL_KAPAZITAET) as u64
    );
}

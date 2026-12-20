//! Recognizes handwritten whiteboard notes during „Aufräumen“ (0.7, K5d) through the configured
//! vision model (`Anbieter`). Rendering, prompt, schema and validation live in
//! `lern_core::bretter::abschluss::handschrift`; this module only moves bytes and accounts cost.

use std::collections::BTreeSet;

use base64::{engine::general_purpose::STANDARD, Engine};
use lern_core::bretter::abschluss::handschrift::{self, ErkannteNotiz, HandschriftNotiz, WERKZEUG};
use lern_core::dialog::{datenblock, Bitte, Nachricht, Rolle, Stop, Teil, Wahl};
use lern_core::Vault;

use crate::anbieter::{bezahlt, Anbieter};
use crate::gefuehrt::budget_stopp;
use crate::TutorFehler;

/// Short tool output with recognized notes; no long reasoning needed.
pub const HANDSCHRIFT_MAX_TOKENS: u32 = 2048;
/// Images per call so a board with many notes stays within provider image limits.
pub const MAX_NOTIZEN_JE_AUFRUF: usize = 8;

/// Matches JPEG/WebP magic bytes and falls back to PNG for rendered whiteboard notes.
fn bild_medientyp(bytes: &[u8]) -> &'static str {
    match bytes {
        [0xFF, 0xD8, ..] => "image/jpeg",
        b if b.len() >= 12 && &b[..4] == b"RIFF" && &b[8..12] == b"WEBP" => "image/webp",
        _ => "image/png",
    }
}

/// Builds the vision request for one batch of handwritten notes.
pub fn handschrift_bitte(titel: &str, notizen: &[HandschriftNotiz]) -> Bitte {
    let mut teile = Vec::with_capacity(notizen.len() * 2 + 2);
    if !titel.trim().is_empty() {
        teile.push(Teil::Text(datenblock("titel", titel)));
    }
    for (i, n) in notizen.iter().enumerate() {
        teile.push(Teil::Text(format!("Notiz {}:", i + 1)));
        teile.push(Teil::Bild {
            medientyp: bild_medientyp(&n.png).into(),
            daten: STANDARD.encode(&n.png),
        });
    }
    teile.push(Teil::Text(
        "Erkenne jede lesbare Notiz und gib sie mit dem Werkzeug `handschrift_setzen` zurück."
            .into(),
    ));
    Bitte {
        system: handschrift::system_text().into(),
        nachrichten: vec![Nachricht {
            rolle: Rolle::Nutzer,
            teile,
            roh: None,
        }],
        werkzeuge: vec![handschrift::werkzeug()],
        wahl: Wahl::Auto,
    }
}

/// Recognizes `notizen` in batches of [`MAX_NOTIZEN_JE_AUFRUF`]. Returns `(erkannt, ungelesen)`:
/// valid recognized notes and stroke IDs from batches where `handschrift_setzen` was actually
/// called without recognizing them. Batches where the model refused, truncated or answered
/// without the tool call are omitted from `ungelesen` so a later press can retry them.
pub async fn handschrift_erkennen<A: Anbieter>(
    anbieter: &A,
    vault: &Vault,
    titel: &str,
    notizen: &[HandschriftNotiz],
) -> Result<(Vec<ErkannteNotiz>, Vec<String>), TutorFehler> {
    if notizen.is_empty() {
        return Ok((Vec::new(), Vec::new()));
    }
    if anbieter.kostet() {
        lern_core::ki::geraet(vault)?;
    }
    let mut erkannt = Vec::new();
    let mut ungelesen = Vec::new();
    for gruppe in notizen.chunks(MAX_NOTIZEN_JE_AUFRUF) {
        let bitte = handschrift_bitte(titel, gruppe);
        let mut warnungen = Vec::new();
        let mut still = |_: &str| {};
        let (zug, _) = bezahlt(
            anbieter,
            vault,
            "handschrift",
            1,
            None,
            &bitte,
            &mut still,
            &mut warnungen,
        )
        .await
        .map_err(budget_stopp)?;
        if matches!(zug.stop, Stop::Ablehnung | Stop::Laenge) {
            continue;
        }
        if let Some(aufruf) = zug.aufrufe.iter().find(|a| a.name == WERKZEUG) {
            let neu = handschrift::annehmen(gruppe, &aufruf.eingabe);
            let gesetzt: BTreeSet<&str> = neu
                .iter()
                .flat_map(|n| n.striche.iter().map(String::as_str))
                .collect();
            ungelesen.extend(
                gruppe
                    .iter()
                    .flat_map(|n| n.ids.iter())
                    .filter(|id| !gesetzt.contains(id.as_str()))
                    .cloned(),
            );
            erkannt.extend(neu);
        }
    }
    Ok((erkannt, ungelesen))
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicUsize, Ordering};

    use lern_core::bretter::abschluss::GesetzteArt;
    use lern_core::dialog::{WerkzeugAufruf, Zug};
    use serde_json::json;

    use super::*;
    use crate::HttpFehler;

    struct FakeAnbieter {
        aufrufe: AtomicUsize,
        eingabe: Option<serde_json::Value>,
        stop: Stop,
    }

    impl FakeAnbieter {
        fn mit_werkzeug(eingabe: serde_json::Value) -> Self {
            Self {
                aufrufe: AtomicUsize::new(0),
                eingabe: Some(eingabe),
                stop: Stop::Werkzeug,
            }
        }
    }

    impl Anbieter for FakeAnbieter {
        fn modell_name(&self) -> &str {
            "claude-sonnet-5-5"
        }

        fn antwort_grenze(&self) -> u32 {
            HANDSCHRIFT_MAX_TOKENS
        }

        fn schaetze_bitte(&self, _bitte: &Bitte) -> u64 {
            100
        }

        fn kostet(&self) -> bool {
            false
        }

        fn sende_bitte(
            &self,
            bitte: &Bitte,
            _text: &mut (dyn FnMut(&str) + Send),
        ) -> impl std::future::Future<Output = Result<Zug, HttpFehler>> + Send {
            self.aufrufe.fetch_add(1, Ordering::SeqCst);
            assert_eq!(bitte.werkzeuge.len(), 1);
            assert_eq!(bitte.werkzeuge[0].name, WERKZEUG);
            let aufrufe = self
                .eingabe
                .clone()
                .map(|eingabe| {
                    vec![WerkzeugAufruf {
                        id: "1".into(),
                        name: WERKZEUG.into(),
                        eingabe,
                    }]
                })
                .unwrap_or_default();
            let stop = self.stop.clone();
            async move {
                Ok(Zug {
                    modell: "claude-sonnet-5-5".into(),
                    text: String::new(),
                    aufrufe,
                    stop,
                    verbrauch: Default::default(),
                    roh: None,
                })
            }
        }
    }

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        (dir, v)
    }

    #[tokio::test]
    async fn empty_notes_make_no_call() {
        let (_d, v) = vault();
        let a = FakeAnbieter::mit_werkzeug(json!({"notizen": []}));
        let (r, u) = handschrift_erkennen(&a, &v, "Gauß", &[]).await.unwrap();
        assert!(r.is_empty() && u.is_empty());
        assert_eq!(a.aufrufe.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn recognizes_notes_and_encodes_pngs_as_base64() {
        let (_d, v) = vault();
        let notizen = vec![
            HandschriftNotiz {
                ids: vec!["S1".into(), "S2".into()],
                png: vec![137, 80, 78, 71],
            },
            HandschriftNotiz {
                ids: vec!["S3".into()],
                png: vec![1, 2, 3],
            },
        ];
        let bitte = handschrift_bitte("Elektrostatik", &notizen);
        // Only the first `handschrift_setzen` call is read, so parallel calls stay off.
        assert_eq!(bitte.wahl, Wahl::Auto);
        let bilder: Vec<&str> = bitte.nachrichten[0]
            .teile
            .iter()
            .filter_map(|t| match t {
                Teil::Bild { daten, .. } => Some(daten.as_str()),
                _ => None,
            })
            .collect();
        assert_eq!(
            bilder,
            [
                STANDARD.encode([137, 80, 78, 71]),
                STANDARD.encode([1, 2, 3])
            ]
        );
        let medientypen: Vec<&str> = bitte.nachrichten[0]
            .teile
            .iter()
            .filter_map(|t| match t {
                Teil::Bild { medientyp, .. } => Some(medientyp.as_str()),
                _ => None,
            })
            .collect();
        assert_eq!(medientypen, ["image/png", "image/png"]);

        let a = FakeAnbieter::mit_werkzeug(json!({
            "notizen": [
                {"nr": 1, "art": "formel", "inhalt": "E = \\frac{Q}{4\\pi\\varepsilon_0 r^2}"},
                {"nr": 2, "art": "text", "inhalt": "gilt außen"},
            ]
        }));
        let (r, u) = handschrift_erkennen(&a, &v, "Elektrostatik", &notizen)
            .await
            .unwrap();
        assert_eq!(a.aufrufe.load(Ordering::SeqCst), 1);
        assert!(u.is_empty());
        assert_eq!(
            r,
            vec![
                ErkannteNotiz {
                    striche: vec!["S1".into(), "S2".into()],
                    art: GesetzteArt::Formel,
                    inhalt: "$E = \\frac{Q}{4\\pi\\varepsilon_0 r^2}$".into(),
                },
                ErkannteNotiz {
                    striche: vec!["S3".into()],
                    art: GesetzteArt::Text,
                    inhalt: "gilt außen".into(),
                },
            ]
        );
    }

    #[tokio::test]
    async fn omitted_notes_are_ungelesen_only_when_tool_was_called() {
        let (_d, v) = vault();
        let notizen = vec![
            HandschriftNotiz {
                ids: vec!["S1".into()],
                png: vec![1],
            },
            HandschriftNotiz {
                ids: vec!["S2".into(), "S3".into()],
                png: vec![2],
            },
        ];

        // Model answers with text only (no tool call): nothing is marked `ungelesen`.
        let ohne_aufruf = FakeAnbieter {
            aufrufe: AtomicUsize::new(0),
            eingabe: None,
            stop: Stop::Ende,
        };
        let (r, u) = handschrift_erkennen(&ohne_aufruf, &v, "Gauß", &notizen)
            .await
            .unwrap();
        assert!(r.is_empty() && u.is_empty());

        // Truncated or refused response: nothing is marked `ungelesen`.
        for stop in [Stop::Ablehnung, Stop::Laenge] {
            let abgebrochen = FakeAnbieter {
                aufrufe: AtomicUsize::new(0),
                eingabe: Some(json!({"notizen": []})),
                stop: stop.clone(),
            };
            let (r, u) = handschrift_erkennen(&abgebrochen, &v, "Gauß", &notizen)
                .await
                .unwrap();
            assert!(r.is_empty() && u.is_empty(), "{stop:?}");
        }

        // Tool called and only note 1 recognized: note 2's strokes are `ungelesen`.
        let teilweise = FakeAnbieter::mit_werkzeug(json!({
            "notizen": [{"nr": 1, "art": "text", "inhalt": "Feld"}]
        }));
        let (r, u) = handschrift_erkennen(&teilweise, &v, "Gauß", &notizen)
            .await
            .unwrap();
        assert_eq!(r.len(), 1);
        assert_eq!(u, vec!["S2", "S3"]);
    }

    #[test]
    fn handschrift_bitte_detects_jpeg_and_webp_media_types() {
        let notizen = vec![
            HandschriftNotiz {
                ids: vec!["J".into()],
                png: vec![0xFF, 0xD8, 0xFF, 0xE0],
            },
            HandschriftNotiz {
                ids: vec!["W".into()],
                png: b"RIFF\x00\x00\x00\x00WEBPVP8 ".to_vec(),
            },
            HandschriftNotiz {
                ids: vec!["P".into()],
                png: vec![0x89, b'P', b'N', b'G'],
            },
        ];
        let bitte = handschrift_bitte("Optik", &notizen);
        let medientypen: Vec<&str> = bitte.nachrichten[0]
            .teile
            .iter()
            .filter_map(|t| match t {
                Teil::Bild { medientyp, .. } => Some(medientyp.as_str()),
                _ => None,
            })
            .collect();
        assert_eq!(medientypen, ["image/jpeg", "image/webp", "image/png"]);
    }
}

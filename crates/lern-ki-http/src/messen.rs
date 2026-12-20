//! Fast single-shot AI calls for „Messen“ (NO7 / MS1803): generating concrete domain MC
//! prerequisite questions from lesson/exercise context and evaluating Feynman explanations on
//! factual content. Prompts, tool schemas and validation live in
//! `lern_core::bretter::vorbereitung::messen`; this module only moves bytes and accounts cost.

use lern_core::bretter::vorbereitung::messen::{
    self, FeynmanPruefung, FeynmanPunkt, MessKontext, Messung, FEYNMAN_WERKZEUG, FRAGEN_WERKZEUG,
};
use lern_core::dialog::Stop;
use lern_core::Vault;

use crate::anbieter::{bezahlt, Anbieter};
use crate::gefuehrt::budget_stopp;
use crate::TutorFehler;

/// Short structured tool output: 2–3 MC questions or 2–3 Feynman verdicts.
pub const MESSEN_MAX_TOKENS: u32 = 1536;
/// Independent judge runs merged via rubric majority consensus (FL10B).
pub const FEYNMAN_KONSENS_LAEUFE: usize = 3;

/// Generates 2–3 concrete domain MC check questions for `kontext`, rejecting any meta-questions.
pub async fn messen_fragen_erzeugen<A: Anbieter>(
    anbieter: &A,
    vault: &Vault,
    kontext: &MessKontext,
) -> Result<Messung, TutorFehler> {
    if anbieter.kostet() {
        lern_core::ki::geraet(vault)?;
    }
    let bitte = messen::fragen_bitte(kontext);
    let mut warnungen = Vec::new();
    let mut still = |_: &str| {};
    let (zug, kosten_usd) = bezahlt(
        anbieter,
        vault,
        "messen_fragen",
        1,
        None,
        &bitte,
        &mut still,
        &mut warnungen,
    )
    .await
    .map_err(budget_stopp)?;
    let nichts = |meldung: String| TutorFehler::ProbeUngueltig {
        meldung,
        kosten_usd,
    };
    let eingabe = match (
        &zug.stop,
        zug.aufrufe.iter().find(|a| a.name == FRAGEN_WERKZEUG),
    ) {
        (Stop::Ablehnung, _) => return Err(nichts("Das Modell hat abgelehnt.".into())),
        (Stop::Laenge, _) => return Err(nichts("Die Antwort wurde zu lang.".into())),
        (_, Some(a)) => &a.eingabe,
        _ => return Err(nichts("Das Modell hat keine Prüffragen abgegeben.".into())),
    };
    messen::fragen_annehmen(kontext, eingabe).map_err(|e| nichts(e.to_string()))
}

/// Evaluates a Feynman explanation against the concrete domain checkpoints via up to
/// [`FEYNMAN_KONSENS_LAEUFE`] sequential calls to the fast model, merged by rubric consensus.
/// Stops early before run 3 when the first two valid runs agree on every checkpoint.
pub async fn messen_feynman_pruefen<A: Anbieter>(
    anbieter: &A,
    vault: &Vault,
    thema: &str,
    punkte: &[FeynmanPunkt],
    erklaerung: &str,
) -> Result<FeynmanPruefung, TutorFehler> {
    if anbieter.kostet() {
        lern_core::ki::geraet(vault)?;
    }
    let bitte = messen::feynman_bitte(thema, punkte, erklaerung);
    let mut warnungen = Vec::new();
    let mut still = |_: &str| {};
    let mut eingaben = Vec::with_capacity(FEYNMAN_KONSENS_LAEUFE);
    let mut kosten_usd = 0.0;
    for _ in 0..FEYNMAN_KONSENS_LAEUFE {
        let (zug, lauf_kosten) = match bezahlt(
            anbieter,
            vault,
            "messen_feynman",
            1,
            None,
            &bitte,
            &mut still,
            &mut warnungen,
        )
        .await
        {
            Ok(ok) => ok,
            Err(e) if eingaben.is_empty() => return Err(budget_stopp(e)),
            Err(_) => break,
        };
        kosten_usd += lauf_kosten;
        let nichts = |meldung: String| TutorFehler::ProbeUngueltig {
            meldung,
            kosten_usd,
        };
        let eingabe = match (
            &zug.stop,
            zug.aufrufe.iter().find(|a| a.name == FEYNMAN_WERKZEUG),
        ) {
            (Stop::Ablehnung, _) if eingaben.is_empty() => {
                return Err(nichts("Das Modell hat abgelehnt.".into()));
            }
            (Stop::Laenge, _) if eingaben.is_empty() => {
                return Err(nichts("Die Antwort wurde zu lang.".into()));
            }
            (_, Some(a)) => a.eingabe.clone(),
            _ if eingaben.is_empty() => {
                return Err(nichts("Das Modell hat keine Bewertung abgegeben.".into()));
            }
            _ => break,
        };
        if eingaben.is_empty() {
            // Fail fast before paying for further runs if the first payload is invalid.
            if let Err(e) = messen::feynman_annehmen(punkte, &eingabe) {
                return Err(nichts(e.to_string()));
            }
        }
        eingaben.push(eingabe);
        if eingaben.len() == 2 {
            if let (Ok(r1), Ok(r2)) = (
                messen::feynman_annehmen(punkte, &eingaben[0]),
                messen::feynman_annehmen(punkte, &eingaben[1]),
            ) {
                if r1
                    .punkte
                    .iter()
                    .zip(&r2.punkte)
                    .all(|(a, b)| a.stand == b.stand)
                {
                    break;
                }
            }
        }
    }
    messen::feynman_konsens(punkte, &eingaben).map_err(|e| TutorFehler::ProbeUngueltig {
        meldung: e.to_string(),
        kosten_usd,
    })
}

#[cfg(test)]
mod tests {
    use lern_core::abdeckung::AbdeckungVerweis;
    use lern_core::bretter::vorbereitung::messen::{FeynmanStand, FACH_PRAEFIX};
    use lern_core::bretter::vorbereitung::Was;
    use lern_core::dialog::{Bitte, WerkzeugAufruf, Zug};
    use serde_json::json;

    use super::*;
    use crate::HttpFehler;

    use std::collections::VecDeque;
    use std::sync::Mutex;

    struct FakeAnbieter {
        werkzeug: &'static str,
        antworten: Mutex<VecDeque<Result<Option<serde_json::Value>, HttpFehler>>>,
    }

    impl FakeAnbieter {
        fn einmal(werkzeug: &'static str, eingabe: Option<serde_json::Value>) -> Self {
            Self {
                werkzeug,
                antworten: Mutex::new(VecDeque::from([Ok(eingabe)])),
            }
        }
    }

    impl Anbieter for FakeAnbieter {
        fn modell_name(&self) -> &str {
            "claude-haiku-5-5"
        }

        fn antwort_grenze(&self) -> u32 {
            MESSEN_MAX_TOKENS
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
            assert_eq!(bitte.werkzeuge.len(), 1);
            let werkzeug_name = self.werkzeug;
            assert_eq!(bitte.werkzeuge[0].name, werkzeug_name);
            let antwort = self
                .antworten
                .lock()
                .unwrap()
                .pop_front()
                .unwrap_or(Ok(None));
            async move {
                let eingabe = antwort?;
                let aufrufe = eingabe
                    .map(|eingabe| {
                        vec![WerkzeugAufruf {
                            id: "1".into(),
                            name: werkzeug_name.into(),
                            eingabe,
                        }]
                    })
                    .unwrap_or_default();
                Ok(Zug {
                    modell: "claude-haiku-5-5".into(),
                    text: String::new(),
                    aufrufe,
                    stop: Stop::Werkzeug,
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

    fn kontext() -> MessKontext {
        MessKontext {
            was: Was::Uebung,
            thema: AbdeckungVerweis {
                id: "vorwissen".into(),
                titel: "Brewster-Winkel".into(),
            },
            titel: "Brewster-Winkel".into(),
            cortex: Some("Optik".into()),
            aufgaben_hinweis: Some("Nur Aufgabe 1".into()),
            quellen_text: "Aufgabe 1: Bestimme den Brewster-Winkel für n1=1, n2=1.5.".into(),
            knoten: Vec::new(),
        }
    }

    #[tokio::test]
    async fn generates_domain_mc_questions_and_rejects_meta_only_output() {
        let (_d, v) = vault();
        let gut = FakeAnbieter::einmal(
            FRAGEN_WERKZEUG,
            Some(json!({
                "fragen": [
                    {
                        "konzept": "Brewster-Winkel",
                        "frage": "Welcher Winkel liegt beim Brewster-Winkel zwischen reflektiertem und gebrochenem Strahl?",
                        "optionen": ["90 Grad", "45 Grad", "180 Grad"],
                        "richtig": 0,
                        "begruendung": "Am Brewster-Winkel stehen reflektierter und gebrochener Strahl senkrecht aufeinander."
                    }
                ]
            })),
        );
        let m = messen_fragen_erzeugen(&gut, &v, &kontext()).await.unwrap();
        assert_eq!(m.fragen.len(), 1);
        assert!(m.fragen[0].id.starts_with(FACH_PRAEFIX));
        assert_eq!(m.fragen[0].richtig.len(), 1);
        let r = m.fragen[0].richtig[0];
        assert_eq!(m.fragen[0].optionen[r].text, "90 Grad");

        let meta = FakeAnbieter::einmal(
            FRAGEN_WERKZEUG,
            Some(json!({
                "fragen": [
                    {
                        "konzept": "Grundlagen",
                        "frage": "Wie sicher sitzen die Grundlagen?",
                        "optionen": ["Neu für mich", "Meistens klar", "Sitzen sicher"],
                        "richtig": 2,
                        "begruendung": "Sitzen sicher."
                    }
                ]
            })),
        );
        assert!(messen_fragen_erzeugen(&meta, &v, &kontext()).await.is_err());
    }

    #[tokio::test]
    async fn evaluates_feynman_explanation_with_consensus_and_partial_failure() {
        let (_d, v) = vault();
        let punkte = vec![FeynmanPunkt {
            id: "fach:1".into(),
            frage: "Welcher Winkel liegt beim Brewster-Winkel zwischen reflektiertem und gebrochenem Strahl?".into(),
            erwartet: "90 Grad — senkrecht aufeinander, p-Polarisation verschwindet.".into(),
        }];
        let urteil = |stand: &str| {
            json!({
                "zusammenfassung": "Kern.",
                "punkte": [
                    {
                        "frage": "fach:1",
                        "stand": stand,
                        "rueckmeldung": format!("Bewertung {stand}.")
                    }
                ]
            })
        };
        let ki = FakeAnbieter {
            werkzeug: FEYNMAN_WERKZEUG,
            antworten: Mutex::new(VecDeque::from([
                Ok(Some(urteil("gekonnt"))),
                Ok(Some(urteil("fehlt"))),
                Ok(Some(urteil("gekonnt"))),
            ])),
        };
        let r = messen_feynman_pruefen(
            &ki,
            &v,
            "Brewster-Winkel",
            &punkte,
            "Strahlen stehen bei 90 Grad, keine p-Polarisation.",
        )
        .await
        .unwrap();
        assert!(r.mit_ki);
        assert_eq!(r.punkte[0].stand, FeynmanStand::Gekonnt);
        let k = r.konsens.unwrap();
        assert!((k.konfidenz - 2.0 / 3.0).abs() < 1e-12);
        assert_eq!(k.strittig, vec!["fach:1"]);

        // Second run fails after a valid first run: returns first run without fake consensus.
        let teilausfall = FakeAnbieter {
            werkzeug: FEYNMAN_WERKZEUG,
            antworten: Mutex::new(VecDeque::from([
                Ok(Some(urteil("gekonnt"))),
                Ok(None),
                Ok(Some(urteil("fehlt"))),
            ])),
        };
        let r2 = messen_feynman_pruefen(&teilausfall, &v, "Brewster-Winkel", &punkte, "90 Grad.")
            .await
            .unwrap();
        assert_eq!(r2.punkte[0].stand, FeynmanStand::Gekonnt);
        assert!(r2.konsens.is_none());
        assert_eq!(teilausfall.antworten.lock().unwrap().len(), 1);

        // Two agreeing runs stop early before paying for run 3.
        let einig = FakeAnbieter {
            werkzeug: FEYNMAN_WERKZEUG,
            antworten: Mutex::new(VecDeque::from([
                Ok(Some(urteil("gekonnt"))),
                Ok(Some(urteil("gekonnt"))),
                Ok(Some(urteil("fehlt"))),
            ])),
        };
        let r3 = messen_feynman_pruefen(&einig, &v, "Brewster-Winkel", &punkte, "90 Grad.")
            .await
            .unwrap();
        let k3 = r3.konsens.unwrap();
        assert_eq!(k3.konfidenz, 1.0);
        assert!(k3.strittig.is_empty());
        assert_eq!(einig.antworten.lock().unwrap().len(), 1);
    }
}

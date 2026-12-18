//! Ordered fallback chain across AI connections with cost protection (KF2389, #2389).
//!
//! Recognizes limit, outage, and missing-auth failures, switches to the next active connection in
//! order at most once per request (no loop), blocks paid API fallbacks when cost protection
//! forbids them, and returns a calm notice when a fallback took over.

use std::collections::HashSet;
use std::fmt;

use lern_core::dialog::{Bitte, Zug};
use lern_core::limit::{
    ausweich_grund, ist_limit, AusweichGrund, FallbackKosten, KostenschutzSperre,
};
use lern_core::verbindungen::Fallback;

use crate::{Anbieter, HttpFehler, NEU_ANMELDEN, OHNE_KEY};

/// Why a request fell back from one connection to the next.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FallbackGrund {
    Limit,
    Ausfall,
    FehlendeAuth,
}

impl FallbackGrund {
    pub fn kurz(self) -> &'static str {
        match self {
            FallbackGrund::Limit => "Limit",
            FallbackGrund::Ausfall => "Ausfall",
            FallbackGrund::FehlendeAuth => "fehlende Anmeldung",
        }
    }
}

/// Classifies an [`HttpFehler`] into a fallback reason, or `None` when switching providers would
/// not help (e.g. a malformed 400 request).
pub fn klassifiziere_http_fehler(fehler: &HttpFehler) -> Option<FallbackGrund> {
    match fehler {
        HttpFehler::ZuViele { .. } => Some(FallbackGrund::Limit),
        HttpFehler::Anfrage { status: 402, .. } => Some(FallbackGrund::Limit),
        HttpFehler::Anfrage { meldung, .. } => ist_limit(meldung).then_some(FallbackGrund::Limit),
        HttpFehler::Server { .. }
        | HttpFehler::KeineVerbindung(_)
        | HttpFehler::Netz(_)
        | HttpFehler::Stream { .. } => Some(FallbackGrund::Ausfall),
        HttpFehler::Unberechtigt => Some(FallbackGrund::FehlendeAuth),
        HttpFehler::Api { typ, meldung, .. } => {
            match ausweich_grund(typ).or_else(|| ausweich_grund(meldung)) {
                Some(AusweichGrund::Limit) => Some(FallbackGrund::Limit),
                Some(AusweichGrund::Ausfall) => Some(FallbackGrund::Ausfall),
                None => None,
            }
        }
        HttpFehler::Motor(m) => {
            if let Some(g) = ausweich_grund(m) {
                return Some(match g {
                    AusweichGrund::Limit => FallbackGrund::Limit,
                    AusweichGrund::Ausfall => FallbackGrund::Ausfall,
                });
            }
            if m == OHNE_KEY
                || m == NEU_ANMELDEN
                || m.contains("nicht angemeldet")
                || m.contains("nicht zu finden")
            {
                return Some(FallbackGrund::FehlendeAuth);
            }
            None
        }
        HttpFehler::Einrichtung(_) => None,
    }
}

/// Checks whether cost protection allows switching to a paid per-call API connection.
pub fn pruefe_kostenschutz(
    schutz: &Fallback,
    kosten: FallbackKosten,
) -> Result<(), KostenschutzSperre> {
    if !schutz.kostenpflichtig_erlauben {
        return Err(KostenschutzSperre::Deaktiviert);
    }
    if let Some(max) = schutz.max_tages_usd {
        if kosten.heute_usd >= max {
            return Err(KostenschutzSperre::TageslimitErreicht);
        }
    }
    if let Some(max) = schutz.max_monats_usd {
        if kosten.monat_usd >= max {
            return Err(KostenschutzSperre::MonatslimitErreicht);
        }
    }
    Ok(())
}

/// One entry in the ordered fallback chain.
pub struct FallbackEintrag<A> {
    pub id: String,
    pub name: String,
    pub kostet: bool,
    pub anbieter: A,
}

/// Calm status notice emitted when a fallback connection answered instead of the primary one.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FallbackHinweis {
    pub von_id: String,
    pub von_name: String,
    pub auf_id: String,
    pub auf_name: String,
    pub grund: FallbackGrund,
}

impl FallbackHinweis {
    pub fn meldung(&self) -> String {
        format!(
            "Ausgewichen auf {} wegen {} ({}).",
            self.auf_name,
            self.grund.kurz(),
            self.von_name
        )
    }
}

/// One failed attempt recorded in [`FallbackFehler`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FallbackVersuch {
    pub id: String,
    pub name: String,
    pub fehler: String,
}

/// Result of [`sende_mit_fallback`]: the answer, which connection answered, and an optional notice.
#[derive(Debug, Clone, PartialEq)]
pub struct FallbackErgebnis {
    pub zug: Zug,
    pub verbindung_id: String,
    pub hinweis: Option<FallbackHinweis>,
}

/// Returned when all eligible connections failed or were blocked by cost protection.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FallbackFehler {
    pub versuche: Vec<FallbackVersuch>,
    pub kostenschutz: Option<KostenschutzSperre>,
}

impl fmt::Display for FallbackFehler {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        if self.versuche.is_empty() {
            return write!(f, "Keine KI-Verbindung konfiguriert.");
        }
        if self.versuche.len() == 1 && self.kostenschutz.is_none() {
            return write!(f, "{}", self.versuche[0].fehler);
        }
        write!(f, "Alle KI-Verbindungen sind fehlgeschlagen: ")?;
        for (i, v) in self.versuche.iter().enumerate() {
            if i > 0 {
                write!(f, "; ")?;
            }
            write!(f, "{} ({})", v.name, v.fehler)?;
        }
        write!(f, ".")?;
        if let Some(sperre) = self.kostenschutz {
            write!(f, " {}", sperre.meldung())?;
        }
        Ok(())
    }
}

impl std::error::Error for FallbackFehler {}

/// Sends `bitte` through `kette` in order, trying each connection ID at most once.
///
/// The first entry is the primary connection and runs directly. Any subsequent entry with
/// `kostet == true` is checked against `schutz` and `kosten`; if blocked, it is skipped while
/// continuing to search for a non-paid entry further down the chain.
pub async fn sende_mit_fallback<A: Anbieter>(
    kette: &[FallbackEintrag<A>],
    schutz: &Fallback,
    kosten: FallbackKosten,
    bitte: &Bitte,
    text: &mut (dyn FnMut(&str) + Send),
) -> Result<FallbackErgebnis, FallbackFehler> {
    let mut versucht: HashSet<&str> = HashSet::new();
    let mut versuche: Vec<FallbackVersuch> = Vec::new();
    let mut kostenschutz: Option<KostenschutzSperre> = None;
    let mut primaer: Option<(&str, &str, FallbackGrund)> = None;

    for (idx, eintrag) in kette.iter().enumerate() {
        if !versucht.insert(eintrag.id.as_str()) {
            continue;
        }
        if idx > 0 && eintrag.kostet {
            if let Err(sperre) = pruefe_kostenschutz(schutz, kosten) {
                kostenschutz = kostenschutz.or(Some(sperre));
                continue;
            }
        }
        match eintrag.anbieter.sende_bitte(bitte, text).await {
            Ok(zug) => {
                let hinweis = primaer.map(|(von_id, von_name, grund)| FallbackHinweis {
                    von_id: von_id.to_string(),
                    von_name: von_name.to_string(),
                    auf_id: eintrag.id.clone(),
                    auf_name: eintrag.name.clone(),
                    grund,
                });
                return Ok(FallbackErgebnis {
                    zug,
                    verbindung_id: eintrag.id.clone(),
                    hinweis,
                });
            }
            Err(fehler) => {
                let grund = klassifiziere_http_fehler(&fehler);
                versuche.push(FallbackVersuch {
                    id: eintrag.id.clone(),
                    name: eintrag.name.clone(),
                    fehler: fehler.to_string(),
                });
                let Some(g) = grund else {
                    return Err(FallbackFehler {
                        versuche,
                        kostenschutz,
                    });
                };
                if primaer.is_none() {
                    primaer = Some((eintrag.id.as_str(), eintrag.name.as_str(), g));
                }
            }
        }
    }

    Err(FallbackFehler {
        versuche,
        kostenschutz,
    })
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    use lern_core::dialog::{Nachricht, Stop, Wahl};
    use lern_core::ki::Verbrauch;

    use super::*;

    struct MockAnbieter {
        antwort: Result<String, HttpFehler>,
        aufrufe: Arc<AtomicUsize>,
    }

    impl MockAnbieter {
        fn ok(text: &str) -> (Self, Arc<AtomicUsize>) {
            let aufrufe = Arc::new(AtomicUsize::new(0));
            (
                MockAnbieter {
                    antwort: Ok(text.to_string()),
                    aufrufe: Arc::clone(&aufrufe),
                },
                aufrufe,
            )
        }

        fn err(fehler: HttpFehler) -> (Self, Arc<AtomicUsize>) {
            let aufrufe = Arc::new(AtomicUsize::new(0));
            (
                MockAnbieter {
                    antwort: Err(fehler),
                    aufrufe: Arc::clone(&aufrufe),
                },
                aufrufe,
            )
        }
    }

    impl Anbieter for MockAnbieter {
        fn modell_name(&self) -> &str {
            "mock"
        }

        fn antwort_grenze(&self) -> u32 {
            256
        }

        fn schaetze_bitte(&self, _bitte: &Bitte) -> u64 {
            10
        }

        async fn sende_bitte(
            &self,
            _bitte: &Bitte,
            text: &mut (dyn FnMut(&str) + Send),
        ) -> Result<Zug, HttpFehler> {
            self.aufrufe.fetch_add(1, Ordering::SeqCst);
            match &self.antwort {
                Ok(t) => {
                    text(t);
                    Ok(Zug {
                        modell: "mock".into(),
                        text: t.clone(),
                        aufrufe: Vec::new(),
                        stop: Stop::Ende,
                        verbrauch: Verbrauch::default(),
                        roh: None,
                    })
                }
                Err(e) => Err(e.clone()),
            }
        }
    }

    fn beispiel_bitte() -> Bitte {
        Bitte {
            system: "s".into(),
            nachrichten: vec![Nachricht::nutzer("Hallo")],
            werkzeuge: Vec::new(),
            wahl: Wahl::Keine,
        }
    }

    #[tokio::test]
    async fn fallback_on_429_5xx_and_timeout() {
        for (fehler, erwarteter_grund) in [
            (
                HttpFehler::ZuViele { retry_after: None },
                FallbackGrund::Limit,
            ),
            (
                HttpFehler::Anfrage {
                    status: 402,
                    meldung: "Payment Required".into(),
                },
                FallbackGrund::Limit,
            ),
            (HttpFehler::Server { status: 503 }, FallbackGrund::Ausfall),
            (HttpFehler::Server { status: 500 }, FallbackGrund::Ausfall),
            (
                HttpFehler::Netz("operation timed out".into()),
                FallbackGrund::Ausfall,
            ),
            (HttpFehler::Unberechtigt, FallbackGrund::FehlendeAuth),
        ] {
            let (a1, c1) = MockAnbieter::err(fehler);
            let (a2, c2) = MockAnbieter::ok("Antwort vom Ersatz");
            let kette = vec![
                FallbackEintrag {
                    id: "abo1".into(),
                    name: "Claude-Abo".into(),
                    kostet: false,
                    anbieter: a1,
                },
                FallbackEintrag {
                    id: "abo2".into(),
                    name: "ChatGPT-Abo".into(),
                    kostet: false,
                    anbieter: a2,
                },
            ];
            let res = sende_mit_fallback(
                &kette,
                &Fallback::default(),
                FallbackKosten::default(),
                &beispiel_bitte(),
                &mut |_| {},
            )
            .await
            .unwrap();
            assert_eq!(res.verbindung_id, "abo2");
            assert_eq!(res.zug.text, "Antwort vom Ersatz");
            assert_eq!(c1.load(Ordering::SeqCst), 1);
            assert_eq!(c2.load(Ordering::SeqCst), 1);
            let hinweis = res.hinweis.unwrap();
            assert_eq!(hinweis.grund, erwarteter_grund);
            assert!(hinweis.meldung().contains("Ausgewichen auf ChatGPT-Abo"));
        }
    }

    #[tokio::test]
    async fn cost_protection_blocks_paid_fallback_when_disabled_or_limit_reached() {
        let (a1, _) = MockAnbieter::err(HttpFehler::ZuViele { retry_after: None });
        let (api, c_api) = MockAnbieter::ok("Teure Antwort");
        let kette = vec![
            FallbackEintrag {
                id: "abo".into(),
                name: "Claude-Abo".into(),
                kostet: false,
                anbieter: a1,
            },
            FallbackEintrag {
                id: "api".into(),
                name: "API-Schlüssel".into(),
                kostet: true,
                anbieter: api,
            },
        ];

        // Default: paid fallback disabled -> blocked, API never called.
        let err = sende_mit_fallback(
            &kette,
            &Fallback::default(),
            FallbackKosten::default(),
            &beispiel_bitte(),
            &mut |_| {},
        )
        .await
        .unwrap_err();
        assert_eq!(err.kostenschutz, Some(KostenschutzSperre::Deaktiviert));
        assert_eq!(c_api.load(Ordering::SeqCst), 0);
        assert!(err.to_string().contains("Kostenschutz"));

        // Enabled, but daily limit reached -> blocked.
        let schutz = Fallback {
            kostenpflichtig_erlauben: true,
            max_tages_usd: Some(2.0),
            max_monats_usd: Some(20.0),
            ..Fallback::default()
        };
        let err_tag = sende_mit_fallback(
            &kette,
            &schutz,
            FallbackKosten {
                heute_usd: 2.0,
                monat_usd: 5.0,
            },
            &beispiel_bitte(),
            &mut |_| {},
        )
        .await
        .unwrap_err();
        assert_eq!(
            err_tag.kostenschutz,
            Some(KostenschutzSperre::TageslimitErreicht)
        );
        assert_eq!(c_api.load(Ordering::SeqCst), 0);

        // Enabled, but monthly limit reached -> blocked.
        let err_monat = sende_mit_fallback(
            &kette,
            &schutz,
            FallbackKosten {
                heute_usd: 0.5,
                monat_usd: 20.0,
            },
            &beispiel_bitte(),
            &mut |_| {},
        )
        .await
        .unwrap_err();
        assert_eq!(
            err_monat.kostenschutz,
            Some(KostenschutzSperre::MonatslimitErreicht)
        );
        assert_eq!(c_api.load(Ordering::SeqCst), 0);

        // Enabled and under both limits -> succeeds.
        let ok = sende_mit_fallback(
            &kette,
            &schutz,
            FallbackKosten {
                heute_usd: 0.5,
                monat_usd: 5.0,
            },
            &beispiel_bitte(),
            &mut |_| {},
        )
        .await
        .unwrap();
        assert_eq!(ok.verbindung_id, "api");
        assert_eq!(c_api.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn no_loop_when_all_entries_fail_or_duplicate_ids_exist() {
        let (a1, c1) = MockAnbieter::err(HttpFehler::ZuViele { retry_after: None });
        let (a2, c2) = MockAnbieter::err(HttpFehler::Server { status: 503 });
        let (dup, c_dup) = MockAnbieter::ok("Darf nicht doppelt laufen");
        let kette = vec![
            FallbackEintrag {
                id: "abo1".into(),
                name: "Claude-Abo".into(),
                kostet: false,
                anbieter: a1,
            },
            FallbackEintrag {
                id: "abo2".into(),
                name: "ChatGPT-Abo".into(),
                kostet: false,
                anbieter: a2,
            },
            FallbackEintrag {
                id: "abo1".into(),
                name: "Claude-Abo".into(),
                kostet: false,
                anbieter: dup,
            },
        ];
        let err = sende_mit_fallback(
            &kette,
            &Fallback::default(),
            FallbackKosten::default(),
            &beispiel_bitte(),
            &mut |_| {},
        )
        .await
        .unwrap_err();
        assert_eq!(c1.load(Ordering::SeqCst), 1);
        assert_eq!(c2.load(Ordering::SeqCst), 1);
        assert_eq!(c_dup.load(Ordering::SeqCst), 0);
        assert_eq!(err.versuche.len(), 2);
        let msg = err.to_string();
        assert!(msg.contains("Claude-Abo") && msg.contains("ChatGPT-Abo"));
    }
}

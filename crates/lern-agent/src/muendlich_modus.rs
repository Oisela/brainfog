//! Deterministic oral-exam examiner state machine and phase-specific system-prompt builder (#2662).
//!
//! Enforces the phase flow `Bereit -> Frage -> Nachbohren { runde: 1..=2 } -> Bewertet` with an
//! immutable `keine_hilfe: true` exam guard and produces a `ThemenErgebnis` that maps cleanly to
//! [`lern_core::pruefung_muendlich::ThemaBewertung`].

use lern_core::pruefung_muendlich::{MuendlichStand, ThemaBewertung};
use serde::{Deserialize, Serialize};

/// Maximum number of follow-up rounds per topic before rating is required.
pub const MAX_NACHBOHR_RUNDEN: u8 = 2;

/// Heading of the deterministic oral-exam system-prompt section.
pub const MUENDLICH_KOPF: &str = "# Mündlicher Prüfungsmodus";

/// Deterministic phases of one oral-exam topic cycle.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "phase", rename_all = "snake_case")]
pub enum PruefPhase {
    Bereit,
    Frage,
    Nachbohren { runde: u8 },
    Bewertet,
}

/// Binary examiner rating for one oral-exam topic.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PruefUrteil {
    Sitzt,
    Unsicher,
}

impl PruefUrteil {
    /// Maps the examiner verdict to the core protocol status.
    pub fn als_muendlich_stand(self) -> MuendlichStand {
        match self {
            Self::Sitzt => MuendlichStand::Sitzt,
            Self::Unsicher => MuendlichStand::Wacklig,
        }
    }

    fn label(self) -> &'static str {
        match self {
            Self::Sitzt => "sitzt",
            Self::Unsicher => "unsicher",
        }
    }
}

impl From<PruefUrteil> for MuendlichStand {
    fn from(urteil: PruefUrteil) -> Self {
        urteil.als_muendlich_stand()
    }
}

/// Completed outcome for a single oral-exam topic.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ThemenErgebnis {
    pub thema: String,
    pub urteil: PruefUrteil,
    pub nachbohr_runden: u8,
    pub begruendung: String,
}

impl ThemenErgebnis {
    /// Converts this topic outcome into a core [`ThemaBewertung`] for session-log persistence.
    pub fn als_thema_bewertung(&self) -> ThemaBewertung {
        ThemaBewertung {
            thema: self.thema.clone(),
            stand: self.urteil.als_muendlich_stand(),
            grund: self.begruendung.clone(),
            muster_antwort: None,
        }
    }
}

/// Errors returned on invalid oral-exam state transitions or empty inputs.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum MuendlichFehler {
    #[error("Das Thema darf nicht leer sein.")]
    LeeresThema,
    #[error("Die Begründung darf nicht leer sein.")]
    LeereBegruendung,
    #[error("Übergang „{aktion}“ ist in Phase „{phase:?}“ nicht erlaubt.")]
    UngueltigerUebergang {
        phase: PruefPhase,
        aktion: &'static str,
    },
    #[error("Maximale Anzahl an Nachbohr-Runden ({max}) ist bereits erreicht.")]
    MaxNachbohrenErreicht { max: u8 },
}

impl MuendlichFehler {
    pub fn code(&self) -> &'static str {
        match self {
            MuendlichFehler::LeeresThema => "MUENDLICH_LEERES_THEMA",
            MuendlichFehler::LeereBegruendung => "MUENDLICH_LEERE_BEGRUENDUNG",
            MuendlichFehler::UngueltigerUebergang { .. } => "MUENDLICH_UNGUELTIGER_UEBERGANG",
            MuendlichFehler::MaxNachbohrenErreicht { .. } => "MUENDLICH_MAX_NACHBOHREN_ERREICHT",
        }
    }

    pub fn meldung(&self, sprache: &str) -> String {
        if !crate::ist_englisch(sprache) {
            return self.to_string();
        }
        match self {
            MuendlichFehler::LeeresThema => "The topic must not be empty.".into(),
            MuendlichFehler::LeereBegruendung => "The justification must not be empty.".into(),
            MuendlichFehler::UngueltigerUebergang { phase, aktion } => {
                format!("Transition \"{aktion}\" is not allowed in phase \"{phase:?}\".")
            }
            MuendlichFehler::MaxNachbohrenErreicht { max } => {
                format!("Maximum number of follow-up rounds ({max}) has already been reached.")
            }
        }
    }
}

/// Deterministic examiner state machine for one topic in oral-exam mode.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct MuendlichModus {
    phase: PruefPhase,
    /// Always `true` in exam mode: no hints, no intermediate steps, no solution spoilers.
    keine_hilfe: bool,
    thema: Option<String>,
    nachbohr_runden: u8,
    ergebnis: Option<ThemenErgebnis>,
}

impl Default for MuendlichModus {
    fn default() -> Self {
        Self::neu()
    }
}

impl MuendlichModus {
    /// Creates a fresh examiner state machine in [`PruefPhase::Bereit`] with `keine_hilfe = true`.
    pub fn neu() -> Self {
        Self {
            phase: PruefPhase::Bereit,
            keine_hilfe: true,
            thema: None,
            nachbohr_runden: 0,
            ergebnis: None,
        }
    }

    pub fn phase(&self) -> PruefPhase {
        self.phase
    }

    /// Strict no-help flag; always `true` in oral-exam mode.
    pub fn keine_hilfe(&self) -> bool {
        self.keine_hilfe
    }

    pub fn thema(&self) -> Option<&str> {
        self.thema.as_deref()
    }

    pub fn nachbohr_runden(&self) -> u8 {
        self.nachbohr_runden
    }

    pub fn ergebnis(&self) -> Option<&ThemenErgebnis> {
        self.ergebnis.as_ref()
    }

    /// Starts a topic by transitioning `Bereit -> Frage`.
    pub fn frage_stellen(
        &mut self,
        thema: impl Into<String>,
    ) -> Result<PruefPhase, MuendlichFehler> {
        if self.phase != PruefPhase::Bereit {
            return Err(MuendlichFehler::UngueltigerUebergang {
                phase: self.phase,
                aktion: "frage_stellen",
            });
        }
        let thema = thema.into();
        let bereinigt = thema.trim();
        if bereinigt.is_empty() {
            return Err(MuendlichFehler::LeeresThema);
        }
        self.thema = Some(bereinigt.to_string());
        self.nachbohr_runden = 0;
        self.ergebnis = None;
        self.phase = PruefPhase::Frage;
        Ok(self.phase)
    }

    /// Advances to the next follow-up round (`Frage -> Nachbohren { runde: 1 } -> Nachbohren { runde: 2 }`).
    pub fn nachbohren(&mut self) -> Result<PruefPhase, MuendlichFehler> {
        let naechste = match self.phase {
            PruefPhase::Frage => 1,
            PruefPhase::Nachbohren { runde } if runde < MAX_NACHBOHR_RUNDEN => runde + 1,
            PruefPhase::Nachbohren { .. } => {
                return Err(MuendlichFehler::MaxNachbohrenErreicht {
                    max: MAX_NACHBOHR_RUNDEN,
                });
            }
            PruefPhase::Bereit | PruefPhase::Bewertet => {
                return Err(MuendlichFehler::UngueltigerUebergang {
                    phase: self.phase,
                    aktion: "nachbohren",
                });
            }
        };
        self.nachbohr_runden = naechste;
        self.phase = PruefPhase::Nachbohren { runde: naechste };
        Ok(self.phase)
    }

    /// Closes the current topic (`Frage | Nachbohren -> Bewertet`) and returns its outcome.
    pub fn bewerten(
        &mut self,
        urteil: PruefUrteil,
        begruendung: impl Into<String>,
    ) -> Result<ThemenErgebnis, MuendlichFehler> {
        if !matches!(
            self.phase,
            PruefPhase::Frage | PruefPhase::Nachbohren { .. }
        ) {
            return Err(MuendlichFehler::UngueltigerUebergang {
                phase: self.phase,
                aktion: "bewerten",
            });
        }
        let begruendung = begruendung.into();
        let bereinigt = begruendung.trim();
        if bereinigt.is_empty() {
            return Err(MuendlichFehler::LeereBegruendung);
        }
        let thema = self.thema.clone().ok_or(MuendlichFehler::LeeresThema)?;
        let ergebnis = ThemenErgebnis {
            thema,
            urteil,
            nachbohr_runden: self.nachbohr_runden,
            begruendung: bereinigt.to_string(),
        };
        self.phase = PruefPhase::Bewertet;
        self.ergebnis = Some(ergebnis.clone());
        Ok(ergebnis)
    }

    /// Reconstructs the deterministic examiner phase from completed user turns in a topic.
    ///
    /// `0` -> `Frage`, `1..=MAX_NACHBOHR_RUNDEN` -> `Nachbohren { runde }`,
    /// `> MAX_NACHBOHR_RUNDEN` -> `Bewertet` (forces rating without another follow-up).
    pub fn aus_verlauf(thema: &str, nutzer_runden: usize) -> Self {
        let mut modus = Self::neu();
        if modus.frage_stellen(thema).is_err() {
            // Keep phase progression deterministic even if no topic title was supplied.
            modus.phase = PruefPhase::Frage;
        }
        let schritte = nutzer_runden.min(usize::from(MAX_NACHBOHR_RUNDEN));
        for _ in 0..schritte {
            let _ = modus.nachbohren();
        }
        if nutzer_runden > usize::from(MAX_NACHBOHR_RUNDEN) {
            modus.phase = PruefPhase::Bewertet;
        }
        modus
    }

    /// Resets the state machine back to [`PruefPhase::Bereit`] for the next topic.
    pub fn zuruecksetzen(&mut self) {
        self.phase = PruefPhase::Bereit;
        self.keine_hilfe = true;
        self.thema = None;
        self.nachbohr_runden = 0;
        self.ergebnis = None;
    }

    /// Builds the deterministic German examiner prompt block for the current phase.
    pub fn system_prompt_baustein(&self) -> String {
        let mut zeilen = vec![
            MUENDLICH_KOPF.to_string(),
            format!(
                "Modus: Mündliche Prüfung (keine_hilfe={}). Strikte Regel: Keine Lösungshilfe, \
                 keine Tipps, keine Zwischenschritte und keine Musterlösung (No-Spoiler).",
                self.keine_hilfe
            ),
        ];

        if let Some(thema) = &self.thema {
            zeilen.push(format!("Aktuelles Thema: {thema}"));
        }

        let phase_anweisung = match self.phase {
            PruefPhase::Bereit => {
                "Phase: Bereit. Warte auf das nächste Thema. Stelle noch keine Prüfungsfrage \
                 und gib keine fachlichen Hinweise."
                    .to_string()
            }
            PruefPhase::Frage => {
                "Phase: Frage. Stelle genau eine klare, offene Prüfungsfrage zum aktuellen Thema. \
                 Gib strikt keine Lösungshilfe, keine Andeutungen und keine Teilantwort."
                    .to_string()
            }
            PruefPhase::Nachbohren { runde } => {
                let abschluss = if runde >= MAX_NACHBOHR_RUNDEN {
                    " Dies ist die letzte Nachbohr-Runde vor der Bewertung."
                } else {
                    ""
                };
                format!(
                    "Phase: Nachbohren (Runde {runde} von {MAX_NACHBOHR_RUNDEN}). Stelle genau \
                     eine gezielte Nachfrage zu einem Detail, Grenzfall, einer Voraussetzung \
                     oder einem Gegenbeispiel aus der vorherigen Antwort. Gib strikt keine \
                     Lösungshilfe und löse nicht auf.{abschluss}"
                )
            }
            PruefPhase::Bewertet => {
                let stand = self
                    .ergebnis
                    .as_ref()
                    .map(|e| format!(" Stand: {} ({}).", e.urteil.label(), e.begruendung))
                    .unwrap_or_else(|| {
                        " Stelle keine weitere Nachfrage mehr, sondern bewerte jetzt verbindlich \
                         (sitzt/unsicher) mit kurzer Begründung."
                            .to_string()
                    });
                format!(
                    "Phase: Bewertet. Fasse das Ergebnis knapp in 1 bis 2 Sätzen zusammen und \
                     schließe das Thema ab, bevor das nächste Thema startet.{stand}"
                )
            }
        };

        zeilen.push(phase_anweisung);
        zeilen.join("\n")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn initial_state_is_bereit_with_keine_hilfe_true() {
        let modus = MuendlichModus::neu();
        assert_eq!(modus.phase(), PruefPhase::Bereit);
        assert!(modus.keine_hilfe());
        assert_eq!(modus.thema(), None);
        assert_eq!(modus.nachbohr_runden(), 0);
        assert_eq!(modus.ergebnis(), None);
    }

    #[test]
    fn valid_full_cycle_with_two_followups_and_sitzt() {
        let mut modus = MuendlichModus::neu();

        assert_eq!(
            modus.frage_stellen("  Wellenpaket  ").unwrap(),
            PruefPhase::Frage
        );
        assert_eq!(modus.thema(), Some("Wellenpaket"));
        assert!(modus.keine_hilfe());

        assert_eq!(
            modus.nachbohren().unwrap(),
            PruefPhase::Nachbohren { runde: 1 }
        );
        assert_eq!(modus.nachbohr_runden(), 1);

        assert_eq!(
            modus.nachbohren().unwrap(),
            PruefPhase::Nachbohren { runde: 2 }
        );
        assert_eq!(modus.nachbohr_runden(), 2);

        let erg = modus
            .bewerten(PruefUrteil::Sitzt, "Dispersion und Grenzfall klar erklärt.")
            .unwrap();
        assert_eq!(modus.phase(), PruefPhase::Bewertet);
        assert_eq!(
            erg,
            ThemenErgebnis {
                thema: "Wellenpaket".into(),
                urteil: PruefUrteil::Sitzt,
                nachbohr_runden: 2,
                begruendung: "Dispersion und Grenzfall klar erklärt.".into(),
            }
        );
        assert_eq!(modus.ergebnis(), Some(&erg));

        let kern_bewertung = erg.als_thema_bewertung();
        assert_eq!(kern_bewertung.thema, "Wellenpaket");
        assert_eq!(kern_bewertung.stand, MuendlichStand::Sitzt);
        assert_eq!(
            kern_bewertung.grund,
            "Dispersion und Grenzfall klar erklärt."
        );
        assert_eq!(kern_bewertung.muster_antwort, None);
    }

    #[test]
    fn direct_rating_from_frage_without_followups_supports_unsicher() {
        let mut modus = MuendlichModus::neu();
        modus.frage_stellen("Tunneleffekt").unwrap();

        let erg = modus
            .bewerten(PruefUrteil::Unsicher, "WKB-Exponent nicht herleitbar.")
            .unwrap();
        assert_eq!(modus.phase(), PruefPhase::Bewertet);
        assert_eq!(erg.urteil, PruefUrteil::Unsicher);
        assert_eq!(erg.nachbohr_runden, 0);
        assert_eq!(MuendlichStand::from(erg.urteil), MuendlichStand::Wacklig);
    }

    #[test]
    fn third_followup_is_rejected_with_max_limit_error() {
        let mut modus = MuendlichModus::neu();
        modus.frage_stellen("Maxwell-Gleichungen").unwrap();
        modus.nachbohren().unwrap();
        modus.nachbohren().unwrap();

        let err = modus.nachbohren().unwrap_err();
        assert_eq!(
            err,
            MuendlichFehler::MaxNachbohrenErreicht {
                max: MAX_NACHBOHR_RUNDEN
            }
        );
        assert_eq!(modus.phase(), PruefPhase::Nachbohren { runde: 2 });
        assert_eq!(modus.nachbohr_runden(), 2);
    }

    #[test]
    fn invalid_transitions_and_empty_inputs_are_rejected() {
        let mut modus = MuendlichModus::neu();

        // Empty topic in Bereit
        assert_eq!(
            modus.frage_stellen("   "),
            Err(MuendlichFehler::LeeresThema)
        );
        assert_eq!(modus.phase(), PruefPhase::Bereit);

        // Nachbohren and Bewerten are illegal in Bereit
        assert_eq!(
            modus.nachbohren(),
            Err(MuendlichFehler::UngueltigerUebergang {
                phase: PruefPhase::Bereit,
                aktion: "nachbohren",
            })
        );
        assert_eq!(
            modus.bewerten(PruefUrteil::Sitzt, "zu früh"),
            Err(MuendlichFehler::UngueltigerUebergang {
                phase: PruefPhase::Bereit,
                aktion: "bewerten",
            })
        );

        // In Frage: second frage_stellen is illegal; empty begruendung is rejected
        modus.frage_stellen("Entropie").unwrap();
        assert_eq!(
            modus.frage_stellen("Zweites Thema"),
            Err(MuendlichFehler::UngueltigerUebergang {
                phase: PruefPhase::Frage,
                aktion: "frage_stellen",
            })
        );
        assert_eq!(
            modus.bewerten(PruefUrteil::Unsicher, "  "),
            Err(MuendlichFehler::LeereBegruendung)
        );
        assert_eq!(modus.phase(), PruefPhase::Frage);

        // In Nachbohren: frage_stellen is illegal
        modus.nachbohren().unwrap();
        assert_eq!(
            modus.frage_stellen("Anderes Thema"),
            Err(MuendlichFehler::UngueltigerUebergang {
                phase: PruefPhase::Nachbohren { runde: 1 },
                aktion: "frage_stellen",
            })
        );

        // In Bewertet: frage_stellen, nachbohren, and bewerten are all illegal until reset
        modus
            .bewerten(PruefUrteil::Sitzt, "Zweiter Hauptsatz sicher.")
            .unwrap();
        assert_eq!(
            modus.frage_stellen("Neues Thema"),
            Err(MuendlichFehler::UngueltigerUebergang {
                phase: PruefPhase::Bewertet,
                aktion: "frage_stellen",
            })
        );
        assert_eq!(
            modus.nachbohren(),
            Err(MuendlichFehler::UngueltigerUebergang {
                phase: PruefPhase::Bewertet,
                aktion: "nachbohren",
            })
        );
        assert_eq!(
            modus.bewerten(PruefUrteil::Unsicher, "Doppelt"),
            Err(MuendlichFehler::UngueltigerUebergang {
                phase: PruefPhase::Bewertet,
                aktion: "bewerten",
            })
        );
    }

    #[test]
    fn reset_allows_clean_topic_switch_and_keeps_keine_hilfe() {
        let mut modus = MuendlichModus::neu();
        modus.frage_stellen("Thema 1").unwrap();
        modus.nachbohren().unwrap();
        modus
            .bewerten(PruefUrteil::Unsicher, "Lücke bei Herleitung.")
            .unwrap();

        modus.zuruecksetzen();
        assert_eq!(modus.phase(), PruefPhase::Bereit);
        assert!(modus.keine_hilfe());
        assert_eq!(modus.thema(), None);
        assert_eq!(modus.nachbohr_runden(), 0);
        assert_eq!(modus.ergebnis(), None);

        assert_eq!(modus.frage_stellen("Thema 2").unwrap(), PruefPhase::Frage);
        assert_eq!(modus.thema(), Some("Thema 2"));
        assert_eq!(modus.nachbohr_runden(), 0);
    }

    #[test]
    fn system_prompt_baustein_is_deterministic_and_covers_all_phases() {
        let mut modus = MuendlichModus::neu();

        let p_bereit = modus.system_prompt_baustein();
        assert_eq!(p_bereit, modus.system_prompt_baustein());
        assert!(p_bereit.starts_with(MUENDLICH_KOPF));
        assert!(p_bereit.contains("keine_hilfe=true"));
        assert!(p_bereit.contains("No-Spoiler"));
        assert!(p_bereit.contains("Phase: Bereit"));

        modus.frage_stellen("Harmonischer Oszillator").unwrap();
        let p_frage = modus.system_prompt_baustein();
        assert!(p_frage.contains("Aktuelles Thema: Harmonischer Oszillator"));
        assert!(p_frage.contains("Phase: Frage"));
        assert!(p_frage.contains("genau eine klare, offene Prüfungsfrage"));
        assert!(p_frage.contains("keine Lösungshilfe"));

        modus.nachbohren().unwrap();
        let p_nach1 = modus.system_prompt_baustein();
        assert!(p_nach1.contains("Phase: Nachbohren (Runde 1 von 2)"));
        assert!(p_nach1.contains("gezielte Nachfrage"));
        assert!(!p_nach1.contains("letzte Nachbohr-Runde"));

        modus.nachbohren().unwrap();
        let p_nach2 = modus.system_prompt_baustein();
        assert!(p_nach2.contains("Phase: Nachbohren (Runde 2 von 2)"));
        assert!(p_nach2.contains("letzte Nachbohr-Runde"));

        modus
            .bewerten(PruefUrteil::Sitzt, "Leiteroperatoren souverän genutzt.")
            .unwrap();
        let p_bewertet = modus.system_prompt_baustein();
        assert!(p_bewertet.contains("Phase: Bewertet"));
        assert!(p_bewertet.contains("knapp in 1 bis 2 Sätzen"));
        assert!(p_bewertet.contains("Stand: sitzt (Leiteroperatoren souverän genutzt.)"));
    }

    #[test]
    fn muendlich_error_codes_and_localized_messages() {
        let faelle = [
            MuendlichFehler::LeeresThema,
            MuendlichFehler::LeereBegruendung,
            MuendlichFehler::UngueltigerUebergang {
                phase: PruefPhase::Bereit,
                aktion: "bewerten",
            },
            MuendlichFehler::MaxNachbohrenErreicht { max: 2 },
        ];
        let mut codes = std::collections::BTreeSet::new();
        for f in &faelle {
            let c = f.code();
            assert!(
                !c.is_empty()
                    && c.chars()
                        .all(|ch| ch.is_ascii_uppercase() || ch.is_ascii_digit() || ch == '_')
            );
            assert!(codes.insert(c), "duplicate code: {c}");
            let de = f.meldung("de");
            let en = f.meldung("en");
            assert!(!de.is_empty() && !en.is_empty());
            assert!(
                !en.chars()
                    .any(|ch| matches!(ch, 'ä' | 'ö' | 'ü' | 'Ä' | 'Ö' | 'Ü' | 'ß')),
                "umlaut in EN for {c}: {en}"
            );
        }
        assert_eq!(
            MuendlichFehler::LeeresThema.code(),
            "MUENDLICH_LEERES_THEMA"
        );
    }

    #[test]
    fn aus_verlauf_maps_user_rounds_to_deterministic_phases() {
        let m0 = MuendlichModus::aus_verlauf("  Entropie  ", 0);
        assert_eq!(m0.phase(), PruefPhase::Frage);
        assert_eq!(m0.thema(), Some("Entropie"));
        assert_eq!(m0.nachbohr_runden(), 0);
        assert!(m0.keine_hilfe());
        let p0 = m0.system_prompt_baustein();
        assert!(p0.starts_with(MUENDLICH_KOPF));
        assert!(p0.contains("keine_hilfe=true"));
        assert!(p0.contains("Phase: Frage."));

        let m1 = MuendlichModus::aus_verlauf("Entropie", 1);
        assert_eq!(m1.phase(), PruefPhase::Nachbohren { runde: 1 });
        assert_eq!(m1.nachbohr_runden(), 1);
        assert!(m1.keine_hilfe());
        let p1 = m1.system_prompt_baustein();
        assert!(p1.contains("Phase: Nachbohren (Runde 1 von 2)"));
        assert!(!p1.contains("letzte Nachbohr-Runde"));

        let m2 = MuendlichModus::aus_verlauf("Entropie", 2);
        assert_eq!(m2.phase(), PruefPhase::Nachbohren { runde: 2 });
        assert_eq!(m2.nachbohr_runden(), 2);
        assert!(m2.keine_hilfe());
        let p2 = m2.system_prompt_baustein();
        assert!(p2.contains("Phase: Nachbohren (Runde 2 von 2)"));
        assert!(p2.contains("letzte Nachbohr-Runde"));

        for runden in [3, 6] {
            let m = MuendlichModus::aus_verlauf("Entropie", runden);
            assert_eq!(m.phase(), PruefPhase::Bewertet);
            assert_eq!(m.nachbohr_runden(), MAX_NACHBOHR_RUNDEN);
            assert!(m.keine_hilfe());
            let p = m.system_prompt_baustein();
            assert!(p.starts_with(MUENDLICH_KOPF));
            assert!(p.contains("keine_hilfe=true"));
            assert!(p.contains("Phase: Bewertet."));
            assert!(p.contains("Stelle keine weitere Nachfrage mehr"));
            assert!(p.contains("bewerte jetzt verbindlich"));
        }

        let mut leer = MuendlichModus::aus_verlauf("   ", 0);
        assert_eq!(leer.phase(), PruefPhase::Frage);
        assert_eq!(leer.thema(), None);
        assert!(leer.keine_hilfe());
        assert_eq!(
            leer.bewerten(PruefUrteil::Sitzt, "Gute Antwort."),
            Err(MuendlichFehler::LeeresThema)
        );
        assert_eq!(leer.phase(), PruefPhase::Frage);
    }
}

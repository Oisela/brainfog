//! The tutor next to a running lesson ([`crate::ki::TutorKern`]).
//!
//! A tutor turn streams for seconds. The app keeps its lesson behind a lock,
//! and the learner must be able to go on meanwhile, so [`GeteilteSitzung`]
//! takes the lock only for each short step of the turn, never across a wait
//! for the network.

use std::sync::Mutex;

use crate::ki::{self, Aufruf, KiFehler, TutorKern, Werkzeugergebnis};
use crate::lektion::Stufe;
use crate::Id;

use super::Lernsitzung;

impl TutorKern for Lernsitzung {
    fn bereit(&self) -> ki::Result<()> {
        self.sitzung.bereit()
    }

    /// Only what the learner sees up to the current step; no answer key.
    fn kontext(&self) -> String {
        self.sitzung.kontext()
    }

    fn hinweis_anbieten(&self) -> Werkzeugergebnis {
        self.sitzung.hinweis_anbieten()
    }

    fn sitzung(&self) -> Option<Id> {
        Some(self.id)
    }

    fn tutor_protokollieren(&mut self, aufruf: &Aufruf) -> ki::Result<()> {
        self.sitzung.tutor_protokollieren(aufruf)
    }

    fn stufe(&self) -> Option<Stufe> {
        TutorKern::stufe(&self.sitzung)
    }

    fn wette_aktiv(&self) -> bool {
        self.sitzung.wette_aktiv()
    }

    fn frage_offen(&self) -> bool {
        self.sitzung.frage_offen()
    }
}

/// The lesson that was running when the turn began, behind the app's lock.
/// If another lesson started in between, the turn keeps its context but
/// offers no hint and logs no `tutor` event into the wrong session.
pub struct GeteilteSitzung<'a> {
    sitzung: &'a Mutex<Option<Lernsitzung>>,
    id: Id,
    kontext: String,
    stufe: Stufe,
}

const GEWECHSELT: &str = "Die Lektion hat gewechselt.";

impl<'a> GeteilteSitzung<'a> {
    /// `None` if no lesson runs.
    pub fn neu(sitzung: &'a Mutex<Option<Lernsitzung>>) -> Option<Self> {
        let guard = sitzung.lock().unwrap_or_else(|e| e.into_inner());
        let s = guard.as_ref()?;
        Some(GeteilteSitzung {
            id: s.id,
            kontext: s.kontext(),
            stufe: s.sitzung.ansicht().stufe,
            sitzung,
        })
    }

    pub fn id(&self) -> Id {
        self.id
    }

    fn mit<T>(&self, f: impl FnOnce(&mut Lernsitzung) -> T) -> Option<T> {
        let mut guard = self.sitzung.lock().unwrap_or_else(|e| e.into_inner());
        guard.as_mut().filter(|s| s.id == self.id).map(f)
    }
}

impl TutorKern for GeteilteSitzung<'_> {
    fn bereit(&self) -> ki::Result<()> {
        self.mit(|s| s.bereit()).unwrap_or_else(|| {
            Err(KiFehler::Ablauf(crate::ablauf::AblaufFehler::Unpassend(
                GEWECHSELT.into(),
            )))
        })
    }

    /// Taken when the turn began, so both rounds of a turn see the same text.
    fn kontext(&self) -> String {
        self.kontext.clone()
    }

    fn hinweis_anbieten(&self) -> Werkzeugergebnis {
        self.mit(|s| s.hinweis_anbieten())
            .unwrap_or_else(|| Werkzeugergebnis {
                text: GEWECHSELT.into(),
                fehler: true,
                angeboten: None,
                applet: None,
            })
    }

    fn sitzung(&self) -> Option<Id> {
        Some(self.id)
    }

    fn tutor_protokollieren(&mut self, aufruf: &Aufruf) -> ki::Result<()> {
        self.mit(|s| s.tutor_protokollieren(aufruf))
            .unwrap_or_else(|| {
                Err(KiFehler::Ablauf(crate::ablauf::AblaufFehler::Unpassend(
                    GEWECHSELT.into(),
                )))
            })
    }

    fn stufe(&self) -> Option<Stufe> {
        Some(self.stufe)
    }

    /// Asked live: the bet may have been placed or settled during the turn.
    /// A lesson that changed meanwhile counts as active, so nothing is offered.
    fn wette_aktiv(&self) -> bool {
        self.mit(|s| s.wette_aktiv()).unwrap_or(true)
    }

    /// Asked live like the bet; a changed lesson counts as open.
    fn frage_offen(&self) -> bool {
        self.mit(|s| s.frage_offen()).unwrap_or(true)
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::*;
    use crate::lernen::Aktion;
    use crate::Vault;

    const LEKTION: &str = "01M61H2CRWABBTQCJQ6750P1X2";

    fn vault() -> (tempfile::TempDir, Vault) {
        fn kopiere(von: &std::path::Path, nach: &std::path::Path) {
            std::fs::create_dir_all(nach).unwrap();
            for e in std::fs::read_dir(von).unwrap() {
                let e = e.unwrap();
                let ziel = nach.join(e.file_name());
                if e.file_type().unwrap().is_dir() {
                    kopiere(&e.path(), &ziel);
                } else {
                    std::fs::copy(e.path(), ziel).unwrap();
                }
            }
        }
        let dir = tempfile::tempdir().unwrap();
        let beispiel =
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../docs/beispiel/vault");
        kopiere(&beispiel, dir.path());
        let v = Vault::open(dir.path()).unwrap();
        v.set_device("test").unwrap();
        (dir, v)
    }

    fn starte(v: &Vault, stufe: Stufe) -> Lernsitzung {
        Lernsitzung::starte(v, LEKTION.parse().unwrap(), Some(stufe), Duration::ZERO)
            .unwrap()
            .0
    }

    fn aufruf() -> Aufruf {
        Aufruf {
            zweck: "tutor".into(),
            modell: "claude-haiku-5-5".into(),
            prompt_version: 2,
            verbrauch: Default::default(),
            sitzung: None,
            verbindung: None,
        }
    }

    #[test]
    fn context_ends_at_the_current_step_and_holds_no_answer_key() {
        let (_d, v) = vault();
        let mut s = starte(&v, Stufe::H);
        s.aktion(Aktion::Ueberspringen, Duration::ZERO).unwrap();
        s.aktion(Aktion::Ueberspringen, Duration::ZERO).unwrap();
        let k = TutorKern::kontext(&s);
        assert!(k.contains("Bewegungsgleichung (aktueller Schritt)"), "{k}");
        // Later steps, the expected answer, hints and the solution stay out.
        for verborgen in [
            "## Schritt 3",
            "Was zählt",
            "sqrt(D/m)",
            "Leite $x(t)$ zweimal",
            "Woher kommt die 2",
            "Zweimal ableiten ergibt",
        ] {
            assert!(!k.contains(verborgen), "{verborgen} in {k}");
        }
        assert_eq!(TutorKern::stufe(&s), Some(Stufe::H));
    }

    #[test]
    fn shared_session_locks_briefly_and_logs_into_its_own_session() {
        let (_d, v) = vault();
        let lock = Mutex::new(Some(starte(&v, Stufe::C)));
        let mut g = GeteilteSitzung::neu(&lock).unwrap();
        assert!(g.bereit().is_ok());
        // The lock is free between the steps: the learner can act meanwhile.
        lock.lock()
            .unwrap()
            .as_mut()
            .unwrap()
            .aktion(Aktion::Weiter, Duration::ZERO)
            .unwrap();
        g.tutor_protokollieren(&aufruf()).unwrap();
        let tutor = lock
            .lock()
            .unwrap()
            .as_ref()
            .unwrap()
            .sitzung()
            .ereignisse()
            .iter()
            .filter(|e| e["art"] == "tutor")
            .count();
        assert_eq!(tutor, 1);
        assert_eq!(g.sitzung(), Some(g.id()));
    }

    #[test]
    fn an_open_bet_counts_as_active_until_the_step_moves_on() {
        let (_d, v) = vault();
        let lock = Mutex::new(Some(starte(&v, Stufe::C)));
        let g = GeteilteSitzung::neu(&lock).unwrap();
        assert!(!g.wette_aktiv(), "no step open yet");
        let weiter = |a: Aktion| {
            lock.lock()
                .unwrap()
                .as_mut()
                .unwrap()
                .aktion(a, Duration::ZERO)
                .unwrap()
        };
        // Step 1 has a bet: asked live, not from the start of the turn.
        let stand = weiter(Aktion::Weiter);
        assert!(stand.ansicht.schritte[0].wette.is_some());
        assert!(g.wette_aktiv());
        weiter(Aktion::Ueberspringen);
        assert!(!g.wette_aktiv());
    }

    #[test]
    fn a_new_lesson_in_between_gets_nothing_from_the_old_turn() {
        let (_d, v) = vault();
        let lock = Mutex::new(Some(starte(&v, Stufe::C)));
        let mut g = GeteilteSitzung::neu(&lock).unwrap();
        *lock.lock().unwrap() = Some(starte(&v, Stufe::C));
        assert!(g.tutor_protokollieren(&aufruf()).is_err());
        let h = g.hinweis_anbieten();
        assert!(h.fehler && h.angeboten.is_none());
        assert!(g.bereit().is_err());
        assert!(GeteilteSitzung::neu(&Mutex::new(None)).is_none());
    }
}

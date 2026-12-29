//! The tutor panel next to a lesson: whether it is ready or grey (and why, in
//! one calm sentence), the budget, the exchanges of the running lesson, and
//! its turns one after another.
//!
//! The app shell only adds the key from the system keychain and the channel
//! for the stream; everything the panel decides lives here, so it is tested
//! without a window.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use lern_core::ki::{self, AppletEintrag, Budgetstand, Prompt, TutorKern};
use lern_core::{Id, Vault};
use serde::Serialize;

use crate::{tutor_zug, Austausch, TutorFehler};

/// Exchanges sent along with a question. Older ones drop out, so a long
/// lesson does not make every turn more expensive.
pub const MAX_VERLAUF: usize = 6;

pub const OHNE_VAULT: &str = "Ohne geöffneten Vault bleibt der Tutor still.";
pub const OHNE_KEY: &str =
    "Ohne API-Schlüssel bleibt der Tutor still. Du hinterlegst ihn unter Einstellungen › Verbindungen.";
pub const OHNE_BUDGET: &str =
    "Das KI-Budget ist aufgebraucht. Die Lektion läuft ohne Tutor weiter.";

/// What the panel shows before and between turns.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PanelStand {
    /// `false`: the panel is grey and shows `grund`; the lesson goes on.
    pub bereit: bool,
    pub grund: Option<String>,
    pub budget: Option<Budgetstand>,
    /// Exchanges of the running lesson, oldest first.
    pub verlauf: Vec<Austausch>,
    pub laeuft: bool,
}

/// A finished turn for the panel.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PanelAntwort {
    pub text: String,
    pub abgelehnt: bool,
    /// Hint level offered as a button; its click goes through the lesson's
    /// `hinweis` action, not through the tutor.
    pub hinweis_angeboten: Option<usize>,
    pub applet_angeboten: Option<AppletEintrag>,
    pub kosten_usd: f64,
    pub warnungen: Vec<String>,
    /// The model the connection reported (MA1).
    pub modell: Option<String>,
}

#[derive(Debug, Default)]
struct Verlauf {
    sitzung: Option<Id>,
    eintraege: Vec<Austausch>,
}

/// One panel per window.
#[derive(Debug, Default)]
pub struct TutorPanel {
    verlauf: Mutex<Verlauf>,
    laeuft: AtomicBool,
}

/// Frees the panel again even if the turn's future is dropped halfway.
pub struct Belegt<'a>(&'a AtomicBool);

impl Drop for Belegt<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

impl TutorPanel {
    pub fn neu() -> Self {
        Self::default()
    }

    /// Ready or grey. `modell` and `max_tokens` give the worst case of one
    /// call: if not even that fits into the rest of the budget, the panel is
    /// grey before the learner types anything.
    pub fn stand(
        &self,
        vault: Option<&Vault>,
        key_da: bool,
        sitzung: Option<Id>,
        modell: &str,
        max_tokens: u32,
    ) -> PanelStand {
        self.stand_fuer(vault, key_da, true, sitzung, modell, max_tokens)
    }

    /// Like [`Self::stand`], but skips the API budget check when `kostet` is `false`
    /// (flat-rate subscriptions).
    pub fn stand_fuer(
        &self,
        vault: Option<&Vault>,
        key_da: bool,
        kostet: bool,
        sitzung: Option<Id>,
        modell: &str,
        max_tokens: u32,
    ) -> PanelStand {
        let verlauf = {
            let v = self.verlauf.lock().unwrap_or_else(|e| e.into_inner());
            if v.sitzung == sitzung {
                v.eintraege.clone()
            } else {
                Vec::new()
            }
        };
        let laeuft = self.laeuft.load(Ordering::SeqCst);
        let grau = |grund: String, budget: Option<Budgetstand>| PanelStand {
            bereit: false,
            grund: Some(grund),
            budget,
            verlauf: verlauf.clone(),
            laeuft,
        };
        let Some(vault) = vault else {
            return grau(OHNE_VAULT.into(), None);
        };
        if !kostet {
            if !key_da {
                return grau(OHNE_KEY.into(), None);
            }
            return PanelStand {
                bereit: true,
                grund: None,
                budget: None,
                verlauf,
                laeuft,
            };
        }
        let budget = match ki::budgetstand(vault) {
            Ok(b) => b,
            Err(e) => return grau(e.to_string(), None),
        };
        if !key_da {
            return grau(OHNE_KEY.into(), Some(budget));
        }
        if let Err(e) = ki::geraet(vault) {
            return grau(e.to_string(), Some(budget));
        }
        if ki::hoechstkosten_usd(modell, 0, u64::from(max_tokens)) > budget.rest_usd {
            return grau(OHNE_BUDGET.into(), Some(budget));
        }
        PanelStand {
            bereit: true,
            grund: None,
            budget: Some(budget),
            verlauf,
            laeuft,
        }
    }

    /// Takes the one turn slot; the guided sessions share it with the panel,
    /// because the budget check is not atomic across both.
    pub fn belege(&self) -> Result<Belegt<'_>, TutorFehler> {
        if self
            .laeuft
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return Err(TutorFehler::Beschaeftigt);
        }
        Ok(Belegt(&self.laeuft))
    }

    /// One turn. A second turn while one runs is refused instead of queued:
    /// the budget check is not atomic, and the panel waits for its answer anyway.
    pub async fn zug<A: crate::Anbieter, K: TutorKern>(
        &self,
        anbieter: &A,
        vault: &Vault,
        kern: &mut K,
        prompt: &Prompt,
        frage: &str,
        text: &mut (dyn FnMut(&str) + Send),
    ) -> Result<PanelAntwort, TutorFehler> {
        let _belegt = self.belege()?;
        let sitzung = kern.sitzung();
        let bisher = {
            let mut v = self.verlauf.lock().unwrap_or_else(|e| e.into_inner());
            if v.sitzung != sitzung {
                *v = Verlauf {
                    sitzung,
                    eintraege: Vec::new(),
                };
            }
            v.eintraege.clone()
        };
        let a = tutor_zug(anbieter, vault, kern, prompt, &bisher, frage, text).await?;
        {
            let mut v = self.verlauf.lock().unwrap_or_else(|e| e.into_inner());
            // Another lesson may have started meanwhile; its history stays clean.
            if v.sitzung == sitzung {
                v.eintraege.push(Austausch {
                    frage: frage.trim().to_string(),
                    antwort: a.text.clone(),
                });
                let zu_viel = v.eintraege.len().saturating_sub(MAX_VERLAUF);
                v.eintraege.drain(..zu_viel);
            }
        }
        Ok(PanelAntwort {
            text: a.text,
            abgelehnt: a.abgelehnt,
            hinweis_angeboten: a.hinweis_angeboten,
            applet_angeboten: a.applet_angeboten,
            kosten_usd: a.kosten_usd,
            warnungen: a.warnungen,
            modell: a.modell,
        })
    }

    /// Forgets the exchanges (e.g. when the vault changes).
    pub fn vergiss(&self) {
        *self.verlauf.lock().unwrap_or_else(|e| e.into_inner()) = Verlauf::default();
    }
}

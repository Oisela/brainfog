//! KW6: the orders of a board are built one after another by a second call (role „bauen“). The rule
//! „one at a time“ is in the core (`bretter::bau::naechster`); this loop only keeps to it, ends a
//! build the learner cut off, and tells what came of each order. The call itself is the caller's
//! (`bauen`), so the app gives it its own connection and model and a test gives it a fake provider.

use std::collections::BTreeSet;
use std::fs::{File, OpenOptions, TryLockError};
use std::future::Future;
use std::path::PathBuf;
use std::sync::Mutex;

use chrono::{DateTime, FixedOffset, Local};
use lern_core::bretter::bau::{self, Bau};
use lern_core::bretter::protokoll;
use lern_core::Vault;
use tokio::sync::watch;

static LAUFEND: Mutex<BTreeSet<(PathBuf, String)>> = Mutex::new(BTreeSet::new());

struct BauSperre {
    schluessel: (PathBuf, String),
    datei: Option<File>,
}

impl Drop for BauSperre {
    fn drop(&mut self) {
        if let Some(d) = self.datei.take() {
            let _ = d.unlock();
        }
        LAUFEND
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&self.schluessel);
    }
}

fn bau_sperren(vault: &Vault, brett: &str) -> Option<BauSperre> {
    let schluessel = (vault.root().to_path_buf(), brett.to_string());
    {
        let mut laufend = LAUFEND.lock().unwrap_or_else(|e| e.into_inner());
        if !laufend.insert(schluessel.clone()) {
            return None;
        }
    }
    let sicher: String = brett
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let pfad = vault
        .root()
        .join(".lern")
        .join(format!("bau-{sicher}.lock"));
    let datei = (|| -> Option<File> {
        let ordner = pfad.parent()?;
        std::fs::create_dir_all(ordner).ok()?;
        let f = OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .open(&pfad)
            .ok()?;
        match f.try_lock() {
            Ok(()) => Some(f),
            Err(TryLockError::WouldBlock) => None,
            Err(TryLockError::Error(_)) => Some(f),
        }
    })();
    if datei.is_none() && pfad.exists() {
        LAUFEND
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&schluessel);
        return None;
    }
    Some(BauSperre { schluessel, datei })
}

/// How one order ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Ausgang {
    /// The tile is on the board (the first one the call laid, if it named one).
    Fertig(Option<String>),
    /// Nothing was laid: the reason, for the tutor and for the app log.
    Fehler(String),
}

/// Builds the open orders of `brett` until none is left. `bauen` gets the order and what it is
/// told (`bau::bau_text`) and does the call. An `abbruch` while one builds ends that build and
/// every order still waiting, each with a `wb_bau_fehler`: its placeholder goes. Gives each order
/// with its end, in the order they ran; `zeile` hears the line for the app log of a failure.
pub async fn arbeite_ab<F, Fut>(
    vault: &Vault,
    brett: &str,
    abbruch: &mut watch::Receiver<()>,
    mut bauen: F,
    zeile: &mut (dyn FnMut(&str) + Send),
    geaendert: &mut (dyn FnMut() + Send),
) -> Vec<(Bau, Ausgang)>
where
    F: FnMut(Bau, String) -> Fut,
    Fut: Future<Output = Result<(), String>>,
{
    let Some(_sperre) = bau_sperren(vault, brett) else {
        return Vec::new();
    };
    let jetzt = || -> DateTime<FixedOffset> { Local::now().fixed_offset() };
    let mut erledigt = Vec::new();
    // Before anyone looks: what died with an earlier run gives way.
    for z in bau::aufraeumen(vault, brett, jetzt()).unwrap_or_default() {
        zeile(&z);
    }
    // A cut-off from before this loop is none of its business.
    let _ = abbruch.borrow_and_update();
    let mut hart = false;
    while let Ok(Some(b)) = bau::naechster(vault, brett, jetzt()) {
        if hart {
            break;
        }
        let ausgang = match bau::gueltig(vault, brett, &b) {
            Ok(Ok(())) => {
                if bau::beginnen(vault, brett, &b, jetzt()).is_err() {
                    Ausgang::Fehler("Der Auftrag ließ sich nicht beginnen.".into())
                } else {
                    geaendert();
                    let text = bau::bau_text(&b);
                    let lauf = bauen(b.clone(), text);
                    tokio::pin!(lauf);
                    let ende = tokio::select! {
                        r = &mut lauf => Some(r),
                        _ = abbruch.changed() => None,
                    };
                    match ende {
                        Some(Ok(())) => {
                            let log = protokoll::lesen(vault, Some(brett)).unwrap_or_default();
                            match bau::gelegt(&log, &b) {
                                Some(k) => Ausgang::Fertig(Some(k).filter(|k| !k.is_empty())),
                                None => {
                                    Ausgang::Fehler("Der Aufruf hat keine Kachel gelegt.".into())
                                }
                            }
                        }
                        Some(Err(f)) => Ausgang::Fehler(f),
                        None => {
                            hart = true;
                            Ausgang::Fehler("abgebrochen".into())
                        }
                    }
                }
            }
            Ok(Err(grund)) => Ausgang::Fehler(grund),
            Err(f) => Ausgang::Fehler(f.to_string()),
        };
        match &ausgang {
            Ausgang::Fertig(k) => {
                let _ = bau::fertig(vault, brett, &b, k.as_deref(), jetzt());
            }
            Ausgang::Fehler(grund) => {
                if let Ok(z) = bau::gescheitert(vault, brett, &b, grund, jetzt()) {
                    zeile(&z);
                }
            }
        }
        geaendert();
        // An end that cannot be written would make the same order come up again for ever.
        let zu = bau::offene(vault, brett, jetzt()).is_ok_and(|o| o.iter().all(|x| x.id != b.id));
        erledigt.push((b, ausgang));
        if !zu {
            break;
        }
        if hart {
            // His stop ends the line, not only the one that was running.
            while let Ok(Some(w)) = bau::naechster(vault, brett, jetzt()) {
                let geschrieben = match bau::gescheitert(vault, brett, &w, "abgebrochen", jetzt()) {
                    Ok(z) => {
                        zeile(&z);
                        true
                    }
                    Err(_) => false,
                };
                geaendert();
                let zu = geschrieben
                    && bau::offene(vault, brett, jetzt())
                        .is_ok_and(|o| o.iter().all(|x| x.id != w.id));
                erledigt.push((w, Ausgang::Fehler("abgebrochen".into())));
                if !zu {
                    break;
                }
            }
        }
    }
    erledigt
}

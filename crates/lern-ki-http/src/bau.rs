//! KW6: the orders of a board are built one after another by a second call (role „bauen“). The rule
//! „one at a time“ is in the core (`bretter::bau::naechster`); this loop only keeps to it, ends a
//! build the learner cut off, and tells what came of each order. The call itself is the caller's
//! (`bauen`), so the app gives it its own connection and model and a test gives it a fake provider.

use std::collections::BTreeSet;
use std::fs::{File, OpenOptions, TryLockError};
use std::future::Future;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use chrono::{DateTime, FixedOffset, Local};
use lern_core::bretter::bau::{self, Bau};
use lern_core::bretter::protokoll;
use lern_core::Vault;
use tokio::sync::watch;

static LAUFEND: Mutex<BTreeSet<(PathBuf, String)>> = Mutex::new(BTreeSet::new());

/// How often to retry opening the lock file when a scanner or indexer briefly holds it on Windows.
const SPERR_VERSUCHE: u32 = 5;

/// Hard timeout per tile build attempt (clearly below the 180 s UI stall warning).
pub const BAU_TIMEOUT: Duration = Duration::from_secs(90);
/// Number of retries after a stall/timeout during a tile build.
pub const BAU_STALL_RETRIES: usize = 1;

/// Whether an error string indicates a stream or request stall/timeout worth a single retry.
pub fn ist_stall_fehler(grund: &str) -> bool {
    let k = grund.to_lowercase();
    k.contains("timed out") || k.contains("zeitüberschreitung")
}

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

enum DateiSperre {
    /// Lock acquired, or open/lock failed so we fall back to the in-process `LAUFEND` guard.
    Frei(Option<File>),
    /// Another process holds the OS lock (`TryLockError::WouldBlock`).
    Belegt,
}

fn ist_voruebergehend(e: &std::io::Error) -> bool {
    const ERROR_SHARING_VIOLATION: i32 = 32;
    e.kind() == std::io::ErrorKind::PermissionDenied
        || (cfg!(windows) && e.raw_os_error() == Some(ERROR_SHARING_VIOLATION))
}

fn oeffne_mit_wiederholung<T>(
    mut oeffnen: impl FnMut() -> std::io::Result<T>,
) -> std::io::Result<T> {
    let mut versuch = 0;
    loop {
        match oeffnen() {
            Err(e) if versuch < SPERR_VERSUCHE && ist_voruebergehend(&e) => {
                versuch += 1;
                std::thread::sleep(Duration::from_millis(50 * u64::from(versuch)));
            }
            other => return other,
        }
    }
}

fn datei_sperren(pfad: &Path) -> DateiSperre {
    let Some(ordner) = pfad.parent() else {
        return DateiSperre::Frei(None);
    };
    if std::fs::create_dir_all(ordner).is_err() {
        return DateiSperre::Frei(None);
    }
    let Ok(f) = oeffne_mit_wiederholung(|| {
        OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .open(pfad)
    }) else {
        return DateiSperre::Frei(None);
    };
    match f.try_lock() {
        Ok(()) | Err(TryLockError::Error(_)) => DateiSperre::Frei(Some(f)),
        Err(TryLockError::WouldBlock) => DateiSperre::Belegt,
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
    let mut sperre = BauSperre {
        schluessel,
        datei: None,
    };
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
    match datei_sperren(&pfad) {
        DateiSperre::Frei(f) => sperre.datei = f,
        DateiSperre::Belegt => return None,
    }
    Some(sperre)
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
    bauen: F,
    zeile: &mut (dyn FnMut(&str) + Send),
    geaendert: &mut (dyn FnMut() + Send),
) -> Vec<(Bau, Ausgang)>
where
    F: FnMut(Bau, String) -> Fut,
    Fut: Future<Output = Result<(), String>>,
{
    arbeite_ab_mit_frist(
        vault,
        brett,
        abbruch,
        BAU_TIMEOUT,
        BAU_STALL_RETRIES,
        bauen,
        zeile,
        geaendert,
    )
    .await
}

/// Like [`arbeite_ab`], with explicit per-attempt timeout and stall retry count.
#[allow(clippy::too_many_arguments)]
pub async fn arbeite_ab_mit_frist<F, Fut>(
    vault: &Vault,
    brett: &str,
    abbruch: &mut watch::Receiver<()>,
    frist: Duration,
    retries: usize,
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
                    let mut versuch = 0usize;
                    loop {
                        if abbruch.has_changed().unwrap_or(false) {
                            hart = true;
                            break Ausgang::Fehler("abgebrochen".into());
                        }
                        let start = tokio::time::Instant::now();
                        let lauf = bauen(b.clone(), text.clone());
                        tokio::pin!(lauf);
                        let ende = tokio::select! {
                            biased;
                            _ = abbruch.changed() => None,
                            r = tokio::time::timeout(frist, &mut lauf) => Some(r),
                        };
                        match ende {
                            None => {
                                hart = true;
                                break Ausgang::Fehler("abgebrochen".into());
                            }
                            Some(Ok(Ok(()))) => {
                                let log = protokoll::lesen(vault, Some(brett)).unwrap_or_default();
                                break match bau::gelegt(&log, &b) {
                                    Some(k) => Ausgang::Fertig(Some(k).filter(|k| !k.is_empty())),
                                    None => Ausgang::Fehler(
                                        "Der Aufruf hat keine Kachel gelegt.".into(),
                                    ),
                                };
                            }
                            Some(Ok(Err(f))) => {
                                if versuch < retries && ist_stall_fehler(&f) {
                                    let log =
                                        protokoll::lesen(vault, Some(brett)).unwrap_or_default();
                                    if let Some(k) = bau::gelegt(&log, &b) {
                                        break Ausgang::Fertig(Some(k).filter(|k| !k.is_empty()));
                                    }
                                    zeile(&format!(
                                        "Kachel-Bau-Stall (Whiteboard {brett}, Auftrag {}): Versuch {}/{} nach {:.1} s fehlgeschlagen ({f}), starte Retry",
                                        b.id,
                                        versuch + 1,
                                        retries + 1,
                                        start.elapsed().as_secs_f64()
                                    ));
                                    versuch += 1;
                                    continue;
                                }
                                break Ausgang::Fehler(f);
                            }
                            Some(Err(_)) => {
                                let log = protokoll::lesen(vault, Some(brett)).unwrap_or_default();
                                if let Some(k) = bau::gelegt(&log, &b) {
                                    break Ausgang::Fertig(Some(k).filter(|k| !k.is_empty()));
                                }
                                let dauer = start.elapsed().as_secs_f64();
                                if versuch < retries {
                                    zeile(&format!(
                                        "Kachel-Bau-Timeout (Whiteboard {brett}, Auftrag {}): Versuch {}/{} nach {:.1} s abgebrochen (Stall-Timeout {:.1} s), starte Retry",
                                        b.id,
                                        versuch + 1,
                                        retries + 1,
                                        dauer,
                                        frist.as_secs_f64()
                                    ));
                                    versuch += 1;
                                    continue;
                                }
                                zeile(&format!(
                                    "Kachel-Bau-Timeout (Whiteboard {brett}, Auftrag {}): Versuch {}/{} nach {:.1} s endgültig abgebrochen (Stall-Timeout {:.1} s)",
                                    b.id,
                                    versuch + 1,
                                    retries + 1,
                                    dauer,
                                    frist.as_secs_f64()
                                ));
                                break Ausgang::Fehler(format!(
                                    "Zeitüberschreitung beim Kachel-Bau nach {:.1} s (Stall-Timeout {:.1} s, timed out)",
                                    dauer,
                                    frist.as_secs_f64()
                                ));
                            }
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lock_conflict_returns_none_and_drop_releases_locks() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        let pfad = dir.path().join(".lern").join("bau-brett1.lock");
        std::fs::create_dir_all(pfad.parent().unwrap()).unwrap();

        let ext = OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .open(&pfad)
            .unwrap();
        ext.lock().unwrap();

        // External OS lock causes WouldBlock -> bau_sperren returns None and cleans up LAUFEND.
        assert!(bau_sperren(&vault, "brett1").is_none());

        drop(ext);

        // Once the external lock is gone, bau_sperren acquires both LAUFEND and OS lock.
        let sperre = bau_sperren(&vault, "brett1").expect("lock should be free now");
        assert!(sperre.datei.is_some());
        // Second in-process caller is blocked by LAUFEND.
        assert!(bau_sperren(&vault, "brett1").is_none());

        drop(sperre);

        // Drop released both the OS lock and LAUFEND.
        let check = OpenOptions::new().write(true).open(&pfad).unwrap();
        check
            .try_lock()
            .expect("OS lock should be released on Drop");
        drop(check);
        assert!(bau_sperren(&vault, "brett1").is_some());
    }

    #[test]
    fn existing_unopenable_lock_path_falls_back_instead_of_blocking() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        let pfad = dir.path().join(".lern").join("bau-blockiert.lock");
        // A directory at the lock path makes `pfad.exists() == true` while `open` fails.
        std::fs::create_dir_all(&pfad).unwrap();

        let sperre = bau_sperren(&vault, "blockiert")
            .expect("open failure must fall back to in-process guard, not look like WouldBlock");
        assert!(sperre.datei.is_none());
        // In-process guard still prevents concurrent builds of the same board.
        assert!(bau_sperren(&vault, "blockiert").is_none());
        drop(sperre);
        assert!(bau_sperren(&vault, "blockiert").is_some());
    }

    #[test]
    fn open_retries_transient_permission_denied_and_recovers() {
        use std::io::{Error as IoError, ErrorKind};

        let mut versuche = 0;
        let r = oeffne_mit_wiederholung(|| {
            versuche += 1;
            if versuche < 3 {
                Err(IoError::from(ErrorKind::PermissionDenied))
            } else {
                Ok(versuche)
            }
        });
        assert_eq!(r.unwrap(), 3);

        let mut versuche = 0;
        let r: std::io::Result<()> = oeffne_mit_wiederholung(|| {
            versuche += 1;
            Err(IoError::from(ErrorKind::PermissionDenied))
        });
        assert_eq!(r.unwrap_err().kind(), ErrorKind::PermissionDenied);
        assert_eq!(versuche, SPERR_VERSUCHE + 1);

        let mut versuche = 0;
        let r: std::io::Result<()> = oeffne_mit_wiederholung(|| {
            versuche += 1;
            Err(IoError::from(ErrorKind::NotFound))
        });
        assert_eq!(r.unwrap_err().kind(), ErrorKind::NotFound);
        assert_eq!(versuche, 1);
    }

    #[cfg(windows)]
    #[test]
    fn windows_sharing_violation_waits_for_release() {
        use std::os::windows::fs::OpenOptionsExt;

        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::init(dir.path()).unwrap();
        let pfad = dir.path().join(".lern").join("bau-win.lock");
        std::fs::create_dir_all(pfad.parent().unwrap()).unwrap();
        std::fs::write(&pfad, b"").unwrap();

        let gesperrt = OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&pfad)
            .unwrap();
        let frei = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(80));
            drop(gesperrt);
        });

        let sperre = bau_sperren(&vault, "win")
            .expect("transient sharing violation should recover via retry");
        frei.join().unwrap();
        assert!(sperre.datei.is_some());
    }
}

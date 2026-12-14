//! Answers kept in memory for as long as the vault does not change (TE3). `lernstand`,
//! `wiederholen` and `heute` replay the logs at every call (0.3 to 1 s); the tutor asks the same
//! three at the start of every chat, so the second ask costs a walk over the file metadata
//! (`lern_core::vault_stand`) instead.
//!
//! Only the finished text is kept, never a state: FSRS and progress stay computed from the logs
//! (`docs/FORMAT.md`). Nothing lies in a file. An answer also depends on the time (a card falls
//! due, a memory fades), so one is reused for at most [`SEKUNDEN`] seconds of the clock.

use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};

use crate::werkzeuge::{ToolResult, Werkzeuge};

/// How long an unchanged vault may be answered from memory.
const SEKUNDEN: i64 = 60;
/// More than this and the oldest answers are dropped all at once; a client asks a handful.
const MAX_EINTRAEGE: usize = 64;

/// (vault root, tool, arguments) -> (stand of the vault, minute of the clock, answer)
type Speicher = HashMap<(String, &'static str, String), (u64, i64, String)>;

static SPEICHER: LazyLock<Mutex<Speicher>> = LazyLock::new(Default::default);

impl Werkzeuge {
    /// `neu()` unless the same call was answered before with the vault unchanged and the clock
    /// within [`SEKUNDEN`]. A failed answer is never kept.
    pub(crate) fn zwischen(
        &self,
        werkzeug: &'static str,
        args: &str,
        neu: impl FnOnce() -> ToolResult,
    ) -> ToolResult {
        self.zwischen_um(werkzeug, args, std::time::SystemTime::now(), neu)
    }

    pub(crate) fn zwischen_um(
        &self,
        werkzeug: &'static str,
        args: &str,
        jetzt: std::time::SystemTime,
        neu: impl FnOnce() -> ToolResult,
    ) -> ToolResult {
        // Without a stand (the walk failed or a file is too young) nothing is reused.
        let Some(stand) = lern_core::vault_stand::vault_stand_um(&self.vault, jetzt) else {
            return neu();
        };
        let minute = chrono::Local::now().timestamp() / SEKUNDEN;
        let schluessel = (
            self.vault.root().display().to_string(),
            werkzeug,
            args.to_string(),
        );
        if let Some((s, m, text)) = SPEICHER
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(&schluessel)
        {
            if *s == stand && *m == minute {
                return Ok(text.clone());
            }
        }
        let text = neu()?;
        let mut speicher = SPEICHER.lock().unwrap_or_else(|e| e.into_inner());
        if speicher.len() >= MAX_EINTRAEGE {
            speicher.clear();
        }
        speicher.insert(schluessel, (stand, minute, text.clone()));
        Ok(text)
    }
}

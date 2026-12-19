//! Tauri commands exposing deterministic read-aloud word and sentence timestamps (0.9, FL3B).

use lern_core::lesespur::{self, ProviderMarke, WortMarke};

/// Estimates speaking duration in milliseconds for `text` at `tempo` (1.0 = normal speed).
#[tauri::command]
pub fn geschaetzte_dauer_ms(text: String, tempo: f64) -> u64 {
    lesespur::geschaetzte_dauer_ms(&text, tempo)
}

/// Computes word and sentence timestamps for `text` over `gesamt_dauer_ms`, optionally aligned
/// to provider timestamps.
#[tauri::command]
pub fn lesespur_berechnen(
    text: String,
    gesamt_dauer_ms: u64,
    provider_marken: Option<Vec<ProviderMarke>>,
) -> Vec<WortMarke> {
    lesespur::lesespur_berechnen(&text, gesamt_dauer_ms, provider_marken.as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn geschaetzte_dauer_ms_forwards_to_core() {
        assert_eq!(geschaetzte_dauer_ms(String::new(), 1.0), 0);
        let d = geschaetzte_dauer_ms("Hallo Welt.".into(), 1.0);
        assert_eq!(d, lesespur::geschaetzte_dauer_ms("Hallo Welt.", 1.0));
    }

    #[test]
    fn lesespur_berechnen_forwards_to_core() {
        let text = "Hallo Welt.".to_string();
        let marken = lesespur_berechnen(text.clone(), 800, None);
        assert_eq!(marken, lesespur::lesespur_berechnen(&text, 800, None));
    }
}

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
    fn empty_text_and_zero_duration_behave_safely() {
        assert_eq!(geschaetzte_dauer_ms(String::new(), 1.0), 0);
        assert!(lesespur_berechnen(String::new(), 1000, None).is_empty());

        let zero = lesespur_berechnen("Hallo Welt.".into(), 0, None);
        assert_eq!(zero.len(), 2);
        assert!(zero.iter().all(|m| m.start_ms == 0 && m.ende_ms == 0));
    }

    #[test]
    fn computes_utf8_spans_sentences_formulas_and_tempo_scaling() {
        let text = "Größe zählt! $E = m c^2$ gilt.".to_string();
        let langsam = geschaetzte_dauer_ms(text.clone(), 0.5);
        let normal = geschaetzte_dauer_ms(text.clone(), 1.0);
        assert!(langsam > normal);

        let marken = lesespur_berechnen(text.clone(), normal, None);
        assert_eq!(marken.len(), 4);
        assert_eq!(marken[0].satz_idx, 0);
        assert!(marken[2].ist_formel);
        assert_eq!(marken[2].satz_idx, 1);
        for m in &marken {
            assert_eq!(&text[m.byte_start..m.byte_ende], m.text);
        }
        assert_eq!(lesespur::aktives_wort_bei(&marken, normal + 1), None);
    }

    #[test]
    fn aligns_optional_provider_marks() {
        let text = "Kraft wirkt.".to_string();
        let provider = vec![
            ProviderMarke {
                text: "Kraft".into(),
                start_ms: 120,
                ende_ms: 420,
            },
            ProviderMarke {
                text: "wirkt".into(),
                start_ms: 600,
                ende_ms: 950,
            },
        ];
        let marken = lesespur_berechnen(text, 950, Some(provider));
        assert_eq!(marken[0].start_ms, 120);
        assert_eq!(marken[0].ende_ms, 420);
        assert_eq!(marken[1].start_ms, 600);
        assert_eq!(marken[1].ende_ms, 950);
        assert_eq!(lesespur::aktives_wort_bei(&marken, 500), None);
        assert_eq!(
            lesespur::aktives_wort_bei(&marken, 120).unwrap().text,
            "Kraft"
        );
    }
}

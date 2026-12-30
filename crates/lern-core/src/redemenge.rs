//! How much the tutor talks (RM1): short at actions (open, show, look up, a board), as long as he
//! wants while explaining. Two settings in `ki.json` (key `redemenge`), one section for every
//! tutor prompt, and a rule in code: an action asked for gets at most [`ANSAGE_SAETZE`] sentences.
//! „Rede weniger“ lowers it at once (feedback 5. 12.: he had to say it again and again).

use serde::{Deserialize, Serialize};

use crate::ki::KiFehler;
use crate::ki::{self, Zuschnitt};
use crate::Vault;

type Result<T> = std::result::Result<T, KiFehler>;

/// An action asked for gets one sentence („Ich öffne das Skriptum.“, card RM1). The rest is cut by
/// the app, whatever the model says.
pub const ANSAGE_SAETZE: usize = 1;
/// The same in characters, for sentences that cannot be counted.
pub const ANSAGE_ZEICHEN: usize = 160;
/// About one turn in this many may bring a small joke while waiting (feedback 5. 12.: „nur
/// wenig, ein Mal zufällig“). The die is cast in code, not by the model.
pub const WITZ_JEDE: u64 = 8;
/// Short per-turn override appended behind the cached system prompt when [`witz_erlaubt`] triggers,
/// keeping the system prompt byte-identical across turns for prompt caching.
pub const WITZ_HINWEIS: &str =
    "Abweichend von „diesmal keine Witze“ oben: beim Nachschauen darfst du diesmal eine kurze \
     lockere Bemerkung oder einen kleinen Witz zum Stoff machen, höchstens einen.";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "RedeAktion.ts", rename = "RedeAktion")
)]
pub enum Aktion {
    #[default]
    Kurz,
    Normal,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "RedeErklaerung.ts", rename = "RedeErklaerung")
)]
pub enum Erklaerung {
    Knapp,
    #[default]
    Normal,
    Ausfuehrlich,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Redemenge.ts"))]
pub struct Redemenge {
    #[serde(default)]
    pub aktion: Aktion,
    #[serde(default)]
    pub erklaerung: Erklaerung,
}

impl Redemenge {
    /// One step less: actions short, explaining one step shorter.
    pub fn weniger(self) -> Self {
        Redemenge {
            aktion: Aktion::Kurz,
            erklaerung: match self.erklaerung {
                Erklaerung::Ausfuehrlich => Erklaerung::Normal,
                _ => Erklaerung::Knapp,
            },
        }
    }

    /// One step more in explaining; actions stay as they are.
    pub fn mehr(self) -> Self {
        Redemenge {
            aktion: self.aktion,
            erklaerung: match self.erklaerung {
                Erklaerung::Knapp => Erklaerung::Normal,
                _ => Erklaerung::Ausfuehrlich,
            },
        }
    }

    /// The section for the tutor's prompt; `witz` from [`witz_erlaubt`].
    pub fn abschnitt(self, witz: bool) -> String {
        let aktion = match self.aktion {
            Aktion::Kurz => {
                "Bei Aktionen (öffnen, zeigen, nachschauen, eine Tafel, etwas aufs Brett) sagst \
                 du einen einzigen kurzen Satz, z. B. „Ich öffne das Skriptum.“, und danach \
                 nichts mehr dazu: nichts über den Inhalt, kein „hier ist es“ hinterher; was an \
                 der Tafel steht, liest du nicht vor. Hat er nur ums Öffnen oder Zeigen gebeten, \
                 schneidet die App nach diesem Satz ab."
            }
            Aktion::Normal => "Bei Aktionen sag kurz, was du tust und was jetzt zu sehen ist.",
        };
        let erklaeren = match self.erklaerung {
            Erklaerung::Knapp => {
                "Beim Erklären sehr knapp: höchstens ein, zwei kurze Sätze auf den Punkt, dann eine knappe Frage."
            }
            Erklaerung::Normal => {
                "Beim Erklären in normaler Länge: knapp und prägnant (2–3 kurze Sätze statt langer Absätze), Schritt für Schritt, mit kurzer Rückfrage."
            }
            Erklaerung::Ausfuehrlich => {
                "Beim Erklären darfst du ausholen: Zusammenhänge, Beispiele, Herleitung, solange \
                 er folgt."
            }
        };
        let warten = if witz {
            "Während du nachschaust, keine Füllwörter wie „hmm“ oder „okay“. Diesmal darfst du \
             dabei eine kurze lockere Bemerkung oder einen kleinen Witz zum Stoff machen, \
             höchstens einen."
        } else {
            "Während du nachschaust, keine Füllwörter wie „hmm“ oder „okay“, und diesmal keine \
             Witze."
        };
        format!(
            "\n\n# Redemenge\n\n{aktion}\n{erklaeren}\n{warten}\nSagt er „rede weniger“, gilt ab sofort die kürzere Stufe."
        )
    }
}

/// The setting; a `ki.json` that cannot be read costs the setting, not the turn.
pub fn lies(vault: &Vault) -> Redemenge {
    ki::einstellungen(vault)
        .ok()
        .and_then(|e| e.redemenge)
        .unwrap_or_default()
}

pub fn setze(vault: &Vault, r: Redemenge) -> Result<()> {
    let _sperre = ki::sperre(vault)?;
    let mut e = ki::einstellungen(vault)?;
    e.redemenge = Some(r);
    ki::schreibe_einstellungen(vault, &e)
}

/// The section with the setting of the vault, for every tutor prompt. `wurf`: any number that
/// changes per turn (the time in ms).
pub fn abschnitt(vault: &Vault, wurf: u64) -> String {
    lies(vault).abschnitt(witz_erlaubt(wurf))
}

/// [`abschnitt`] for a turn starting now.
pub fn abschnitt_jetzt(vault: &Vault) -> String {
    abschnitt(vault, chrono::Utc::now().timestamp_millis().unsigned_abs())
}

/// About one turn in [`WITZ_JEDE`]. Spread with a multiplier, so turns a few ms apart differ.
pub fn witz_erlaubt(wurf: u64) -> bool {
    wurf.wrapping_mul(0x9E37_79B9_7F4A_7C15) >> 32 < (1u64 << 32) / WITZ_JEDE
}

/// Returns [`WITZ_HINWEIS`] when [`witz_erlaubt`] triggers for `wurf`.
pub fn witz_hinweis(wurf: u64) -> Option<&'static str> {
    witz_erlaubt(wurf).then_some(WITZ_HINWEIS)
}

fn normal(text: &str) -> String {
    let t: String = text
        .to_lowercase()
        .chars()
        .map(|c| if c.is_alphanumeric() { c } else { ' ' })
        .collect();
    format!(" {} ", t.split_whitespace().collect::<Vec<_>>().join(" "))
}

/// A spoken or typed order to talk less or more: the new setting, if it is one.
pub fn befehl(frage: &str, jetzt: Redemenge) -> Option<Redemenge> {
    let t = normal(frage);
    const WENIGER: &[&str] = &[
        " rede weniger ",
        " red weniger ",
        " redest zu viel ",
        " weniger reden ",
        " sprich weniger ",
        " sei kürzer ",
        " fass dich kürzer ",
        " kürzer bitte ",
        " bitte kürzer ",
        " talk less ",
    ];
    const MEHR: &[&str] = &[
        " rede mehr ",
        " red mehr ",
        " erklär ausführlicher ",
        " erkläre ausführlicher ",
        " hol mehr aus ",
    ];
    if WENIGER.iter().any(|w| t.contains(w)) {
        Some(jetzt.weniger())
    } else if MEHR.iter().any(|w| t.contains(w)) {
        Some(jetzt.mehr())
    } else {
        None
    }
}

/// Applies [`befehl`] to the vault; the new setting when it was one.
pub fn befolge(vault: &Vault, frage: &str) -> Result<Option<Redemenge>> {
    let Some(neu) = befehl(frage, lies(vault)) else {
        return Ok(None);
    };
    setze(vault, neu)?;
    Ok(Some(neu))
}

/// Only opening or showing a thing, nothing to work out: „öffne das Skriptum“, „zeig die Tafel“,
/// „mach das PDF auf“. A verb of opening or showing and a thing that opens; anything that asks for
/// content („rechne vor“, „Rechenweg“, „Fehler“, „erklär“) is a real question and is never cut.
pub fn ist_aktion(frage: &str) -> bool {
    let t = normal(frage);
    if t.split_whitespace().count() > 10 {
        return false;
    }
    const INHALT: &[&str] = &[
        " erklär",
        " warum ",
        " wieso ",
        " weshalb ",
        " wie ",
        " was ",
        " versteh",
        " herleit",
        " bedeut",
        " rechne",
        " rechen",
        " lös",
        " fehler",
        " beweis",
        " beispiel",
        " vor ",
        " vorrechnen",
        " zusammen",
        " fass ",
        " schritt",
        " ableit",
        " frage",
    ];
    if INHALT.iter().any(|w| t.contains(w)) {
        return false;
    }
    const VERB: &[&str] = &[
        " öffne",
        " mach auf ",
        " mach mal auf ",
        " aufmachen ",
        " zeig",
        " lade ",
        " lad ",
        " such ",
        " suche ",
        " geh auf ",
        " geh zu ",
        " spring",
        " open ",
        " show ",
    ];
    const DING: &[&str] = &[
        " skript",
        " pdf",
        " tafel",
        " blatt",
        " übungsblatt",
        " seite ",
        " folie",
        " lektion",
        " applet",
        " brett",
        " datei",
        " buch",
        " video",
        " link",
        " kapitel",
        " mitschrift",
        " notiz",
        " script",
        " sheet",
        " page ",
    ];
    let hat_verb = VERB.iter().any(|w| t.contains(w))
        || ((t.contains(" mach ") || t.contains(" mache ")) && t.contains(" auf "));
    hat_verb && DING.iter().any(|w| t.contains(w))
}

/// The cut for the answer to `frage`: `Some` only for an action asked for with actions short.
pub fn ansage_zuschnitt(r: Redemenge, frage: &str) -> Option<Zuschnitt> {
    (r.aktion == Aktion::Kurz && ist_aktion(frage))
        .then(|| Zuschnitt::mit(ANSAGE_SAETZE, ANSAGE_ZEICHEN))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vault() -> (tempfile::TempDir, Vault) {
        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();
        (d, v)
    }

    #[test]
    fn default_is_short_actions_and_normal_explaining_and_it_is_kept_in_ki_json() {
        let (_d, v) = vault();
        assert_eq!(
            lies(&v),
            Redemenge {
                aktion: Aktion::Kurz,
                erklaerung: Erklaerung::Normal
            }
        );
        ki::setze_budget(&v, 3.0).unwrap();
        let r = Redemenge {
            aktion: Aktion::Normal,
            erklaerung: Erklaerung::Ausfuehrlich,
        };
        setze(&v, r).unwrap();
        assert_eq!(lies(&v), r);
        // The budget beside it survives.
        assert_eq!(ki::einstellungen(&v).unwrap().budget_usd, 3.0);
        let json = std::fs::read_to_string(v.root().join(ki::DATEI_EINSTELLUNGEN)).unwrap();
        assert!(json.contains("\"ausfuehrlich\""), "{json}");
    }

    #[test]
    fn talk_less_lowers_at_once_and_talk_more_raises() {
        let (_d, v) = vault();
        assert_eq!(
            befolge(&v, "Bitte, rede weniger!")
                .unwrap()
                .unwrap()
                .erklaerung,
            Erklaerung::Knapp
        );
        assert_eq!(lies(&v).erklaerung, Erklaerung::Knapp);
        assert_eq!(lies(&v).aktion, Aktion::Kurz);
        assert_eq!(befolge(&v, "Was ist ein Gitter?").unwrap(), None);
        assert_eq!(
            befolge(&v, "Du kannst ruhig mehr reden, rede mehr")
                .unwrap()
                .unwrap()
                .erklaerung,
            Erklaerung::Normal
        );
        let laut = Redemenge {
            aktion: Aktion::Normal,
            erklaerung: Erklaerung::Ausfuehrlich,
        };
        assert_eq!(
            befehl("Du redest zu viel", laut),
            Some(Redemenge {
                aktion: Aktion::Kurz,
                erklaerung: Erklaerung::Normal
            })
        );
        assert_eq!(befehl("Unterredung weniger", laut), None);
    }

    #[test]
    fn an_action_asked_for_is_cut_after_one_sentence() {
        let r = Redemenge::default();
        assert!(ist_aktion("Öffne das Skriptum."));
        assert!(ist_aktion("zeig mir mal die Tafel"));
        assert!(ist_aktion("Kannst du das PDF aufmachen?"));
        assert!(ist_aktion("Such Blatt 3"));
        assert!(!ist_aktion("Erklär mir die Formel"));
        assert!(!ist_aktion("Zeig mir, wie man das herleitet"));
        assert!(!ist_aktion("Was ist Beugung?"));
        // Real questions that name a board or a showing verb (review of #103).
        assert!(!ist_aktion("Rechne das an der Tafel vor"));
        assert!(!ist_aktion("Lös die Aufgabe auf dem Brett"));
        assert!(!ist_aktion("Zeig mir den Rechenweg für 2b"));
        assert!(!ist_aktion("Such mir den Fehler in Zeile 3"));
        assert!(!ist_aktion("Zeig mir ein Beispiel"));
        assert!(ansage_zuschnitt(
            Redemenge {
                aktion: Aktion::Normal,
                ..r
            },
            "Öffne das Skriptum"
        )
        .is_none());
        let mut z = ansage_zuschnitt(r, "Öffne das Skriptum").unwrap();
        let mut gezeigt = z.stueck("Ich öffne das Skriptum. Hier ist es. ");
        gezeigt.push_str(&z.stueck("Es hat zwölf Kapitel und beginnt mit"));
        let (text, rest) = z.ende();
        gezeigt.push_str(&rest);
        assert_eq!(text, "Ich öffne das Skriptum.");
        assert_eq!(gezeigt.trim_end(), text);
    }

    #[test]
    fn the_section_names_both_levels_and_a_joke_only_when_the_die_says_so() {
        let s = Redemenge::default().abschnitt(false);
        assert!(s.contains("# Redemenge"));
        assert!(s.contains("einen einzigen kurzen Satz"));
        assert!(s.contains("normaler Länge"));
        assert!(s.contains("keine Witze"));
        assert!(Redemenge::default()
            .abschnitt(true)
            .contains("kleinen Witz"));
        let witze = (0..8000u64).filter(|&w| witz_erlaubt(w)).count();
        assert!((700..1300).contains(&witze), "{witze}");
    }

    #[test]
    fn normal_and_knapp_prompts_enforce_concise_replies() {
        let normal = Redemenge::default().abschnitt(false);
        assert!(
            normal.contains("knapp") && normal.contains("Sätze"),
            "{normal}"
        );
        let knapp = Redemenge {
            aktion: Aktion::Kurz,
            erklaerung: Erklaerung::Knapp,
        }
        .abschnitt(false);
        assert!(
            knapp.contains("knapp") && knapp.contains("Sätze"),
            "{knapp}"
        );
    }

    #[test]
    fn preposition_auf_does_not_trigger_action() {
        assert!(!ist_aktion("Tippfehler auf Seite 3"));
        assert!(!ist_aktion("Die Aufgabe auf dem Blatt"));
        assert!(ist_aktion("Mach das PDF auf"));
    }

    #[test]
    fn witz_hinweis_follows_witz_erlaubt() {
        let mit = (0..1000u64).find(|&w| witz_erlaubt(w)).unwrap();
        let ohne = (0..1000u64).find(|&w| !witz_erlaubt(w)).unwrap();
        assert_eq!(witz_hinweis(mit), Some(WITZ_HINWEIS));
        assert_eq!(witz_hinweis(ohne), None);
        assert!(WITZ_HINWEIS.contains("diesmal keine Witze"));
    }
}

//! What one connection of the tutor may do (API, subscription, later others): one tutor, its limits
//! chosen per connection by a profile. A profile only picks classes of tools; the view of the tutor
//! ([`crate::tutorsicht`]: no solution before the attempt, held-back exams hidden) is not part of
//! it and cannot be switched off.

use crate::skills::{self, Klasse, Skill, Werkzeug};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Profil {
    pub name: &'static str,
    /// The classes of tools this profile allows. Writing content of the vault directly is no class
    /// of the tutor at all: a profile can only reach the inbox and the side of a note.
    pub klassen: &'static [Klasse],
}

/// The standard profile (11. and 12. 11.): read through the view, show, remark beside a
/// note, propose into the inbox, and write what belongs to the running hour.
pub const TUTOR: Profil = Profil {
    name: "tutor",
    klassen: &[
        Klasse::Lesen,
        Klasse::Zeigen,
        Klasse::Anmerken,
        Klasse::Vorschlagen,
        Klasse::Stunde,
    ],
};

pub const ALLE: &[Profil] = &[TUTOR];

pub fn profil(name: &str) -> Option<&'static Profil> {
    ALLE.iter().find(|p| p.name == name)
}

impl Profil {
    /// The tools these skills name that this profile allows, in the order of [`skills::werkzeuge`].
    pub fn werkzeuge(&self, skills: &[Skill]) -> Vec<&'static Werkzeug> {
        skills::werkzeuge_von(skills)
            .into_iter()
            .filter(|w| self.klassen.contains(&w.klasse))
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_tutor_profile_is_found_by_name_and_filters_by_class() {
        assert_eq!(profil("tutor"), Some(&TUTOR));
        assert_eq!(profil("bruecke"), None);
        let wahl = skills::waehle(skills::FREI);
        let namen = |w: Vec<&Werkzeug>| w.iter().map(|w| w.name).collect::<Vec<_>>();
        assert_eq!(
            namen(TUTOR.werkzeuge(&wahl)),
            namen(skills::werkzeuge_von(&wahl))
        );
        let nur_lesen = Profil {
            name: "lesen",
            klassen: &[Klasse::Lesen],
        };
        let w = nur_lesen.werkzeuge(&wahl);
        assert!(!w.is_empty() && w.iter().all(|w| w.klasse == Klasse::Lesen));
    }
}

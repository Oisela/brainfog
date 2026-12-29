//! Progress of a written plan from the logs (`docs/versionen/v0.8.20.md`, K2):
//! target vs. actual per week and subject (alone = 1.0, with help = 0.5), "alone of planned" per
//! subject, paused subjects excluded from target and proposals, and end-of-week rest proposals
//! (move to next week or drop in `streichen` order; nothing is ever written automatically).

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use chrono::{DateTime, Duration, FixedOffset, NaiveDate};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::auslastung::{vergleichen, wochen_auslastung, AuslastungsLage, PlanVergleich};
use super::{FachWoche, Plan, Posten, Woche};
use crate::ablauf::Note;
use crate::altpruefung::{Art, Pruefung};
use crate::angaben::{self, Termin};
use crate::blatt::{self, NachHilfe, TeilStand, KANN_NACH_HILFE_TAGE};
use crate::error::Result;
use crate::fachformat::{self, Zweck};
use crate::fortschritt::{self, Stufe};
use crate::frontmatter::{self, Document};
use crate::gehirn::lernstand::{versuche, wb_ansatz_wert, Versuch, WbKontext};
use crate::karten;
use crate::lektion;
use crate::log::{self, Event};
use crate::objekte;
use crate::pause::{self, Pause};
use crate::probepruefung::{self, Fehlertyp as ProbeFehlertyp, Phase};
use crate::steuerung::{PROBE_SCHWACH, PROBE_SCHWACH_VERSTAENDNIS};
use crate::uebungsstand::{self, TeilVerlauf, UebungStand};
use crate::zuruecksetzen::{self, Sicht};
use crate::{heute, Id, Vault};

/// How far one posten or task is ("allein voll, mit Hilfe halb"). Reused by F1 for subject blocks.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PostenStand {
    Offen,
    MitHilfe,
    Allein,
}

impl PostenStand {
    /// Weight in Soll vs. Ist: alone = 1.0, with help = 0.5, open = 0.0.
    pub fn gewicht(self) -> f64 {
        match self {
            PostenStand::Offen => 0.0,
            PostenStand::MitHilfe => 0.5,
            PostenStand::Allein => 1.0,
        }
    }

    pub fn erledigt(self) -> bool {
        self == PostenStand::Allein
    }
}

/// Visual circle state of a week in the roadmap ("voll = geschafft, schraffiert = läuft, leer = geplant").
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WochenStatus {
    Geplant,
    Laeuft,
    Geschafft,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PostenFortschritt {
    pub id: Id,
    pub stand: PostenStand,
    pub gewicht: f64,
    pub abgehakt: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notiz: Option<String>,
}

/// Target vs. actual for one subject in one week.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct FachWocheFortschritt {
    pub fach: Id,
    pub soll_lerntage: f64,
    pub ist_lerntage: f64,
    pub offen_lerntage: f64,
    pub gesamt: usize,
    pub ist_posten: f64,
    pub allein: usize,
    pub mit_hilfe: usize,
    pub offen: usize,
    /// `ist_posten / gesamt` in `0.0..=1.0`, or `0.0` when `gesamt == 0`.
    pub anteil: f64,
    pub fertig: bool,
    pub posten: Vec<PostenFortschritt>,
}

/// Target vs. actual for one week (excluding subjects paused on the reference day).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct WocheFortschritt {
    pub ab: NaiveDate,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub titel: Option<String>,
    pub status: WochenStatus,
    pub abgehakt: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notiz: Option<String>,
    pub verfuegbar_lerntage: f64,
    pub soll_lerntage: f64,
    pub ist_lerntage: f64,
    pub offen_lerntage: f64,
    pub posten_gesamt: usize,
    pub posten_ist: f64,
    pub posten_allein: usize,
    pub posten_mit_hilfe: usize,
    pub posten_offen: usize,
    pub faecher: Vec<FachWocheFortschritt>,
}

/// Subject totals across the whole plan ("allein gekonnt von geplant").
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct FachFortschritt {
    pub fach: Id,
    pub soll_lerntage: f64,
    pub ist_lerntage: f64,
    pub offen_lerntage: f64,
    /// Open learning days across weeks up to and including the reference week.
    pub offen_bis_heute_lerntage: f64,
    pub posten_gesamt: usize,
    pub posten_ist: f64,
    pub posten_allein: usize,
    pub posten_mit_hilfe: usize,
    pub posten_offen: usize,
    /// `posten_allein / posten_gesamt` in `0.0..=1.0`.
    pub anteil_allein: f64,
}

/// Progress up to a milestone's week.
/// shortcut: `bedingung` is free text, so progress is measured over all active plan posten in
/// weeks up to `tag`; upgrade if structured milestone conditions are added.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct MeilensteinFortschritt {
    pub tag: NaiveDate,
    pub titel: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bedingung: Option<String>,
    pub tage_bis: i64,
    pub posten_gesamt: usize,
    pub posten_ist: f64,
    pub posten_allein: usize,
    pub erfuellt: bool,
}

/// Full progress of a plan computed from logs on `tag`.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PlanFortschritt {
    pub plan: Id,
    pub tag: NaiveDate,
    pub wochen: Vec<WocheFortschritt>,
    pub je_fach: Vec<FachFortschritt>,
    /// Subjects present in the plan that are paused on `tag` and excluded from Soll/Ist.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub pausierte_faecher: Vec<Id>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub meilensteine: Vec<MeilensteinFortschritt>,
    pub soll_lerntage: f64,
    pub ist_lerntage: f64,
    pub offen_lerntage: f64,
    pub posten_gesamt: usize,
    pub posten_ist: f64,
    pub posten_allein: usize,
    pub posten_mit_hilfe: usize,
    pub posten_offen: usize,
}

// ---------------------------------------------------------------------------
// End-of-week proposal types (Testpunkt 14)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WochenendeEmpfehlung {
    /// Next week has enough buffer: move the remaining posten there.
    Verschieben,
    /// Next week is full (or missing) and `streichen` has applicable steps.
    Streichen,
    /// Next week is full (or missing) and nothing is left in `streichen`: decide with tutor.
    Klaeren,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RestPosten {
    pub id: Id,
    pub stand: PostenStand,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct FachRest {
    pub fach: Id,
    pub offen_lerntage: f64,
    pub posten: Vec<RestPosten>,
}

/// Candidate plan that moves this week's remaining posten into the next week. Never written
/// automatically; pass `nachher` to `plan::vorschlagen` or `plan::schreiben` only on click.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct VerschiebeOption {
    pub nach_woche: NaiveDate,
    pub naechste_woche_puffer: f64,
    pub naechste_woche_ueberbucht: bool,
    pub nachher: Plan,
    pub vergleich: PlanVergleich,
}

/// Candidate plan (and/or text hints) following `plan.streichen` in order. Never written
/// automatically.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct StreichOption {
    /// Text of every `streichen` step whose posten are dropped in `nachher`.
    pub schritte: Vec<String>,
    pub gestrichene_posten: Vec<Id>,
    /// Text-only steps from `plan.streichen` that name no posten IDs.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub hinweise: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub nachher: Option<Plan>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vergleich: Option<PlanVergleich>,
}

/// Proposal shown on the last learning day of a week when open work remains.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct WochenendeVorschlag {
    pub woche: NaiveDate,
    pub letzter_lerntag: NaiveDate,
    pub rest_lerntage: f64,
    pub faecher: Vec<FachRest>,
    pub empfehlung: WochenendeEmpfehlung,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub verschieben: Option<VerschiebeOption>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub streichen: Option<StreichOption>,
}

// ---------------------------------------------------------------------------
// Evidence index loaded once per computation
// ---------------------------------------------------------------------------

pub(crate) struct Belege {
    pub(crate) journal: Vec<Event>,
    pub(crate) abgehakt: HashSet<Id>,
    pub(crate) posten_notizen: HashMap<(Id, Id), String>,
    pub(crate) wochen_status: HashMap<(Id, NaiveDate), bool>,
    pub(crate) wochen_notizen: HashMap<(Id, NaiveDate), String>,
    pub(crate) pausen: BTreeMap<Id, Vec<Pause>>,
    pub(crate) blatt_letzte: BTreeMap<(Id, String), TeilStand>,
    pub(crate) blatt_nach_hilfe: NachHilfe,
    wb_thema: HashMap<Id, PostenStand>,
    wb_aufgabe: HashMap<String, PostenStand>,
    /// Parts of sheets worked on the whiteboard (0.8.21, K3).
    pub(crate) uebung: BTreeMap<(Id, String), TeilVerlauf>,
    probe_abgegeben: HashSet<Id>,
    probe_teile: HashMap<(Id, String), PostenStand>,
    stufen: BTreeMap<String, fortschritt::Stand>,
    abgeschlossene_lektionen: BTreeSet<String>,
    versuche: BTreeMap<Id, Vec<Versuch>>,
    pub(crate) pruefungen: HashMap<Id, (Pruefung, BTreeMap<String, Zweck>)>,
    lektionen_zweck: HashMap<Id, Zweck>,
    thema_knoten: HashMap<Id, Vec<Id>>,
    thema_lektionen: HashMap<Id, Vec<Id>>,
    pub(crate) objekt_titel: HashMap<Id, String>,
    lektionen_inhalt: HashMap<Id, Inhalt>,
    termine: HashMap<Id, (Option<NaiveDate>, Vec<Termin>)>,
    /// Due cards per topic; empty until [`Belege::mit_karten`].
    pub(crate) karten_faellig: HashMap<Id, usize>,
}

/// What a posten is about: the ground for the learning order (`plan::didaktik`).
#[derive(Debug, Clone, Default)]
pub(crate) struct Inhalt {
    pub(crate) themen: HashSet<Id>,
    /// A sheet, an exam or a lesson with `rolle`: something to work out.
    pub(crate) uebung: bool,
    pub(crate) lehrt: HashSet<Id>,
    pub(crate) braucht: HashSet<Id>,
}

impl Inhalt {
    fn aus_lektion(doc: &Document) -> Self {
        let thema = doc.get_str("thema").and_then(|t| t.parse::<Id>().ok());
        let mut i = Inhalt {
            themen: thema.into_iter().collect(),
            uebung: doc.get_str("rolle").is_some(),
            braucht: lektion::voraussetzungen(doc).into_iter().collect(),
            ..Inhalt::default()
        };
        if i.uebung {
            i.braucht.extend(thema);
        } else {
            i.lehrt = frontmatter::text_liste(doc.meta.get("knoten"))
                .iter()
                .filter_map(|k| k.parse().ok())
                .chain(thema)
                .collect();
        }
        i
    }
}

impl Belege {
    pub(crate) fn laden(vault: &Vault) -> Result<Self> {
        let journal_log = log::read_shared(&vault.path("journal"))?;
        let journal = &journal_log.events;
        let leser = zuruecksetzen::Leser::neu(vault, Sicht::Lernstand)?;
        let sitzungen_log = leser.lesen(vault, "sitzungen")?;
        let sitzungen = &sitzungen_log.events;
        let fort_events_log = leser.lesen(vault, "fortschritt")?;
        let fort_events = &fort_events_log.events;

        let abgehakt = super::abgehakte_posten(journal);
        let posten_notizen = super::posten_notizen_aus(journal);
        let wochen_status = super::wochen_status_aus(journal);
        let wochen_notizen = super::wochen_notizen_aus(journal);
        let pausen = pause::pausen_aus(journal);

        let antworten = blatt::antworten(sitzungen);
        let blatt_nach_hilfe = blatt::nach_hilfe(&antworten);
        let blatt_letzte: BTreeMap<(Id, String), TeilStand> = antworten
            .into_iter()
            .map(|a| ((a.blatt, a.nr), a.stand))
            .collect();

        let stufen = fortschritt::stand(fort_events, fortschritt::standard_abstand);
        let abgeschlossene_lektionen = heute::abgeschlossene(sitzungen);
        let versuche = versuche(sitzungen);

        let mut pruefungen = HashMap::new();
        let mut lektionen_zweck = HashMap::new();
        let mut thema_knoten: HashMap<Id, Vec<Id>> = HashMap::new();
        let mut thema_lektionen: HashMap<Id, Vec<Id>> = HashMap::new();
        let mut objekt_titel = HashMap::new();
        let mut lektionen_inhalt = HashMap::new();
        let mut termine = HashMap::new();

        let alle = objekte::alle(vault)?;
        // The switch of a sheet's subject decides its parts (0.8.21, G2b).
        let faecher: HashMap<String, &Document> = alle
            .iter()
            .filter(|o| o.doc.get_str("typ") == Some("fach"))
            .filter_map(|o| Some((o.id()?.to_string(), &o.doc)))
            .collect();
        for o in &alle {
            let Some(id) = o.id() else { continue };
            objekt_titel.insert(id, o.titel().to_string());
            match o.doc.get_str("typ") {
                Some("pruefung") => {
                    if let Ok(p) = Pruefung::from_document(&o.doc) {
                        let fach = o.doc.get_str("fach").and_then(|f| faecher.get(f.trim()));
                        let zwecke = fachformat::zweck_teilaufgaben_im_fach(fach.copied(), &o.doc);
                        pruefungen.insert(id, (p, zwecke));
                    }
                }
                Some("fach") => {
                    termine.insert(
                        id,
                        (
                            angaben::tag(o.doc.meta.get("datum")),
                            angaben::lies(&o.doc).map_or_else(Vec::new, |a| a.termine),
                        ),
                    );
                }
                Some("lektion") => {
                    lektionen_inhalt.insert(id, Inhalt::aus_lektion(&o.doc));
                    lektionen_zweck.insert(id, fachformat::zweck_lektion(&o.doc));
                    if let Some(tid) = o.doc.get_str("thema").and_then(|t| t.parse::<Id>().ok()) {
                        thema_lektionen.entry(tid).or_default().push(id);
                    }
                }
                Some("knoten") => {
                    if matches!(o.doc.get_str("art"), Some("methode" | "aufgabe")) {
                        for t in crate::frontmatter::text_liste(o.doc.meta.get("themen")) {
                            if let Ok(tid) = t.parse::<Id>() {
                                thema_knoten.entry(tid).or_default().push(id);
                            }
                        }
                    }
                }
                _ => {}
            }
        }

        let (wb_thema, wb_aufgabe) = wb_auswerten(sitzungen);
        let uebung = uebungsstand::verlauf(
            sitzungen,
            &pruefungen.values().map(|(p, _)| p).collect::<Vec<_>>(),
        );
        let (probe_abgegeben, probe_teile) = proben_auswerten(sitzungen, &pruefungen);

        Ok(Self {
            journal: journal.to_vec(),
            abgehakt,
            posten_notizen,
            wochen_status,
            wochen_notizen,
            pausen,
            blatt_letzte,
            blatt_nach_hilfe,
            wb_thema,
            wb_aufgabe,
            uebung,
            probe_abgegeben,
            probe_teile,
            stufen,
            abgeschlossene_lektionen,
            versuche,
            pruefungen,
            lektionen_zweck,
            thema_knoten,
            thema_lektionen,
            objekt_titel,
            lektionen_inhalt,
            termine,
            karten_faellig: HashMap::new(),
        })
    }

    /// Adds the reviewed cards due on `tag`. Only an extra signal for the order: if it cannot be
    /// read, the plan still works without it.
    pub(crate) fn mit_karten(mut self, vault: &Vault, tag: NaiveDate) -> Self {
        for f in karten::faellige_karten(vault, tag).unwrap_or_default() {
            if let Some(t) = f
                .karte
                .thema
                .filter(|_| !f.neu)
                .and_then(|t| t.parse().ok())
            {
                *self.karten_faellig.entry(t).or_default() += 1;
            }
        }
        self
    }

    pub(crate) fn termin(&self, fach: Id, tag: NaiveDate) -> Option<NaiveDate> {
        let (datum, termine) = self.termine.get(&fach)?;
        angaben::naechster_termin(*datum, termine, tag)
    }

    pub(crate) fn inhalt(&self, p: &Posten) -> Inhalt {
        if let Some(l) = p.lektion {
            return self.lektionen_inhalt.get(&l).cloned().unwrap_or_default();
        }
        if let Some(id) = p.pruefung {
            let themen: HashSet<Id> = self
                .pruefungen
                .get(&id)
                .into_iter()
                .flat_map(|(x, _)| &x.teilaufgaben)
                .filter(|t| p.nr.as_ref().is_none_or(|nr| *nr == t.nr))
                .flat_map(|t| &t.themen)
                .filter_map(|t| t.parse().ok())
                .collect();
            return Inhalt {
                braucht: themen.clone(),
                themen,
                uebung: true,
                ..Inhalt::default()
            };
        }
        let mut aus = Inhalt::default();
        if let Some(t) = p.thema {
            aus.themen.insert(t);
            aus.lehrt.insert(t);
            for i in self
                .thema_lektionen
                .get(&t)
                .into_iter()
                .flatten()
                .filter_map(|l| self.lektionen_inhalt.get(l))
                .filter(|i| !i.uebung)
            {
                aus.lehrt.extend(&i.lehrt);
                aus.braucht.extend(&i.braucht);
            }
            // What one lesson of the topic needs and another one teaches is no matter of order here.
            aus.braucht.retain(|k| !aus.lehrt.contains(k));
        }
        aus
    }

    pub(crate) fn ist_pausiert(&self, fach: Id, tag: NaiveDate) -> bool {
        pause::pausiert(&self.pausen, fach, tag)
    }

    pub(crate) fn posten_stand(&self, p: &Posten) -> PostenStand {
        if self.abgehakt.contains(&p.id) {
            return PostenStand::Allein;
        }
        if let Some(pruefung) = p.pruefung {
            return match &p.nr {
                Some(nr) => self.teilaufgabe_stand(pruefung, nr),
                None => self.pruefung_stand(pruefung),
            };
        }
        if let Some(lektion) = p.lektion {
            return self.lektion_stand(lektion);
        }
        if let Some(thema) = p.thema {
            return self.thema_stand(thema);
        }
        PostenStand::Offen
    }

    pub(crate) fn teilaufgabe_stand(&self, pruefung: Id, nr: &str) -> PostenStand {
        let zweck = self
            .pruefungen
            .get(&pruefung)
            .and_then(|(_, z)| z.get(nr).copied())
            .unwrap_or(Zweck::Koennen);
        let key = (pruefung, nr.to_string());
        let mut stand = match self.blatt_letzte.get(&key) {
            Some(TeilStand::Allein) => {
                if zweck == Zweck::Verstehen || !self.blatt_nach_hilfe.contains_key(&key) {
                    PostenStand::Allein
                } else {
                    PostenStand::MitHilfe
                }
            }
            Some(TeilStand::Hilfe) => {
                if zweck == Zweck::Verstehen {
                    PostenStand::Allein
                } else {
                    PostenStand::MitHilfe
                }
            }
            Some(TeilStand::Offen) | None => PostenStand::Offen,
        };

        if let Some(&s) = self.probe_teile.get(&key) {
            stand = stand.max(s);
        }
        if let Some(v) = self.uebung.get(&key) {
            stand = stand.max(uebung_stand(zweck, v));
        }
        if let Some(&s) = self.wb_aufgabe.get(&format!("{pruefung}#{nr}")) {
            let s = if zweck == Zweck::Verstehen && s >= PostenStand::MitHilfe {
                PostenStand::Allein
            } else {
                s
            };
            stand = stand.max(s);
        }
        if let Some((p, _)) = self.pruefungen.get(&pruefung) {
            if let Some(t) = p.teilaufgaben.iter().find(|t| t.nr == nr) {
                for l in &t.lektionen {
                    if let Ok(lid) = l.parse::<Id>() {
                        stand = stand.max(self.lektion_stand(lid));
                    }
                }
            }
        }
        stand
    }

    pub(crate) fn pruefung_stand(&self, pruefung: Id) -> PostenStand {
        let Some((p, _)) = self.pruefungen.get(&pruefung) else {
            return if self.probe_abgegeben.contains(&pruefung) {
                PostenStand::Allein
            } else {
                PostenStand::Offen
            };
        };
        if p.art != Art::Uebung && self.probe_abgegeben.contains(&pruefung) {
            return PostenStand::Allein;
        }
        if p.teilaufgaben.is_empty() {
            return PostenStand::Offen;
        }
        let mut alle_allein = true;
        let mut etwas = false;
        for t in &p.teilaufgaben {
            match self.teilaufgabe_stand(pruefung, &t.nr) {
                PostenStand::Allein => etwas = true,
                PostenStand::MitHilfe => {
                    etwas = true;
                    alle_allein = false;
                }
                PostenStand::Offen => alle_allein = false,
            }
        }
        if alle_allein {
            PostenStand::Allein
        } else if etwas {
            PostenStand::MitHilfe
        } else {
            PostenStand::Offen
        }
    }

    pub(crate) fn lektion_stand(&self, lektion: Id) -> PostenStand {
        let zweck = self
            .lektionen_zweck
            .get(&lektion)
            .copied()
            .unwrap_or(Zweck::Koennen);
        let id_str = lektion.to_string();
        let stufe = self.stufen.get(&id_str).map(|s| s.stufe);
        let abgeschlossen = self.abgeschlossene_lektionen.contains(&id_str);
        let vers = self.versuche.get(&lektion);

        if zweck == Zweck::Verstehen {
            if abgeschlossen || stufe.is_some() || vers.is_some_and(|v| !v.is_empty()) {
                return PostenStand::Allein;
            }
            return PostenStand::Offen;
        }

        let mut stand = stufe_zu_stand(stufe);
        if let Some(v) = vers {
            let v_stand = if self.lektion_wieder_ab(lektion).is_some() {
                PostenStand::MitHilfe
            } else if v.iter().any(|x| x.note == Note::Gut) {
                PostenStand::Allein
            } else {
                PostenStand::Offen
            };
            stand = stand.max(v_stand);
        }
        if let Some(&s) = self.wb_aufgabe.get(&id_str) {
            stand = stand.max(s);
        }
        if stand == PostenStand::Offen && abgeschlossen {
            stand = PostenStand::MitHilfe;
        }
        stand
    }

    pub(crate) fn thema_stand(&self, thema: Id) -> PostenStand {
        let mut stand = stufe_zu_stand(self.stufen.get(&thema.to_string()).map(|s| s.stufe));

        if let Some(knoten) = self.thema_knoten.get(&thema) {
            if !knoten.is_empty() {
                let mut alle_allein = true;
                let mut etwas = false;
                for k in knoten {
                    match stufe_zu_stand(self.stufen.get(&k.to_string()).map(|s| s.stufe)) {
                        PostenStand::Allein => etwas = true,
                        PostenStand::MitHilfe => {
                            etwas = true;
                            alle_allein = false;
                        }
                        PostenStand::Offen => alle_allein = false,
                    }
                }
                if alle_allein {
                    stand = stand.max(PostenStand::Allein);
                } else if etwas {
                    stand = stand.max(PostenStand::MitHilfe);
                }
            }
        }

        if let Some(&wb) = self.wb_thema.get(&thema) {
            stand = stand.max(wb);
        }

        if let Some(lektionen) = self.thema_lektionen.get(&thema) {
            let mut koennen = Vec::new();
            let mut verstehen = Vec::new();
            for &l in lektionen {
                let z = self
                    .lektionen_zweck
                    .get(&l)
                    .copied()
                    .unwrap_or(Zweck::Koennen);
                let s = self.lektion_stand(l);
                if z == Zweck::Koennen {
                    koennen.push(s);
                } else {
                    verstehen.push(s);
                }
            }
            if !koennen.is_empty() {
                if koennen.iter().all(|s| *s == PostenStand::Allein) {
                    stand = stand.max(PostenStand::Allein);
                } else if koennen.iter().any(|s| *s >= PostenStand::MitHilfe)
                    || verstehen.contains(&PostenStand::Allein)
                {
                    stand = stand.max(PostenStand::MitHilfe);
                }
            } else if !verstehen.is_empty() {
                if verstehen.iter().all(|s| *s == PostenStand::Allein) {
                    stand = stand.max(PostenStand::Allein);
                } else if verstehen.iter().any(|s| *s >= PostenStand::MitHilfe) {
                    stand = stand.max(PostenStand::MitHilfe);
                }
            }
        }

        stand
    }

    /// Date from which a `koennen` lesson solved with help is due again (2-day rule).
    pub(crate) fn lektion_wieder_ab(&self, lektion: Id) -> Option<NaiveDate> {
        let zweck = self
            .lektionen_zweck
            .get(&lektion)
            .copied()
            .unwrap_or(Zweck::Koennen);
        if zweck == Zweck::Verstehen {
            return None;
        }
        let v = self.versuche.get(&lektion)?;
        let letzte_hilfe = v
            .iter()
            .filter(|x| matches!(x.note, Note::Schwer | Note::Nochmal))
            .map(|x| x.tag)
            .max()?;
        let ab = letzte_hilfe + Duration::days(KANN_NACH_HILFE_TAGE);
        let gekonnt = v.iter().any(|x| x.note == Note::Gut && x.tag >= ab);
        (!gekonnt).then_some(ab)
    }

    pub(crate) fn woche_fortschritt(
        &self,
        plan_id: Id,
        w: &Woche,
        tag: NaiveDate,
    ) -> WocheFortschritt {
        let mut faecher = Vec::new();
        let mut soll_lerntage = 0.0;
        let mut ist_lerntage = 0.0;
        let mut posten_gesamt = 0;
        let mut posten_ist = 0.0;
        let mut posten_allein = 0;
        let mut posten_mit_hilfe = 0;
        let mut posten_offen = 0;

        for f in &w.faecher {
            if self.ist_pausiert(f.fach, tag) {
                continue;
            }
            let ff = self.fach_woche_fortschritt(plan_id, f);
            soll_lerntage += ff.soll_lerntage;
            ist_lerntage += ff.ist_lerntage;
            posten_gesamt += ff.gesamt;
            posten_ist += ff.ist_posten;
            posten_allein += ff.allein;
            posten_mit_hilfe += ff.mit_hilfe;
            posten_offen += ff.offen;
            faecher.push(ff);
        }

        let offen_lerntage = (soll_lerntage - ist_lerntage).max(0.0);
        let ende = w.ab + Duration::days(7);
        let alle_fertig = if posten_gesamt > 0 {
            posten_allein == posten_gesamt
        } else {
            soll_lerntage == 0.0 && tag >= ende
        };
        let manuell = self.wochen_status.get(&(plan_id, w.ab)).copied();
        let abgehakt = manuell == Some(true);
        let status = match manuell {
            Some(true) => WochenStatus::Geschafft,
            Some(false) => {
                if tag >= w.ab || posten_ist > 0.0 {
                    WochenStatus::Laeuft
                } else {
                    WochenStatus::Geplant
                }
            }
            None => {
                if alle_fertig {
                    WochenStatus::Geschafft
                } else if tag >= w.ab || posten_ist > 0.0 {
                    WochenStatus::Laeuft
                } else {
                    WochenStatus::Geplant
                }
            }
        };

        WocheFortschritt {
            ab: w.ab,
            titel: w.titel.clone(),
            status,
            abgehakt,
            notiz: self.wochen_notizen.get(&(plan_id, w.ab)).cloned(),
            verfuegbar_lerntage: w.lerntage(),
            soll_lerntage,
            ist_lerntage,
            offen_lerntage,
            posten_gesamt,
            posten_ist,
            posten_allein,
            posten_mit_hilfe,
            posten_offen,
            faecher,
        }
    }

    fn fach_woche_fortschritt(&self, plan_id: Id, f: &FachWoche) -> FachWocheFortschritt {
        let mut posten = Vec::with_capacity(f.posten.len());
        let mut ist_posten = 0.0;
        let mut allein = 0;
        let mut mit_hilfe = 0;
        let mut offen = 0;
        for p in &f.posten {
            let stand = self.posten_stand(p);
            let gewicht = stand.gewicht();
            ist_posten += gewicht;
            match stand {
                PostenStand::Allein => allein += 1,
                PostenStand::MitHilfe => mit_hilfe += 1,
                PostenStand::Offen => offen += 1,
            }
            posten.push(PostenFortschritt {
                id: p.id,
                stand,
                gewicht,
                abgehakt: self.abgehakt.contains(&p.id),
                notiz: self.posten_notizen.get(&(plan_id, p.id)).cloned(),
            });
        }
        let gesamt = f.posten.len();
        let anteil = if gesamt > 0 {
            ist_posten / gesamt as f64
        } else {
            0.0
        };
        let ist_lerntage = f.lerntage * anteil;
        let offen_lerntage = (f.lerntage - ist_lerntage).max(0.0);
        let fertig = if gesamt > 0 {
            allein == gesamt
        } else {
            f.lerntage == 0.0
        };
        FachWocheFortschritt {
            fach: f.fach,
            soll_lerntage: f.lerntage,
            ist_lerntage,
            offen_lerntage,
            gesamt,
            ist_posten,
            allein,
            mit_hilfe,
            offen,
            anteil,
            fertig,
            posten,
        }
    }
}

fn stufe_zu_stand(stufe: Option<Stufe>) -> PostenStand {
    match stufe {
        Some(Stufe::A | Stufe::AVorlaeufig) => PostenStand::Allein,
        Some(Stufe::H) => PostenStand::MitHilfe,
        Some(Stufe::C) | None => PostenStand::Offen,
    }
}

fn zeit_von(e: &Event) -> Option<DateTime<FixedOffset>> {
    DateTime::parse_from_rfc3339(e.get("t")?.as_str()?).ok()
}

/// A part worked on the whiteboard (0.8.21, K3): to understand it is done once he explained it,
/// before that it counts as started; to master it is alone once an attempt went alone.
fn uebung_stand(zweck: Zweck, v: &TeilVerlauf) -> PostenStand {
    match (zweck, v.stand) {
        (_, UebungStand::Offen) => PostenStand::Offen,
        (Zweck::Verstehen, UebungStand::Erklaert) => PostenStand::Allein,
        (Zweck::Koennen, _) if v.versuche.iter().any(|x| x.note == Note::Gut) => {
            PostenStand::Allein
        }
        _ => PostenStand::MitHilfe,
    }
}

fn wb_auswerten(events: &[Event]) -> (HashMap<Id, PostenStand>, HashMap<String, PostenStand>) {
    let ctx = WbKontext::aus(events);
    let mut thema_stand: HashMap<Id, PostenStand> = HashMap::new();
    let mut aufgabe_stand: HashMap<String, PostenStand> = HashMap::new();

    for e in events {
        let Some(art) = e.get("art").and_then(Value::as_str) else {
            continue;
        };
        match art {
            "wb_teilaufgabe" => {
                let Some(ts) = zeit_von(e) else { continue };
                if e.get("plan")
                    .and_then(Value::as_str)
                    .is_some_and(|p| !ctx.selbst_am(p, ts))
                {
                    continue;
                }
                let Some((allein, _)) = ctx.teilaufgabe_wert(e, ts) else {
                    continue;
                };
                if let Some(tid) = ctx.thema(e) {
                    let s = if allein {
                        PostenStand::Allein
                    } else {
                        PostenStand::MitHilfe
                    };
                    thema_stand
                        .entry(tid)
                        .and_modify(|x| *x = (*x).max(s))
                        .or_insert(s);
                }
            }
            "wb_ansatz" => {
                let Some(urteil) = e.get("urteil").and_then(Value::as_str) else {
                    continue;
                };
                let hilfe = e.get("hilfe").and_then(Value::as_u64).unwrap_or(0);
                let Some((allein, _)) = wb_ansatz_wert(urteil, hilfe) else {
                    continue;
                };
                if let Some(aufgabe) = e.get("aufgabe").and_then(Value::as_str) {
                    let s = if allein {
                        PostenStand::Allein
                    } else {
                        PostenStand::MitHilfe
                    };
                    aufgabe_stand
                        .entry(aufgabe.to_string())
                        .and_modify(|x| *x = (*x).max(s))
                        .or_insert(s);
                } else if let Some(tid) = ctx.thema(e) {
                    // Only the approach without `wb_teilaufgabe` counts as half (started, not yet worked through).
                    let nur_zeigen = zeit_von(e)
                        .zip(e.get("plan").and_then(Value::as_str))
                        .is_some_and(|(ts, p)| !ctx.selbst_am(p, ts));
                    if urteil == "gezeigt" && nur_zeigen {
                        continue;
                    }
                    thema_stand
                        .entry(tid)
                        .and_modify(|x| *x = (*x).max(PostenStand::MitHilfe))
                        .or_insert(PostenStand::MitHilfe);
                }
            }
            _ => {}
        }
    }

    (thema_stand, aufgabe_stand)
}

fn proben_auswerten(
    sitzungen: &[Event],
    pruefungen: &HashMap<Id, (Pruefung, BTreeMap<String, Zweck>)>,
) -> (HashSet<Id>, HashMap<(Id, String), PostenStand>) {
    let mut abgegeben = HashSet::new();
    let mut teile: HashMap<(Id, String), PostenStand> = HashMap::new();

    for (probe, pruefung, _) in probepruefung::probe_ids(sitzungen) {
        let paar = pruefungen.get(&pruefung);
        let Some(st) = probepruefung::stand(sitzungen, probe, paar.map(|(p, _)| p)) else {
            continue;
        };
        if st.phase != Phase::Abgegeben {
            continue;
        }
        abgegeben.insert(pruefung);
        let Some((p, zwecke)) = paar else { continue };
        let Ok(ausw) = probepruefung::auswerten(sitzungen, probe, p) else {
            continue;
        };
        for t in ausw.teilaufgaben {
            let Some(erreicht) = t.erreicht else { continue };
            let zweck = zwecke.get(&t.nr).copied().unwrap_or(Zweck::Koennen);
            let s = if zweck == Zweck::Verstehen {
                PostenStand::Allein
            } else if t.max > 0.0 {
                let anteil = erreicht / t.max;
                let verstaendnis = matches!(
                    t.fehler,
                    Some(
                        ProbeFehlertyp::Modell
                            | ProbeFehlertyp::Gueltigkeit
                            | ProbeFehlertyp::Konzept
                    )
                );
                let gut = anteil >= PROBE_SCHWACH
                    && (!verstaendnis || anteil >= PROBE_SCHWACH_VERSTAENDNIS);
                if gut {
                    PostenStand::Allein
                } else if erreicht > 0.0 {
                    PostenStand::MitHilfe
                } else {
                    PostenStand::Offen
                }
            } else {
                PostenStand::Offen
            };
            teile
                .entry((pruefung, t.nr))
                .and_modify(|x| *x = (*x).max(s))
                .or_insert(s);
        }
    }

    (abgegeben, teile)
}

// ---------------------------------------------------------------------------
// Public entry points: single items and full plan progress
// ---------------------------------------------------------------------------

/// Computed state of one posten from vault logs.
pub fn posten_stand(vault: &Vault, posten: &Posten) -> Result<PostenStand> {
    Ok(Belege::laden(vault)?.posten_stand(posten))
}

/// Computed state of one sheet/exam part `(pruefung, nr)` from vault logs (reusable by F1).
pub fn teilaufgabe_stand(vault: &Vault, pruefung: Id, nr: &str) -> Result<PostenStand> {
    Ok(Belege::laden(vault)?.teilaufgabe_stand(pruefung, nr))
}

/// Computed state of one lesson or task from vault logs (reusable by F1).
pub fn lektion_stand(vault: &Vault, lektion: Id) -> Result<PostenStand> {
    Ok(Belege::laden(vault)?.lektion_stand(lektion))
}

/// Computed state of one topic from vault logs (reusable by F1).
pub fn thema_stand(vault: &Vault, thema: Id) -> Result<PostenStand> {
    Ok(Belege::laden(vault)?.thema_stand(thema))
}

/// Target vs. actual of a plan on `tag`: per week, per subject, and milestones. Subjects paused
/// on `tag` are excluded from target and actual and listed in `pausierte_faecher`.
pub fn fortschritt(vault: &Vault, plan: &Plan, tag: NaiveDate) -> Result<PlanFortschritt> {
    let belege = Belege::laden(vault)?;
    Ok(fortschritt_mit(&belege, plan, tag))
}

pub(crate) fn fortschritt_mit(belege: &Belege, plan: &Plan, tag: NaiveDate) -> PlanFortschritt {
    let mut pausierte_faecher = Vec::new();
    for w in &plan.wochen {
        for f in &w.faecher {
            if belege.ist_pausiert(f.fach, tag) && !pausierte_faecher.contains(&f.fach) {
                pausierte_faecher.push(f.fach);
            }
        }
    }

    let wochen: Vec<WocheFortschritt> = plan
        .wochen
        .iter()
        .map(|w| belege.woche_fortschritt(plan.id, w, tag))
        .collect();

    let mut je_fach: Vec<FachFortschritt> = Vec::new();
    for w in &wochen {
        let bis_heute = w.ab <= tag;
        for f in &w.faecher {
            match je_fach.iter_mut().find(|s| s.fach == f.fach) {
                Some(s) => {
                    s.soll_lerntage += f.soll_lerntage;
                    s.ist_lerntage += f.ist_lerntage;
                    s.offen_lerntage += f.offen_lerntage;
                    if bis_heute {
                        s.offen_bis_heute_lerntage += f.offen_lerntage;
                    }
                    s.posten_gesamt += f.gesamt;
                    s.posten_ist += f.ist_posten;
                    s.posten_allein += f.allein;
                    s.posten_mit_hilfe += f.mit_hilfe;
                    s.posten_offen += f.offen;
                }
                None => je_fach.push(FachFortschritt {
                    fach: f.fach,
                    soll_lerntage: f.soll_lerntage,
                    ist_lerntage: f.ist_lerntage,
                    offen_lerntage: f.offen_lerntage,
                    offen_bis_heute_lerntage: if bis_heute { f.offen_lerntage } else { 0.0 },
                    posten_gesamt: f.gesamt,
                    posten_ist: f.ist_posten,
                    posten_allein: f.allein,
                    posten_mit_hilfe: f.mit_hilfe,
                    posten_offen: f.offen,
                    anteil_allein: 0.0,
                }),
            }
        }
    }
    for s in &mut je_fach {
        s.anteil_allein = if s.posten_gesamt > 0 {
            s.posten_allein as f64 / s.posten_gesamt as f64
        } else {
            0.0
        };
    }

    let meilensteine = plan
        .meilensteine
        .iter()
        .map(|m| {
            let mut gesamt = 0;
            let mut ist = 0.0;
            let mut allein = 0;
            for w in wochen.iter().filter(|w| w.ab <= m.tag) {
                gesamt += w.posten_gesamt;
                ist += w.posten_ist;
                allein += w.posten_allein;
            }
            MeilensteinFortschritt {
                tag: m.tag,
                titel: m.titel.clone(),
                bedingung: m.bedingung.clone(),
                tage_bis: (m.tag - tag).num_days(),
                posten_gesamt: gesamt,
                posten_ist: ist,
                posten_allein: allein,
                erfuellt: gesamt > 0 && allein == gesamt,
            }
        })
        .collect();

    let soll_lerntage: f64 = wochen.iter().map(|w| w.soll_lerntage).sum();
    let ist_lerntage: f64 = wochen.iter().map(|w| w.ist_lerntage).sum();
    let offen_lerntage = (soll_lerntage - ist_lerntage).max(0.0);
    let posten_gesamt: usize = wochen.iter().map(|w| w.posten_gesamt).sum();
    let posten_ist: f64 = wochen.iter().map(|w| w.posten_ist).sum();
    let posten_allein: usize = wochen.iter().map(|w| w.posten_allein).sum();
    let posten_mit_hilfe: usize = wochen.iter().map(|w| w.posten_mit_hilfe).sum();
    let posten_offen: usize = wochen.iter().map(|w| w.posten_offen).sum();

    PlanFortschritt {
        plan: plan.id,
        tag,
        wochen,
        je_fach,
        pausierte_faecher,
        meilensteine,
        soll_lerntage,
        ist_lerntage,
        offen_lerntage,
        posten_gesamt,
        posten_ist,
        posten_allein,
        posten_mit_hilfe,
        posten_offen,
    }
}

// ---------------------------------------------------------------------------
// End-of-week proposal (Testpunkt 14)
// ---------------------------------------------------------------------------

/// Last learning day of a week (`Ganz` or `Halb`), or the last listed day / Sunday if none.
pub fn letzter_lerntag(woche: &Woche) -> NaiveDate {
    woche
        .tage
        .iter()
        .filter(|(_, a)| a.lerntage() > 0.0)
        .map(|(d, _)| *d)
        .max()
        .or_else(|| woche.tage.keys().max().copied())
        .unwrap_or_else(|| woche.ab + Duration::days(6))
}

/// End-of-week proposal on `tag`: returns `Some` only when `tag` is on or after the current
/// week's last learning day and open work remains among non-paused subjects. Never writes to disk.
pub fn wochenende_vorschlag(
    vault: &Vault,
    plan: &Plan,
    tag: NaiveDate,
) -> Result<Option<WochenendeVorschlag>> {
    let Some(w) = plan.woche(tag) else {
        return Ok(None);
    };
    if tag < letzter_lerntag(w) {
        return Ok(None);
    }
    wochen_rest_vorschlag(vault, plan, w.ab, tag)
}

/// Rest proposal for a specific week `woche_ab` evaluated on `tag` (ignoring whether `tag` has
/// reached the last learning day). Returns `None` if the week has no remaining active work.
pub fn wochen_rest_vorschlag(
    vault: &Vault,
    plan: &Plan,
    woche_ab: NaiveDate,
    tag: NaiveDate,
) -> Result<Option<WochenendeVorschlag>> {
    let Some(idx) = plan.wochen.iter().position(|w| w.ab == woche_ab) else {
        return Ok(None);
    };
    let belege = Belege::laden(vault)?;
    let wf = belege.woche_fortschritt(plan.id, &plan.wochen[idx], tag);

    let faecher: Vec<FachRest> = wf
        .faecher
        .iter()
        .filter_map(|f| {
            let posten: Vec<RestPosten> = f
                .posten
                .iter()
                .filter(|p| p.stand != PostenStand::Allein)
                .map(|p| RestPosten {
                    id: p.id,
                    stand: p.stand,
                })
                .collect();
            (!posten.is_empty()).then_some(FachRest {
                fach: f.fach,
                offen_lerntage: f.offen_lerntage,
                posten,
            })
        })
        .collect();
    if faecher.is_empty() {
        return Ok(None);
    }

    let rest_lerntage: f64 = faecher.iter().map(|f| f.offen_lerntage).sum();
    let verschieben = baue_verschieben(plan, idx, &faecher);
    let streichen = baue_streichen(plan, idx, &faecher, &belege, tag, rest_lerntage);

    let empfehlung = match (&verschieben, &streichen) {
        (Some(v), _) if !v.naechste_woche_ueberbucht => WochenendeEmpfehlung::Verschieben,
        (_, Some(_)) => WochenendeEmpfehlung::Streichen,
        _ => WochenendeEmpfehlung::Klaeren,
    };

    Ok(Some(WochenendeVorschlag {
        woche: woche_ab,
        letzter_lerntag: letzter_lerntag(&plan.wochen[idx]),
        rest_lerntage,
        faecher,
        empfehlung,
        verschieben,
        streichen,
    }))
}

/// Round to nearest half learning day (`pruefe_plan` requires multiples of 0.5).
fn runde_halbe(x: f64) -> f64 {
    (x * 2.0).round().max(0.0) / 2.0
}

fn baue_verschieben(plan: &Plan, idx: usize, faecher: &[FachRest]) -> Option<VerschiebeOption> {
    let next_idx = idx + 1;
    let next_vorher = plan.wochen.get(next_idx)?;
    let naechste_woche_puffer = wochen_auslastung(next_vorher).puffer;

    let mut nachher = plan.clone();
    verschiebe_rest_in(&mut nachher, idx, next_idx, faecher, &HashSet::new());

    let next_nachher = wochen_auslastung(&nachher.wochen[next_idx]);
    let naechste_woche_ueberbucht = next_nachher.lage == AuslastungsLage::Ueberbucht;
    let vergleich = vergleichen(Some(plan), &nachher);
    Some(VerschiebeOption {
        nach_woche: next_vorher.ab,
        naechste_woche_puffer,
        naechste_woche_ueberbucht,
        nachher,
        vergleich,
    })
}

fn verschiebe_rest_in(
    plan: &mut Plan,
    von_idx: usize,
    nach_idx: usize,
    faecher: &[FachRest],
    ueberspringen: &HashSet<Id>,
) {
    for fr in faecher {
        let zu_schieben: HashSet<Id> = fr
            .posten
            .iter()
            .map(|p| p.id)
            .filter(|id| !ueberspringen.contains(id))
            .collect();
        if zu_schieben.is_empty() {
            continue;
        }
        let mut verschobene = Vec::new();
        let mut tage = 0.0;
        if let Some(fw) = plan.wochen[von_idx]
            .faecher
            .iter_mut()
            .find(|f| f.fach == fr.fach)
        {
            let gesamt_vor = fw.posten.len().max(1);
            let anteil = zu_schieben.len() as f64 / gesamt_vor as f64;
            tage = runde_halbe(fw.lerntage * anteil).min(fw.lerntage);
            fw.lerntage = (fw.lerntage - tage).max(0.0);
            let mut behalten = Vec::new();
            for mut p in fw.posten.drain(..) {
                if zu_schieben.contains(&p.id) {
                    // The previous calendar date belongs to the source week; pruefe_plan rejects dates outside the target week.
                    p.tag = None;
                    verschobene.push(p);
                } else {
                    behalten.push(p);
                }
            }
            fw.posten = behalten;
        }
        plan.wochen[von_idx]
            .faecher
            .retain(|f| !f.posten.is_empty() || f.lerntage > 0.0);

        if verschobene.is_empty() {
            continue;
        }
        match plan.wochen[nach_idx]
            .faecher
            .iter_mut()
            .find(|f| f.fach == fr.fach)
        {
            Some(fw) => {
                fw.lerntage += tage;
                // Leftover from the previous week goes first.
                verschobene.append(&mut fw.posten);
                fw.posten = verschobene;
            }
            None => plan.wochen[nach_idx].faecher.push(FachWoche {
                fach: fr.fach,
                lerntage: tage,
                posten: verschobene,
                weitere: Default::default(),
            }),
        }
    }
}

fn baue_streichen(
    plan: &Plan,
    idx: usize,
    faecher: &[FachRest],
    belege: &Belege,
    tag: NaiveDate,
    ziel_tage: f64,
) -> Option<StreichOption> {
    if plan.streichen.is_empty() {
        return None;
    }

    let mut nachher = plan.clone();
    let mut schritte = Vec::new();
    let mut gestrichen = Vec::new();
    let mut gestrichen_set = HashSet::new();
    let mut hinweise = Vec::new();
    let mut geaenderte_faecher: HashSet<(usize, Id)> = HashSet::new();
    let mut frei_tage = 0.0;
    let bedarf = ziel_tage;

    for step in &plan.streichen {
        if step.posten.is_empty() {
            hinweise.push(step.text.clone());
            continue;
        }
        if frei_tage + 1e-9 >= bedarf && !gestrichen.is_empty() {
            continue;
        }
        let mut step_traf = false;
        for &pid in &step.posten {
            if gestrichen_set.contains(&pid) {
                continue;
            }
            // Locate the posten in `nachher`, skipping paused subjects and already-done posten.
            let treffer = nachher.wochen.iter().enumerate().find_map(|(wi, w)| {
                w.faecher.iter().enumerate().find_map(|(fi, f)| {
                    if belege.ist_pausiert(f.fach, tag) {
                        return None;
                    }
                    f.posten
                        .iter()
                        .position(|p| p.id == pid && belege.posten_stand(p) != PostenStand::Allein)
                        .map(|pi| (wi, fi, pi))
                })
            });
            let Some((wi, fi, pi)) = treffer else {
                continue;
            };
            let fw = &mut nachher.wochen[wi].faecher[fi];
            let fach_id = fw.fach;
            let gesamt = fw.posten.len().max(1);
            // Count the unrounded share per posten; round quotas in `nachher` to half-days once done.
            let abzug = (fw.lerntage / gesamt as f64).min(fw.lerntage);
            fw.lerntage = (fw.lerntage - abzug).max(0.0);
            fw.posten.remove(pi);
            if fw.posten.is_empty() {
                nachher.wochen[wi].faecher.remove(fi);
            } else {
                geaenderte_faecher.insert((wi, fach_id));
            }
            frei_tage += abzug;
            gestrichen.push(pid);
            gestrichen_set.insert(pid);
            step_traf = true;
        }
        if step_traf {
            schritte.push(step.text.clone());
        }
    }

    for (wi, fach_id) in geaenderte_faecher {
        if let Some(fw) = nachher.wochen[wi]
            .faecher
            .iter_mut()
            .find(|f| f.fach == fach_id)
        {
            fw.lerntage = runde_halbe(fw.lerntage);
        }
    }

    if gestrichen.is_empty() && hinweise.is_empty() {
        return None;
    }

    if gestrichen.is_empty() {
        return Some(StreichOption {
            schritte,
            gestrichene_posten: gestrichen,
            hinweise,
            nachher: None,
            vergleich: None,
        });
    }

    // Keep `streichen` references valid for `pruefe_plan`: drop removed posten IDs and any
    // step whose posten were all dropped.
    nachher.streichen.retain_mut(|s| {
        if s.posten.is_empty() {
            return true;
        }
        s.posten.retain(|id| !gestrichen_set.contains(id));
        !s.posten.is_empty()
    });

    // Move any remaining un-dropped rest from this week to next week if one exists.
    if idx + 1 < nachher.wochen.len() {
        verschiebe_rest_in(&mut nachher, idx, idx + 1, faecher, &gestrichen_set);
    }

    let vergleich = vergleichen(Some(plan), &nachher);
    Some(StreichOption {
        schritte,
        gestrichene_posten: gestrichen,
        hinweise,
        nachher: Some(nachher),
        vergleich: Some(vergleich),
    })
}

#[cfg(test)]
#[path = "fortschritt_tests.rs"]
mod tests;

#[cfg(test)]
mod reset_tests {
    use chrono::{DateTime, FixedOffset, NaiveDate};
    use serde_json::json;

    use super::*;
    use crate::atomic::write_atomic;
    use crate::blatt::{self, TeilStand};
    use crate::frontmatter::{self, Document};
    use crate::plan::{FachWoche, Hintergrund, Plan, Posten, Tagesart, Weitere, Woche};
    use crate::{log, slug, zuruecksetzen};

    fn zeit(s: &str) -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339(s).unwrap()
    }

    fn tag(s: &str) -> NaiveDate {
        s.parse().unwrap()
    }

    fn fach(v: &Vault, name: &str) -> Id {
        let id = Id::new();
        let d = v.path("faecher").join(format!("{id}-{}", slug::slug(name)));
        std::fs::create_dir_all(&d).unwrap();
        frontmatter::write(&d.join("fach.md"), &Document::new(id, "fach", name)).unwrap();
        id
    }

    fn fach_ordner(v: &Vault, fach_id: Id) -> std::path::PathBuf {
        let prefix = fach_id.to_string();
        std::fs::read_dir(v.path("faecher"))
            .unwrap()
            .filter_map(|e| e.ok().map(|e| e.path()))
            .find(|p| {
                p.file_name()
                    .is_some_and(|n| n.to_string_lossy().starts_with(&prefix))
            })
            .unwrap()
    }

    fn lektion(v: &Vault, fach_id: Id, name: &str) -> Id {
        let id = Id::new();
        let d = fach_ordner(v, fach_id).join("lektionen");
        std::fs::create_dir_all(&d).unwrap();
        let mut doc = Document::new(id, "lektion", name);
        doc.set("fach", fach_id.to_string());
        frontmatter::write(&d.join(slug::file_name(&id, name)), &doc).unwrap();
        id
    }

    fn blatt_anlegen(v: &Vault, fach_id: Id, titel: &str) -> Id {
        let id = Id::new();
        let d = fach_ordner(v, fach_id).join("pruefungen");
        std::fs::create_dir_all(&d).unwrap();
        let yaml = format!(
            "---\nid: {id}\ntyp: pruefung\nschema: 1\ntitel: {titel}\nfach: {fach_id}\n\
             art: uebung\nteilaufgaben:\n- nr: '1.1'\n  punkte: 1\n---\n"
        );
        write_atomic(&d.join(slug::file_name(&id, titel)), yaml.as_bytes()).unwrap();
        id
    }

    fn altpruefung(v: &Vault, fach_id: Id, titel: &str) -> Id {
        let id = Id::new();
        let d = fach_ordner(v, fach_id).join("pruefungen");
        std::fs::create_dir_all(&d).unwrap();
        let yaml = format!(
            "---\nid: {id}\ntyp: pruefung\nschema: 1\ntitel: {titel}\nfach: {fach_id}\n\
             art: pruefung\ndauer: 90\nmax: 10\nunberuehrt: false\n\
             teilaufgaben:\n- nr: '1'\n  punkte: 10\n---\n"
        );
        write_atomic(&d.join(slug::file_name(&id, titel)), yaml.as_bytes()).unwrap();
        id
    }

    fn log_event(v: &Vault, ordner: &str, mut val: serde_json::Value) {
        let obj = val.as_object_mut().unwrap().clone();
        log::append(&v.path(ordner), "pc", obj).unwrap();
    }

    fn posten_leer() -> Posten {
        Posten {
            id: Id::new(),
            thema: None,
            lektion: None,
            pruefung: None,
            nr: None,
            datei: None,
            seite: None,
            text: None,
            tag: None,
            farbe: None,
            zeichen: None,
            weitere: Weitere::new(),
        }
    }

    #[test]
    fn plan_fortschritt_beruecksichtigt_zuruecksetzen_und_zaehlt_danach_neu() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();

        let f_reset = fach(&v, "Mechanik");
        let f_bleibt = fach(&v, "Optik");

        let lek = lektion(&v, f_reset, "Lagrange");
        let uebung = blatt_anlegen(&v, f_reset, "Blatt 1");
        let exam = altpruefung(&v, f_reset, "Klausur 2024");
        let lek_bleibt = lektion(&v, f_bleibt, "Wellen");

        let p_lek = Posten {
            lektion: Some(lek),
            ..posten_leer()
        };
        let p_ueb = Posten {
            pruefung: Some(uebung),
            nr: Some("1.1".into()),
            ..posten_leer()
        };
        let p_exam = Posten {
            pruefung: Some(exam),
            ..posten_leer()
        };
        let p_bleibt = Posten {
            lektion: Some(lek_bleibt),
            ..posten_leer()
        };

        let plan = Plan {
            id: Id::new(),
            titel: "Semesterplan".into(),
            wochen: vec![Woche {
                ab: tag("2026-12-07"),
                titel: None,
                tage: [(tag("2026-12-07"), Tagesart::Ganz)].into_iter().collect(),
                faecher: vec![
                    FachWoche {
                        fach: f_reset,
                        lerntage: 3.0,
                        posten: vec![p_lek.clone(), p_ueb.clone(), p_exam.clone()],
                        weitere: Weitere::new(),
                    },
                    FachWoche {
                        fach: f_bleibt,
                        lerntage: 1.0,
                        posten: vec![p_bleibt.clone()],
                        weitere: Weitere::new(),
                    },
                ],
                weitere: Weitere::new(),
            }],
            meilensteine: Vec::new(),
            streichen: Vec::new(),
            hintergrund: Hintergrund::default(),
            text: String::new(),
        };

        // Completions before reset.
        log_event(
            &v,
            "fortschritt",
            json!({"art": "stufe", "objekt": lek.to_string(), "stufe": "A", "grund": "test", "t": "2026-12-07T09:00:00+01:00"}),
        );
        log_event(
            &v,
            "fortschritt",
            json!({"art": "stufe", "objekt": lek_bleibt.to_string(), "stufe": "A", "grund": "test", "t": "2026-12-07T09:05:00+01:00"}),
        );
        blatt::stand_setzen(
            &v,
            &uebung.to_string(),
            "1.1",
            TeilStand::Allein,
            zeit("2026-12-07T10:00:00+01:00"),
        )
        .unwrap();
        let probe1 = Id::new();
        log_event(
            &v,
            "sitzungen",
            json!({"art": "probe_start", "probe": probe1.to_string(), "pruefung": exam.to_string(), "limit_min": 90, "t": "2026-12-07T11:00:00+01:00"}),
        );
        log_event(
            &v,
            "sitzungen",
            json!({"art": "probe_abgabe", "probe": probe1.to_string(), "t": "2026-12-07T12:00:00+01:00"}),
        );

        let vor = fortschritt(&v, &plan, tag("2026-12-07")).unwrap();
        assert_eq!(vor.je_fach[0].posten_allein, 3);
        assert_eq!(vor.je_fach[1].posten_allein, 1);

        // Reset learning state for `f_reset`.
        zuruecksetzen::zuruecksetzen(
            &v,
            &zuruecksetzen::Auswahl {
                fach: Some(f_reset),
                vor: None,
                verlauf: false,
            },
            zeit("2026-12-08T10:00:00+01:00"),
        )
        .unwrap();

        let nach_reset = fortschritt(&v, &plan, tag("2026-12-08")).unwrap();
        assert_eq!(nach_reset.je_fach[0].posten_allein, 0);
        assert_eq!(nach_reset.je_fach[0].posten_offen, 3);
        assert_eq!(posten_stand(&v, &p_lek).unwrap(), PostenStand::Offen);
        assert_eq!(posten_stand(&v, &p_ueb).unwrap(), PostenStand::Offen);
        assert_eq!(posten_stand(&v, &p_exam).unwrap(), PostenStand::Offen);
        // Other subject remains untouched.
        assert_eq!(nach_reset.je_fach[1].posten_allein, 1);
        assert_eq!(posten_stand(&v, &p_bleibt).unwrap(), PostenStand::Allein);

        // New completions after the reset count again.
        log_event(
            &v,
            "fortschritt",
            json!({"art": "stufe", "objekt": lek.to_string(), "stufe": "A", "grund": "test", "t": "2026-12-09T09:00:00+01:00"}),
        );
        blatt::stand_setzen(
            &v,
            &uebung.to_string(),
            "1.1",
            TeilStand::Allein,
            zeit("2026-12-09T10:00:00+01:00"),
        )
        .unwrap();
        let probe2 = Id::new();
        log_event(
            &v,
            "sitzungen",
            json!({"art": "probe_start", "probe": probe2.to_string(), "pruefung": exam.to_string(), "limit_min": 90, "t": "2026-12-09T11:00:00+01:00"}),
        );
        log_event(
            &v,
            "sitzungen",
            json!({"art": "probe_abgabe", "probe": probe2.to_string(), "t": "2026-12-09T12:00:00+01:00"}),
        );

        let nach_neu = fortschritt(&v, &plan, tag("2026-12-09")).unwrap();
        assert_eq!(nach_neu.je_fach[0].posten_allein, 3);
        assert_eq!(posten_stand(&v, &p_lek).unwrap(), PostenStand::Allein);
        assert_eq!(posten_stand(&v, &p_ueb).unwrap(), PostenStand::Allein);
        assert_eq!(posten_stand(&v, &p_exam).unwrap(), PostenStand::Allein);
    }
}

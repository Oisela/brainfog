use super::*;
use serde_json::json;

fn time(value: &str) -> DateTime<FixedOffset> {
    DateTime::parse_from_rfc3339(value).unwrap()
}

#[test]
fn counts_todays_evidence_and_names_the_latest_success_in_the_work_phase() {
    let events = [
        json!({"art":"wb_plan", "plan":"p", "blatt":"Blatt 5.pdf",
               "schritte":[{"titel":"Aufgabe 2"}, {"titel":"Aufgabe 4"}],
               "t":"2026-11-26T18:00:00+01:00"}),
        json!({"art":"wb_ansatz", "plan":"p", "schritt":0, "hilfe":0, "urteil":"allein",
               "t":"2026-11-27T03:59:59+01:00"}),
        json!({"art":"wb_ansatz", "plan":"p", "schritt":0, "hilfe":0, "urteil":"allein",
               "t":"2026-11-27T04:00:00+01:00"}),
        json!({"art":"wb_ansatz", "plan":"p", "schritt":1, "hilfe":0, "urteil":"allein",
               "t":"2026-11-27T08:04:00+01:00"}),
        json!({"art":"wb_ansatz", "plan":"p", "schritt":0, "teil":1, "hilfe":0, "urteil":"uebersprungen",
               "t":"2026-11-27T08:05:00+01:00"}),
        json!({"art":"wb_teilaufgabe", "plan":"p", "schritt":0, "teil":1, "hilfe":0,
               "t":"2026-11-27T08:06:00+01:00"}),
        json!({"art":"wb_teilaufgabe", "plan":"p", "schritt":1, "teil":0, "hilfe":0, "angetippt":true,
               "t":"2026-11-27T08:07:00+01:00"}),
        json!({"art":"wb_ansatz", "plan":"p", "schritt":0, "hilfe":0, "urteil":"allein",
               "t":"2026-11-27T09:00:01+01:00"}),
    ]
    .map(|event| event.as_object().unwrap().clone());

    let work_started = time("2026-11-27T08:00:00+01:00");
    let before_tap = summarize(&events, time("2026-11-27T08:06:59+01:00"), work_started);
    assert_eq!((before_tap.allein, before_tap.gesamt), (2, 4));
    assert_eq!(
        before_tap.satz.as_deref(),
        Some("Den Anfang hast du allein gefunden (Blatt 5, Aufgabe 4).")
    );

    let now = time("2026-11-27T09:00:00+01:00");
    let result = summarize(&events, now, work_started);
    assert_eq!((result.allein, result.gesamt), (3, 5));
    assert_eq!(
        result.satz.as_deref(),
        Some("Du hast eine Teilaufgabe allein durchgerechnet (Blatt 5, Aufgabe 4).")
    );

    let result = summarize(&events, now, time("2026-11-27T08:10:00+01:00"));
    assert_eq!((result.allein, result.gesamt), (3, 5));
    assert_eq!(result.satz, None);
}

#[test]
fn guided_parts_do_not_count_as_alone_and_legacy_parts_still_count() {
    let events = [
        json!({"art":"wb_plan", "plan":"p", "selbst":false, "t":"2026-11-27T07:00:00+01:00"}),
        json!({"art":"wb_teilaufgabe", "plan":"p", "schritt":0, "hilfe":0, "t":"2026-11-27T07:01:00+01:00"}),
        json!({"art":"wb_selbst", "plan":"p", "selbst":true, "t":"2026-11-27T07:02:00+01:00"}),
        json!({"art":"wb_teilaufgabe", "plan":"p", "schritt":1, "hilfe":0, "t":"2026-11-27T07:03:00+01:00"}),
    ]
    .map(|event| event.as_object().unwrap().clone());
    let result = summarize(
        &events,
        time("2026-11-27T09:00:00+01:00"),
        time("2026-11-27T07:00:00+01:00"),
    );
    assert_eq!((result.allein, result.gesamt), (1, 2));
    assert_eq!(
        result.satz.as_deref(),
        Some("Du hast eine Teilaufgabe allein durchgerechnet.")
    );
}

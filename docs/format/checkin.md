# Check-in und Check-out (0.8.20)

Format aus 0.8.20, G1 (Typen: `lern_core::checkin`), wann sie kommen und was sie anbieten ab D1 und D2. Additiv, keine Versionserhöhung. Den Tag plant der Nutzer nur hier; alles andere sind Wochen im [Plan](plan.md).

Ein **Punkt** des Tages ist eine ID: ein Posten des Plans, ein To-do oder eine Frist (siehe [To-dos und Fristen](todos.md)) oder ein Blatt mit Abgabe (ID der `pruefung`). Alle sind ULIDs; wer liest, sucht die ID in dieser Reihenfolge. Was geplant und was geschafft war, steht so im Log; daraus lässt sich später zählen, wie gut die Tagespläne aufgehen.

## Check-in (`journal/`)

```json
{"art":"checkin","geraet":"pc","punkte":["01KB6X6K0M4R0B9D6N2Q3S5T72","01KB6X6K0M4R0B9D6N2Q3S5T7A"],"t":"2026-12-09T08:40:00+01:00","tag":"2026-12-09"}
```

- **`{art:"checkin", tag, punkte}`:** „Dein Tag“ nach „Passt so“. `tag` ist der Lerntag (`heute::lerntag`), `punkte` die gewählten Punkte in ihrer Reihenfolge, ohne doppelte.
- **Einmal je Lerntag** (D1): Gibt es für den Lerntag schon einen Check-in, kommt er nicht noch einmal (Absturz, Neustart). Mehrere an einem Tag: der jüngste gilt.

## Check-out (`journal/`)

```json
{"art":"checkout","geraet":"pc","geschafft":["01KB6X6K0M4R0B9D6N2Q3S5T72"],"morgen":["01KB6X6K0M4R0B9D6N2Q3S5T7A"],"notiz":"Kapitel 3 noch einmal ansehen.","t":"2026-12-09T21:30:00+01:00","tag":"2026-12-09"}
```

- **`{art:"checkout", tag, notiz?, geschafft, morgen}`:** „Schluss für heute“. `tag` ist der Lerntag, `notiz` die Antwort auf „Willst du dir etwas vormerken?“ (getrimmt, höchstens 500 Zeichen, `heute::MAX_SATZ_ZEICHEN`; längere werden abgelehnt, leer fehlt sie), `geschafft` die Punkte, die der Check-out als geschafft zeigte (eine Momentaufnahme fürs Gehirn; was erledigt ist, rechnet der Kern weiter aus den Logs), `morgen` der Plan für den nächsten Lerntag. Der Check-in am nächsten Morgen wählt `morgen` vor und zeigt `notiz`.
- **Gleiche `art` wie 0.8.7:** Alte Zeilen `{art:"checkout", satz?}` (siehe [Heute](heute.md#checkout-am-abend-journal-087)) bleiben lesbar: Ihr Tag ist der Lerntag von `t`, `geschafft` und `morgen` sind leer, `satz` bleibt die Antwort auf „Was war verwirrend?“. Neue Zeilen schreiben kein `satz` mehr. Für die Ruhe bis morgen zählt jede Zeile wie bisher.
- **Unlesbar heißt: übersprungen.** Ein `tag`, der kein Datum ist, oder eine Liste mit etwas, das keine ID ist, macht die Zeile unlesbar; `lern pruefe` meldet sie als Warnung.

## Im Kern

`checkin::checkin_schreiben`, `checkin::checkout_schreiben` schreiben die Zeilen, `checkin::lesen(events)` gibt alle lesbaren Check-ins und Check-outs in Log-Reihenfolge. Wann sie kommen, was sie vorschlagen und was die Ruhe bewirkt, steht in `heute` (D1, D2).

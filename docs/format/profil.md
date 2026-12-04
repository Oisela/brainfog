# Lernprofil

Additiv seit 6. 11., keine Versionserhöhung. Das Lernprofil sagt einem Tutor außerhalb der App (Claude.ai über die MCP-Brücke), wie der Lernende lernen will. Es ist eine Lernanpassung, keine Diagnose, und es liegt nur im privaten Vault, nie im Code-Repo.

## Datei
`profil/lernprofil.md`, eine Datei je Vault, optional.

```markdown
---
id: <ULID>
typ: profil
schema: 1
titel: Lernprofil
stand: 2026-11-06
---
## Gespräch
- Richtige eigene Erklärungen kurz bestätigen, nur Fehler aufgreifen.
…
```

- **Frontmatter:** `id`, `typ: profil`, `schema`, `titel` wie bei jedem Objekt, `stand` optional (Tag der letzten Änderung).
- **Text:** Markdown, kurze Abschnitte mit Stichpunkten, die Wünsche in der Form „so machen“. Höchstens 32 KiB, denn es geht in jedes Gespräch mit.
- **Nicht hinein:** Gesundheitsangaben, Diagnosen, Namen anderer, Zugangsdaten. Der beobachtete Lernstand gehört nicht hierher, der wird aus den Logs gerechnet ([Lernstand](lernstand.md)).

## Abschnitt „Ausdrücke“ (additiv seit 0.8.18)
Optional. Kürzel und Sprechweisen des Lernenden, damit jede KI ihn versteht, z. B. `- Blatt = Übungsblatt`. Die Kürzel der Fächer gehören nicht hierher, sie kommen aus `kurz` der Fächer ([Felder](felder.md)).

## Wer liest es
`tutor_anleitung` (`gefuehrt::anleitung`, Feld `profil`, der Text ohne Frontmatter). Fehlt die Datei, fehlt das Feld, still.

**Kurzgedächtnis (0.8.18):** Jede KI der App (freier Tutor, Abo, Gemini Live, Lektion, Übung) bekommt einen kurzen Block, als Daten: die Fächer, die nicht pausiert sind, als „Kürzel = Titel“, dazu aus dem Lernprofil die Abschnitte „Gespräch“ und „Ausdrücke“ (`gedaechtnis::block`). Höchstens 2 KiB; Längeres wird an einer Zeilengrenze gekürzt und mit „… (gekürzt)“ markiert, nie ein Fehler. Ein kaputtes Profil kostet hier nur seine Abschnitte, die Fächer kommen trotzdem. `tutor_anleitung` liefert denselben Block im Feld `gedaechtnis`, damit Claude.ai und die App gleich viel wissen. Nichts davon wird gespeichert. Ist sie kaputt (kein Frontmatter, `typ` nicht `profil`, zu groß), ist das ein Fehler wie bei einem kaputten Prompt, kein stiller Rückfall. Die App selbst zeigt und ändert es nicht; geändert wird es von Hand oder über den Vault-Git.

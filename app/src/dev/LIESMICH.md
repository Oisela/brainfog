# Varianten (nur im UI-Entwicklermodus)

Vorschläge für die Oberfläche stehen nebeneinander im Code, der Test-Vault-Streifen schaltet um.

```tsx
<Varianten id="oberleiste" namen={["schmal", "hell", "mit Suche"]}>
  <A />
  <B />
  <C />
</Varianten>
```

Für Kleinigkeiten (eine Klasse, ein Text) der Hook: `const n = useVariante("oberleiste", 3)`.

- Im Streifen steht je sichtbarer id „id: 1 2 3“, der Name als Tooltip. Alt+1 bis Alt+4 schaltet die zuletzt dazugekommene um.
- Die Wahl bleibt je id im `localStorage`.
- Ohne Dev-Server (`import.meta.env.DEV`) wird immer Variante 1 gezeigt, ohne Umschalter.

## Regeln

- Vorschläge immer mit `<Varianten>` zeigen, höchstens 4.
- Nach des Nutzers Wahl bleibt nur die gewählte, `<Varianten>` kommt wieder weg.
- Kein `<Varianten>` in einem PR nach main, außer in diesem Baustein selbst.

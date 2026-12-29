#!/usr/bin/env bash
# CSS-Wächter (UI-PRUEFE): prüft CSS-Regeln gegen Höchststände in scripts/ui-pruefe.grenzen.
# Schlägt fehl, wenn ein Stand steigt; meldet, wenn einer sinkt.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
GRENZEN_DATEI="${GRENZEN_DATEI:-$REPO_ROOT/scripts/ui-pruefe.grenzen}"

# Argumente verarbeiten (--grenzen=... oder Zielpfade)
PFADE=()
while [ $# -gt 0 ]; do
  case "$1" in
    --grenzen=*)
      GRENZEN_DATEI="${1#*=}"
      shift
      ;;
    --grenzen)
      GRENZEN_DATEI="$2"
      shift 2
      ;;
    *)
      PFADE+=("$1")
      shift
      ;;
  esac
done

if [ ! -f "$GRENZEN_DATEI" ]; then
  echo "Fehler: Grenzendatei '$GRENZEN_DATEI' nicht gefunden." >&2
  exit 1
fi

# Grenzen einlesen
declare -A GRENZEN
while IFS='=' read -r key val || [ -n "$key" ]; do
  # Kommentare und Leerzeilen überspringen
  [[ "$key" =~ ^[[:space:]]*# ]] && continue
  [[ -z "${key// }" ]] && continue
  key="$(echo "$key" | tr -d '[:space:]')"
  val="$(echo "$val" | tr -d '[:space:]')"
  GRENZEN["$key"]="$val"
done < "$GRENZEN_DATEI"

# Dateien ermitteln (Standard: app/src/**/*.css ohne tokens.css)
CSS_DATEIEN=()
if [ ${#PFADE[@]} -gt 0 ]; then
  for p in "${PFADE[@]}"; do
    if [ -d "$p" ]; then
      while IFS= read -r f; do
        [[ "$f" =~ tokens\.css$ ]] && continue
        CSS_DATEIEN+=("$f")
      done < <(find "$p" -name "*.css" | sort)
    elif [ -f "$p" ]; then
      CSS_DATEIEN+=("$p")
    fi
  done
else
  while IFS= read -r f; do
    [[ "$f" =~ design/tokens\.css$ ]] && continue
    CSS_DATEIEN+=("$f")
  done < <(find "$REPO_ROOT/app/src" -name "*.css" | sort)
fi

if [ ${#CSS_DATEIEN[@]} -eq 0 ]; then
  echo "Keine CSS-Dateien gefunden."
  exit 0
fi

# Ausnahmen für position: fixed (D11: Feedback, Tutor, Diktat, Pause, Dialoge)
ist_fixed_ausnahme() {
  local datei="$1"
  case "$datei" in
    */feedback/*|*/tutor/*|*/sprache/*|*/pomodoro/pausen.css|*/bild/bild.css|*/applet/tafel-rahmen.css)
      return 0
      ;;
    *)
      return 1
      ;;
  esac
}

FEHLER=0
SENKUNGEN=0

# Comments are blanked out before matching: an issue number such as "/* #1337 */"
# would otherwise count as a hex colour. Newlines stay, so line numbers still match.
ohne_kommentare() {
  perl -0777 -pe 's{/\*.*?\*/}{ (my $k = $&) =~ s/[^\n]/ /g; $k }gse' "$1"
}

suche() {
  local f
  for f in "${CSS_DATEIEN[@]}"; do
    ohne_kommentare "$f" | grep -n -H --label="$f" -E "$1" || true
  done
}

# Custom properties count as defined when any stylesheet declares them (tokens.css included) or TS/TSX
# sets them: "--x" as a quoted name, `--x:` in a style text, `--x${n}` as a prefix.
definierte_variablen() {
  local quellen=("$REPO_ROOT/app/src")
  [ ${#PFADE[@]} -gt 0 ] && quellen+=("${PFADE[@]}")
  find "${quellen[@]}" -type f \( -name "*.css" -o -name "*.ts" -o -name "*.tsx" \) \
    ! -name "*.test.ts" ! -name "*.test.tsx" -print0 |
    xargs -0 perl -0777 -ne '
      s{/\*.*?\*/}{}gs;
      if ($ARGV =~ /\.css$/) { print "$1\n" while /(?:^|[;{\s])(--[\w-]+)\s*:/g; print "$1\n" while /\@property\s+(--[\w-]+)/g; }
      else { s{^\s*//.*$}{}gm; print "$1\n" while /(?<![\w-])(--[\w-]+)(?:["\x27`]|\s*:)/g; print "$1*\n" while /(?<![\w-])(--[\w-]+)\$\{/g; }
    ' | sort -u
}
DEFINIERT="$(definierte_variablen)"
export DEFINIERT

# The rules that need more than one line: a declaration may wrap, `!important` depends on the selector
# around it, and a variable on its definition. Prints file:line:text once per occurrence.
suche_mehrzeilig() {
  local f
  for f in "${CSS_DATEIEN[@]}"; do
    ohne_kommentare "$f" | REGEL="$1" DATEI="$f" perl -0777 -ne '
      my $css = $_;
      # Texts and data URLs are no rules of ours; blanked, so positions still match.
      if ($ENV{REGEL} ne "important") { $css =~ s{("(?:\\.|[^"\\])*"|\x27(?:\\.|[^\x27\\])*\x27)}{ (my $k = $1) =~ s/[^\n]/ /g; $k }gse; }
      sub fund {
        my ($pos, $text) = @_;
        my $zeile = 1 + (substr($css, 0, $pos) =~ tr/\n//);
        $text =~ s/\s+/ /g;
        print "$ENV{DATEI}:$zeile:$text\n";
      }
      my $regel = $ENV{REGEL};
      if ($regel eq "rem") {
        while ($css =~ /(?<![\w-])((?:(?:margin|padding|inset)(?:-[a-z]+)*|(?:row-|column-)?gap|font-size|font)\s*:[^;{}]*)/g) {
          my ($pos, $dekl) = ($-[1], $1);
          # Zero is no size: var(--x, 0rem) needs its unit inside calc().
          fund($pos, $dekl) if $dekl =~ /(?<![\w.-])-?(?=[\d.]*[1-9])(?:\d+\.?\d*|\.\d+)rem\b/;
        }
      } elsif ($regel eq "uppercase") {
        fund($-[0], $&) while $css =~ /(?<![\w-])text-transform\s*:[^;{}]*\buppercase\b/gi;
      } elsif ($regel eq "hsl") {
        fund($-[0], $&) while $css =~ /(?<![\w-])hsla?\(/gi;
      } elsif ($regel eq "var") {
        my @namen = split /\n/, $ENV{DEFINIERT};
        my %da = map { $_ => 1 } grep { !/\*$/ } @namen;
        my @anfang = map { s/\*$//r } grep { /\*$/ } @namen;
        # With a fallback, var(--x, ...) works without a definition.
        while ($css =~ /(?<![\w-])var\(\s*(--[\w-]+)\s*\)/g) {
          my ($pos, $name) = ($-[0], $1);
          fund($pos, "var($name)") unless $da{$name} || grep { index($name, $_) == 0 } @anfang;
        }
      } elsif ($regel eq "important") {
        # The blocks around the place; only those of the switch "Weniger Bewegung" may use it.
        my (@block, $start);
        $start = 0;
        while ($css =~ /"(?:\\.|[^"\\])*"|\x27(?:\\.|[^\x27\\])*\x27|[{};]|!\s*important\b/gi) {
          my ($pos, $ende, $t) = ($-[0], $+[0], $&);
          if ($t eq "{") { push @block, substr($css, $start, $pos - $start); $start = $ende; }
          elsif ($t eq "}") { pop @block; $start = $ende; }
          elsif ($t eq ";") { $start = $ende; }
          elsif ($t =~ /^!/) {
            fund($pos, substr($css, $start, $ende - $start)) unless grep { nur_ohne_bewegung($_) } @block;
          }
        }
      }
      # Every selector of the list must hang on the switch, not just one of them.
      sub nur_ohne_bewegung {
        my ($liste) = @_;
        1 while $liste =~ s/\([^()]*\)//g;
        return !grep { !/^\s*:root\[data-anim=(["\x27]?)aus\1\]/ } split /,/, $liste;
      }
    '
  done
}

pruefe_kategorie() {
  local schluessel="$1"
  local titel="$2"
  local zaehlung="$3"
  local fundstellen="$4"

  local grenze="${GRENZEN[$schluessel]:-}"
  if [ -z "$grenze" ]; then
    echo "Warnung: Keine Grenze für '$schluessel' in $GRENZEN_DATEI definiert." >&2
    return
  fi

  echo "=== $titel ($schluessel) ==="
  echo "Anzahl: $zaehlung (Grenze: $grenze)"
  if [ "$zaehlung" -gt 0 ] && [ -n "$fundstellen" ]; then
    echo "Fundstellen:"
    echo "$fundstellen"
  fi

  if [ "$zaehlung" -gt "$grenze" ]; then
    echo ">> FEHLER: Grenze überschritten für $schluessel ($zaehlung > $grenze)!" >&2
    FEHLER=$((FEHLER + 1))
  elif [ "$zaehlung" -lt "$grenze" ]; then
    echo ">> HINWEIS: Grenze gesunken für $schluessel ($zaehlung < $grenze) – bitte Grenze in $GRENZEN_DATEI anpassen."
    SENKUNGEN=$((SENKUNGEN + 1))
  fi
  echo ""
}

# Prüfregeln: Schlüssel%%Titel%%Regex%%Zählmodus (multi = jedes Vorkommen, line = Zeilen, fixed = Ausnahmen filtern,
# mehrzeilig = statt Regex der Name der Regel in suche_mehrzeilig)
REGELN=(
  "farben_hex%%Hex-Farben%%#([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b%%multi"
  "farben_rgb%%rgb()/rgba()-Farben%%\brgba?\(%%multi"
  "abstaende_px%%Rohe px-Abstände (margin/padding/gap/inset)%%(margin|padding|gap|inset)(-top|-right|-bottom|-left|-inline|-block)?:\s*[^;]*\b[0-9]+(\.[0-9]+)?px%%line"
  "schriftgroessen_px%%Rohe px-Schriftgrößen (font/font-size)%%(font-size|font):\s*[^;]*\b[0-9]+(\.[0-9]+)?px%%line"
  "z_index%%z-index mit Zahl%%\bz-index:\s*[0-9]+%%line"
  "outline_none%%outline: none / 0%%\boutline:\s*(none|0)\b%%line"
  "transition_all%%transition: all%%\btransition:\s*all\b%%line"
  "position_fixed%%position: fixed (außerhalb Ausnahmen)%%\bposition:\s*fixed\b%%fixed"
  "masse_rem%%Rohe rem-Abstände und -Schriftgrößen%%rem%%mehrzeilig"
  "grossbuchstaben%%text-transform: uppercase%%uppercase%%mehrzeilig"
  "important%%!important (außerhalb :root[data-anim=\"aus\"])%%important%%mehrzeilig"
  "farben_hsl%%hsl()/hsla()-Farben%%hsl%%mehrzeilig"
  "var_undefiniert%%var(--x) ohne Definition und ohne Ersatzwert%%var%%mehrzeilig"
)

for regel in "${REGELN[@]}"; do
  schluessel="${regel%%%%*}"
  rest="${regel#*%%}"
  titel="${rest%%%%*}"
  rest="${rest#*%%}"
  regex="${rest%%%%*}"
  modus="${rest#*%%}"
  if [ "$modus" = mehrzeilig ]; then
    funde=$(suche_mehrzeilig "$regex")
    modus=line
  else
    funde=$(suche "$regex")
  fi
  anzahl=0
  gefiltert=""

  if [ -n "$funde" ]; then
    case "$modus" in
      multi)
        anzahl=$(echo "$funde" | grep -o -E "$regex" | wc -l)
        gefiltert="$funde"
        ;;
      fixed)
        while IFS= read -r line; do
          datei="${line%%:*}"
          if ! ist_fixed_ausnahme "$datei"; then
            if [ -n "$gefiltert" ]; then
              gefiltert="${gefiltert}"$'\n'"$line"
            else
              gefiltert="$line"
            fi
            anzahl=$((anzahl + 1))
          fi
        done <<< "$funde"
        ;;
      line)
        anzahl=$(echo "$funde" | wc -l)
        gefiltert="$funde"
        ;;
    esac
  fi

  pruefe_kategorie "$schluessel" "$titel" "$anzahl" "$gefiltert"
done

# Zusammenfassung
if [ "$FEHLER" -gt 0 ]; then
  echo "CSS-Wächter FEHLGESCHLAGEN: $FEHLER Grenze(n) überschritten." >&2
  exit 1
fi

if [ "$SENKUNGEN" -gt 0 ]; then
  echo "CSS-Wächter OK, aber $SENKUNGEN Grenze(n) können gesenkt werden."
else
  echo "CSS-Wächter OK: Alle Werte innerhalb der Höchststände."
fi
exit 0

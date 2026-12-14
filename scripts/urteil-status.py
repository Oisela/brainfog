#!/usr/bin/env python3
"""Urteil wird Status (N2): macht aus einem Urteil-Kommentar im PR den Commit-Status `pruefer`.

Läuft in .github/workflows/urteil-status.yml auf issue_comment. Es zählt nur, wenn
- die Zeile die Urteil-Form hat, dieselbe, die scripts/plattform-freigabe.py liest (MERGEN nur in der
  ersten Zeile, NACHBESSERN in jeder Zeile wie in der Freigabe):
  „Urteil Prüfer: **MERGEN** (geprüft: <volle SHA>)“ oder „Urteil Leitung …: **NACHBESSERN** (geprüft: …)“,
- der Kommentar von einem erlaubten Konto kommt (Repo-Variable URTEIL_KONTEN, Standard Oisela),
- die SHA genau der aktuelle Kopf des PR ist.
Bei jedem neuen, bearbeiteten oder gelöschten Kommentar werden ALLE Kommentare des PR neu gelesen, wie in
der Freigabe: irgendein NACHBESSERN zum Kopf → failure, sonst ein MERGEN zum Kopf → success, sonst nichts
(pending, wenn gerade das letzte zählende Urteil bearbeitet oder gelöscht wurde).
Ein neuer Commit hat keinen Status, ein altes Urteil zählt also nie für ihn. Ausnahme (UE1): Ist der Kopf ein
Merge-Commit mit den Eltern A (erster Elter) und einem Commit auf main, und ist sein Baum genau der automatische
Merge (`git merge-tree --write-tree A <main-commit>`: keine Konflikte, keine Handarbeit), übernimmt er das
MERGEN von A, solange es zu A und zum Kopf kein NACHBESSERN gibt. Läuft dafür auch auf workflow_run des
PR-Prüflaufs `Namen` (UE2: pull_request_target sperrt GitHub in öffentlichen Repos). Auch eine Kette solcher
Merges übernimmt das Urteil.
Text-PR: Ändert ein PR aus diesem Repo nur Markdown unter docs/ (nicht docs/beispiel), braucht er kein Urteil
und bekommt hier `success` mit „Text-PR“, solange kein NACHBESSERN zum Kopf steht. Das setzt nur dieses Skript
von main, nie ein Lauf mit dem Code des PR: ci.yml hat dafür kein Recht mehr, Status zu schreiben.

Aufruf: urteil-status.py            (im Workflow, liest GITHUB_EVENT_PATH, setzt den Status mit gh)
        urteil-status.py --selbsttest
"""
import json
import os
import re
import subprocess
import sys

# Same shapes as URTEIL and SHA in plattform-freigabe.py, but only MERGEN/NACHBESSERN (WARTET belongs to
# stacking, which N3 drops). MERGEN needs the full SHA: a short one could match a later commit by accident.
# NACHBESSERN blocks as in the Freigabe: with a short SHA that starts the head, and without SHA until a
# later MERGEN for the head; blocking too often is safe, merging a rejected head is not.
URTEIL = re.compile(r"^\W*Urteil (?:Leitung\b[^:\n]{0,40}|Prüfer\s*):\W*(MERGEN|NACHBESSERN)\b(.*)$")
SHA = re.compile(r"geprüft:\s*([0-9a-f]{7,40})\b")
ZUSTAND = {"MERGEN": "success", "NACHBESSERN": "failure"}


def lies_urteile(body):
    """[(Wort, SHA or None, erste Zeile?)] of every verdict line in the comment."""
    body = body or ""
    erste = next((i for i, z in enumerate(body.splitlines()) if z.strip()), None)
    aus = []
    for i, zeile in enumerate(body.splitlines()):
        m = URTEIL.match(zeile)
        if m:
            sha = SHA.search(m.group(2))
            aus.append((m.group(1), sha.group(1) if sha else None, i == erste))
    return aus


def konten(wert):
    return {k.strip().lower() for k in (wert or "Oisela").split(",") if k.strip()}


def zaehlt(body, login, erlaubt, kopf):
    """The words of this comment that count for the head, in order: MERGEN only from the first line with the
    full SHA; NACHBESSERN from any line, as the Freigabe reads every line ("OHNE_SHA" without SHA)."""
    if (login or "").lower() not in erlaubt:
        return []
    aus = []
    for wort, sha, erste in lies_urteile(body):
        if wort == "MERGEN":
            if erste and sha == kopf:
                aus.append(wort)
        elif sha is None:
            aus.append("OHNE_SHA")
        elif kopf.startswith(sha):
            aus.append(wort)
    return aus


def entscheide(kommentare, erlaubt, kopf, status_da=False):
    """(state, Grund) for the status from all comments [(body, login)] in order, or (None, Grund) to set
    nothing. Any NACHBESSERN to the head blocks, like the Freigabe: a later MERGEN does not lift it; one
    without SHA blocks until a later MERGEN for the head. status_da: the head already has a `pruefer`
    status of ours; with no verdict left it goes back to pending, so an old success never outlives its
    comment (also when concurrency dropped the run of the edit or delete)."""
    woerter, ohne_sha = set(), False
    for body, login in kommentare:
        for w in zaehlt(body, login, erlaubt, kopf):
            ohne_sha = (ohne_sha or w == "OHNE_SHA") and w != "MERGEN"
            woerter.add(w)
    if "NACHBESSERN" in woerter or ohne_sha:
        return "failure", "Urteil NACHBESSERN"
    if "MERGEN" in woerter:
        return "success", "Urteil MERGEN"
    if status_da:
        return "pending", "kein Urteil mehr zum Kopf"
    return None, f"kein Urteil zu {kopf[:7]}"


def git(cwd, *args):
    return subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True, text=True).stdout.strip()


def nur_main_merge(kopf, main_ref, cwd):
    """The first parent A if kopf only merged a main commit into A, with exactly git's own clean merge as its
    tree, else None. Any conflict or hand edit makes the tree differ, so it needs a fresh verdict."""
    try:
        eltern = git(cwd, "rev-list", "--parents", "-n1", kopf).split()[1:]
        if len(eltern) != 2:
            return None
        a, m = eltern
        if subprocess.run(["git", "merge-base", "--is-ancestor", m, main_ref], cwd=cwd).returncode != 0:
            return None
        # Exit code 1 means conflicts: the head then holds a hand-made resolution.
        r = subprocess.run(["git", "merge-tree", "--write-tree", a, m], cwd=cwd, capture_output=True, text=True)
        if r.returncode != 0 or r.stdout.split()[0] != git(cwd, "rev-parse", f"{kopf}^{{tree}}"):
            return None
        return a
    except (subprocess.CalledProcessError, IndexError):
        return None


def urteil(kommentare, erlaubt, kopf, status_da, cwd, main_ref, tiefe=10):
    """entscheide() for the head; without a verdict of its own, the MERGEN of A when the head only merged
    main into A (also over a chain of such merges, up to `tiefe`)."""
    zustand, grund = entscheide(kommentare, erlaubt, kopf, status_da)
    if zustand in ("success", "failure") or not tiefe:
        return zustand, grund
    a = nur_main_merge(kopf, main_ref, cwd)
    if a and urteil(kommentare, erlaubt, a, False, cwd, main_ref, tiefe - 1)[0] == "success":
        return "success", f"Urteil von {a[:7]} übernommen, nur main hereingeholt"
    return zustand, grund


def nur_doku(dateien):
    """True if every changed path is Markdown under docs/, outside the test fixtures docs/beispiel/. Agent and
    reviewer instructions (AGENTS.md, CLAUDE.md, .claude/**), scripts and workflows still need a verdict. No
    files at all is not a text PR: an unreadable list must never turn into a green status."""
    return bool(dateien) and all(
        d.startswith("docs/") and d.endswith(".md") and not d.startswith("docs/beispiel/") for d in dateien)


def mit_text_pr(zustand, grund, text_pr):
    """A text PR is green without a verdict. A verdict for the head still decides: NACHBESSERN stays red."""
    if text_pr and zustand in (None, "pending"):
        return "success", "Text-PR"
    return zustand, grund


def gh_json(*args):
    return json.loads(subprocess.run(["gh", *args], check=True, capture_output=True, text=True).stdout)


def pr_nummer(ev):
    """The PR number of an issue_comment or workflow_run event, else None. workflow_run lists only PRs from
    this repo; a fork PR gets no carry-over and needs a fresh verdict, which is the safe side."""
    if "workflow_run" in ev:
        prs = ev["workflow_run"].get("pull_requests") or []
        return prs[0]["number"] if prs else None
    issue = ev.get("issue") or {}
    return issue["number"] if "pull_request" in issue else None


def main():
    with open(os.environ["GITHUB_EVENT_PATH"], encoding="utf-8") as f:
        ev = json.load(f)
    repo = os.environ["GITHUB_REPOSITORY"]
    nr = pr_nummer(ev)
    if nr is None:
        print("kein PR")
        return 0
    erlaubt = konten(os.environ.get("URTEIL_KONTEN"))
    pr = gh_json("api", f"repos/{repo}/pulls/{nr}")
    kopf = pr["head"]["sha"]
    # Only git objects of the PR are fetched, never run: workflow_run holds a write token.
    try:
        git(".", "fetch", "--no-tags", "origin", "+refs/heads/main:refs/remotes/origin/main",
            f"+refs/pull/{nr}/head:refs/remotes/pr/{nr}")
    except subprocess.CalledProcessError as e:
        print(f"git fetch: {e.stderr}")
    # Every run reads all comments, so a run that concurrency drops loses nothing: the next one sees it too.
    seiten = gh_json("api", "--paginate", "--slurp", f"repos/{repo}/issues/{nr}/comments?per_page=100")
    kommentare = [(k["body"], k["user"]["login"]) for seite in seiten for k in seite]
    # "Text-PR" is the green a text-only PR gets without a verdict (below; older heads got it from ci.yml):
    # once it is on the head, a deleted verdict never turns it back to pending.
    eigene = [st["description"] for st in gh_json("api", f"repos/{repo}/commits/{kopf}/statuses")
              if st["context"] == "pruefer"]
    status_da = bool(eigene) and "Text-PR" not in eigene
    zustand, grund = urteil(kommentare, erlaubt, kopf, status_da, ".", "origin/main")
    # Never for a PR from a fork: a stranger's text PR still needs a verdict. Renames count with both names.
    eigenes_repo = ((pr["head"].get("repo") or {}).get("full_name") or "").lower() == repo.lower()
    if zustand in (None, "pending") and eigenes_repo:
        seiten = gh_json("api", "--paginate", "--slurp", f"repos/{repo}/pulls/{nr}/files?per_page=100")
        dateien = [n for seite in seiten for d in seite for n in (d["filename"], d.get("previous_filename")) if n]
        zustand, grund = mit_text_pr(zustand, grund, nur_doku(dateien))
    print(f"#{nr}: {grund}")
    if zustand:
        subprocess.run(["gh", "api", f"repos/{repo}/statuses/{kopf}", "-f", f"state={zustand}",
                        "-f", "context=pruefer", "-f", f"description={grund}",
                        "-f", f"target_url={pr['html_url']}"], check=True, capture_output=True)
        print(f"Status pruefer = {zustand} auf {kopf}")
    return 0


def selbsttest():
    import importlib.util
    pfad = os.path.join(os.path.dirname(os.path.abspath(__file__)), "plattform-freigabe.py")
    # The Freigabe lives outside this repo on the local PC; the code repo has no copy, so the
    # cross-check below runs only where both scripts are present.
    freigabe = None
    if os.path.exists(pfad):
        spec = importlib.util.spec_from_file_location("freigabe", pfad)
        freigabe = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(freigabe)
    kopf = "0492fed8dc82d0078173c2770b91173021f8de1d"
    alt = "1111111111111111111111111111111111111111"
    erlaubt = konten(None)
    faelle = [
        ("MERGEN", f"Urteil Prüfer: **MERGEN** (geprüft: {kopf})\n\nBefunde: keine", "Oisela", "success"),
        ("NACHBESSERN", f"Urteil Prüfer: **NACHBESSERN** (geprüft: {kopf})\n\nMuss 1: …", "Oisela", "failure"),
        ("Leitung", f"Urteil Leitung (Opus-Prüfer): **MERGEN** (geprüft: {kopf})", "Oisela", "success"),
        ("Leerzeile davor", f"\n\n  Urteil Prüfer: **MERGEN** (geprüft: {kopf})", "Oisela", "success"),
        ("Konto groß/klein", f"Urteil Prüfer: **MERGEN** (geprüft: {kopf})", "oisela", "success"),
        ("fremdes Konto", f"Urteil Prüfer: **MERGEN** (geprüft: {kopf})", "fremd", None),
        ("altes Urteil, neuer Kopf", f"Urteil Prüfer: **MERGEN** (geprüft: {alt})", "Oisela", None),
        ("MERGEN mit kurzer SHA zählt nicht", f"Urteil Prüfer: **MERGEN** (geprüft: {kopf[:12]})", "Oisela", None),
        ("NACHBESSERN mit kurzer SHA", f"Urteil Leitung: **NACHBESSERN** (geprüft: {kopf[:7]})", "Oisela",
         "failure"),
        ("NACHBESSERN ohne SHA", "Urteil Prüfer: **NACHBESSERN**\n\nMuss 1: …", "Oisela", "failure"),
        ("NACHBESSERN kurz zu anderem Kopf", f"Urteil Prüfer: **NACHBESSERN** (geprüft: {alt[:7]})", "Oisela",
         None),
        ("MERGEN nicht in erster Zeile", f"Hallo\nUrteil Prüfer: **MERGEN** (geprüft: {kopf})", "Oisela", None),
        ("NACHBESSERN in Zeile 2", f"Hallo\nUrteil Prüfer: **NACHBESSERN** (geprüft: {kopf})", "Oisela",
         "failure"),
        ("MERGEN Zeile 1, NACHBESSERN Zeile 2",
         f"Urteil Prüfer: **MERGEN** (geprüft: {kopf})\nUrteil Leitung: **NACHBESSERN** (geprüft: {kopf[:7]})",
         "Oisela", "failure"),
        ("API-Prüfer zählt nie", f"Urteil Prüfer (API): **MERGEN** (geprüft: {kopf})", "Oisela", None),
        ("Main zählt nicht", f"Urteil Main: **MERGEN** (geprüft: {kopf})", "Oisela", None),
        ("WARTET setzt nichts", f"Urteil Prüfer: **WARTET** (#12 zuerst) (geprüft: {kopf})", "Oisela", None),
        ("ohne SHA", "Urteil Prüfer: **MERGEN**", "Oisela", None),
        ("leer", "", "Oisela", None),
    ]
    for name, body, login, soll in faelle:
        ist = entscheide([(body, login)], erlaubt, kopf)[0]
        assert ist == soll, (name, ist, soll)
    m = f"Urteil Prüfer: **MERGEN** (geprüft: {kopf})"
    n = f"Urteil Prüfer: **NACHBESSERN** (geprüft: {kopf})"
    mehrere = [
        ("NACHBESSERN, dann MERGEN auf demselben Kopf", [(n, "Oisela"), (m, "Oisela")], False, "failure"),
        ("MERGEN, dann NACHBESSERN", [(m, "Oisela"), (n, "Oisela")], False, "failure"),
        ("NACHBESSERN zu altem Kopf sperrt nicht", [(n.replace(kopf, alt), "Oisela"), (m, "Oisela")], False,
         "success"),
        ("NACHBESSERN eines fremden Kontos sperrt nicht", [(n, "fremd"), (m, "Oisela")], False, "success"),
        ("MERGEN voll + NACHBESSERN kurz", [(m, "Oisela"), (n.replace(kopf, kopf[:7]), "Oisela")], False,
         "failure"),
        ("NACHBESSERN ohne SHA, dann MERGEN", [("Urteil Prüfer: **NACHBESSERN**", "Oisela"), (m, "Oisela")],
         False, "success"),
        ("MERGEN, dann NACHBESSERN ohne SHA", [(m, "Oisela"), ("Urteil Prüfer: **NACHBESSERN**", "Oisela")],
         False, "failure"),
        ("letztes Urteil gelöscht", [("Danke", "Oisela")], True, "pending"),
        ("Kommentar ohne Urteil bearbeitet", [("Danke", "Oisela")], False, None),
        ("gelöscht, anderes MERGEN bleibt", [(m, "Oisela")], True, "success"),
    ]
    for name, liste, war, soll in mehrere:
        ist = entscheide(liste, erlaubt, kopf, war)[0]
        assert ist == soll, (name, ist, soll)
    # The Freigabe reads the same comments the same way (foreign accounts are this script's filter only).
    for name, liste, _, soll in mehrere:
        if freigabe and soll in ("success", "failure"):
            worte = [w for w, _ in freigabe.urteile([{"body": b} for b, l in liste if l == "Oisela"], kopf)]
            assert ("NACHBESSERN" in worte) == (soll == "failure"), (name, worte)
    assert konten("Oisela, claude-bot ,") == {"oisela", "claude-bot"}
    assert nur_doku(["docs/RELEASES.md", "docs/format/sync.md"])
    for name, dateien in [("leer", []), ("Beispiel-Vault", ["docs/beispiel/vault/fach.md"]),
                          ("Code dabei", ["docs/MCP.md", "app/src/main.tsx"]),
                          ("Workflow", [".github/workflows/ci.yml"]),
                          ("Markdown außerhalb", ["README.md"]), ("Anweisung", ["AGENTS.md"]),
                          ("kein Markdown", ["docs/bild.svg"]), ("umbenannt aus Code", ["docs/a.md", "scripts/a.sh"])]:
        assert not nur_doku(dateien), name
    assert mit_text_pr(None, "kein Urteil", True) == ("success", "Text-PR")
    assert mit_text_pr("pending", "kein Urteil mehr", True) == ("success", "Text-PR")
    assert mit_text_pr("failure", "Urteil NACHBESSERN", True)[0] == "failure", "NACHBESSERN sperrt auch Text"
    assert mit_text_pr("success", "Urteil MERGEN", True) == ("success", "Urteil MERGEN")
    assert mit_text_pr(None, "kein Urteil", False) == (None, "kein Urteil")
    assert pr_nummer({"issue": {"number": 7, "pull_request": {}}}) == 7
    assert pr_nummer({"issue": {"number": 7}}) is None, "Kommentar an einem Issue"
    assert pr_nummer({"workflow_run": {"pull_requests": [{"number": 9}]}}) == 9
    assert pr_nummer({"workflow_run": {"pull_requests": []}}) is None, "PR aus einem Fork"
    # Every line that sets a status here must give the same word in the Freigabe on the PC.
    for name, body, _, soll in faelle:
        if freigabe and soll:
            worte = [w for w, _ in freigabe.urteile([{"body": body}], kopf)]
            assert ("NACHBESSERN" in worte) == (soll == "failure") and worte, (name, worte)
    selbsttest_merge()
    print("urteil-status: Selbsttest grün")
    return 0


def selbsttest_merge():
    """UE1 on a throwaway git repo: which merges of main keep the verdict of A."""
    import tempfile
    with tempfile.TemporaryDirectory() as d:
        def g(*args):
            return git(d, "-c", "user.name=t", "-c", "user.email=t@t", *args)

        def datei(name, text, msg):
            with open(os.path.join(d, name), "w", encoding="utf-8") as f:
                f.write(text)
            g("add", name)
            g("commit", "-qm", msg)
            return g("rev-parse", "HEAD")

        g("init", "-q", "-b", "main")
        datei("x.txt", "1\n", "start")
        g("checkout", "-qb", "pr")
        a = datei("a.txt", "a\n", "A")
        g("checkout", "-q", "main")
        datei("m.txt", "m\n", "main 1")
        g("checkout", "-q", "pr")
        g("merge", "-q", "--no-edit", "main")
        sauber = g("rev-parse", "HEAD")
        erlaubt = konten(None)
        merg = [(f"Urteil Prüfer: **MERGEN** (geprüft: {a})", "Oisela")]
        nach = [(f"Urteil Prüfer: **NACHBESSERN** (geprüft: {sauber})", "Oisela")]

        def ist(kopf, kommentare=merg):
            return urteil(kommentare, erlaubt, kopf, False, d, "main")

        assert ist(sauber) == ("success", f"Urteil von {a[:7]} übernommen, nur main hereingeholt"), ist(sauber)
        assert ist(sauber, [])[0] is None, "ohne MERGEN zu A nichts"
        assert ist(sauber, merg + nach)[0] == "failure", "NACHBESSERN zum Kopf sperrt"
        assert ist(sauber, merg + [(f"Urteil Prüfer: **NACHBESSERN** (geprüft: {a})", "Oisela")])[0] is None, \
            "NACHBESSERN zu A: nichts zu übernehmen"
        # Chain: a second clean merge of main keeps A's verdict.
        g("checkout", "-q", "main")
        datei("m2.txt", "m2\n", "main 2")
        g("checkout", "-q", "pr")
        g("merge", "-q", "--no-edit", "main")
        assert ist(g("rev-parse", "HEAD"))[0] == "success", "Kette"
        # Hand edit inside the merge commit.
        g("reset", "-q", "--hard", a)
        g("merge", "-q", "--no-commit", "main")
        with open(os.path.join(d, "a.txt"), "w", encoding="utf-8") as f:
            f.write("heimlich\n")
        g("commit", "-qam", "merge mit Handarbeit")
        assert ist(g("rev-parse", "HEAD"))[0] is None, "Handarbeit im Merge"
        # Merge of a commit that is not on main.
        g("reset", "-q", "--hard", a)
        g("checkout", "-qb", "seite", "main")
        datei("s.txt", "s\n", "nicht main")
        g("checkout", "-q", "pr")
        g("merge", "-q", "--no-edit", "seite")
        assert ist(g("rev-parse", "HEAD"))[0] is None, "Elter nicht auf main"
        # Ordinary commit after A.
        g("reset", "-q", "--hard", a)
        assert ist(datei("a.txt", "b\n", "neu"))[0] is None, "normaler Commit"
        # Conflict, resolved by hand.
        g("reset", "-q", "--hard", a)
        g("checkout", "-q", "main")
        datei("a.txt", "main\n", "main 3")
        g("checkout", "-q", "pr")
        assert subprocess.run(["git", "merge", "-q", "main"], cwd=d, capture_output=True).returncode != 0
        with open(os.path.join(d, "a.txt"), "w", encoding="utf-8") as f:
            f.write("a\nmain\n")
        g("commit", "-qam", "Konflikt gelöst")
        assert ist(g("rev-parse", "HEAD"))[0] is None, "Konflikt"


if __name__ == "__main__":
    sys.exit(selbsttest() if sys.argv[1:] == ["--selbsttest"] else main())

// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hoereFeedbackAnfragen, setzeAnfragenZurueck, type FeedbackAnfrage } from "./anfrage";
import { hakeAntwortAb, setzeAntwortenFuerTest, setzeAntwortenZurueck } from "./antworten";
import { registriereAuswahlAktionen } from "./auswahl-aktionen";
import { FeedbackSymbol } from "./FeedbackSymbol";
import { hoereTutorAnfragen, sendeAnTutor, setzeTutorAnfragenZurueck, type TutorAnfrage } from "../tutor/anfrage";
import { HansLeiste } from "../tutor/frei/HansLeiste";
import { useTutorBelegen } from "../tutor/frei/belegt";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("FeedbackSymbol text selection popup", () => {
  let root: Root;
  let box: HTMLDivElement;

  beforeEach(async () => {
    localStorage.clear();
    setzeAnfragenZurueck();
    setzeAntwortenZurueck();
    setzeTutorAnfragenZurueck();
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
    // Ready state requires an active listener (shell's dialog).
    hoereFeedbackAnfragen(() => {});
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
  });

  function waehleText(inhalt: string, behaelter: HTMLElement = box) {
    const p = document.createElement("p");
    p.textContent = inhalt;
    behaelter.appendChild(p);
    const range = document.createRange();
    range.selectNodeContents(p);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    document.dispatchEvent(new Event("selectionchange"));
    return p;
  }

  it("shows compact icon toolbar with tooltips (copy, highlight, note, tutor, feedback)", async () => {
    hoereTutorAnfragen(() => {});
    const markiere = vi.fn();
    const notiz = vi.fn();
    const bereich = document.createElement("div");
    box.appendChild(bereich);
    const ab = registriereAuswahlAktionen(bereich, {
      farben: [
        { name: "Gelb", hex: "#FFFF98" },
        { name: "Grün", hex: "#53FFBC" },
      ],
      markiere,
      notiz,
    });
    try {
      await act(async () => root.render(<FeedbackSymbol />));
      expect(box.querySelector(".feedback-auswahl")).toBeNull();

      await act(async () => {
        waehleText("Divergenzsatz in der Elektrodynamik", bereich);
      });

      const auswahl = box.querySelector(".feedback-auswahl");
      expect(auswahl).not.toBeNull();
      const knopf = (label: string) => auswahl?.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
      expect(knopf("Markieren")?.getAttribute("title")).toBe("Markieren");
      expect(knopf("Notiz")?.getAttribute("title")).toBe("Notiz");
      expect(knopf("Kopieren")?.getAttribute("title")).toBe("Kopieren");
      expect(knopf("Tutor fragen")?.getAttribute("title")).toBe("Tutor fragen");
      expect(knopf("Tutor fragen")?.getAttribute("aria-expanded")).toBe("false");
      expect(knopf("Feedback")?.getAttribute("title")).toBe("Feedback");
      expect(auswahl?.querySelector(".feedback-tutor-menue")).toBeNull();
    } finally {
      ab();
    }
  });

  it("offers the labelled question and the lesson beside the whiteboard, and the typed one goes the same way (WBB3)", async () => {
    const gesendet = vi.fn();
    hoereTutorAnfragen(gesendet);
    const tutor = { name: "Frag zu dieser Stelle", frage: vi.fn(), lektion: vi.fn() };
    const bereich = document.createElement("div");
    box.appendChild(bereich);
    const ab = registriereAuswahlAktionen(bereich, { tutor });
    try {
      await act(async () => root.render(<FeedbackSymbol />));
      await act(async () => void waehleText("Fluss", bereich));
      await act(async () => box.querySelector<HTMLButtonElement>(".feedback-auswahl-text")!.click());
      expect(tutor.frage).toHaveBeenCalledExactlyOnceWith();
      expect(box.querySelector(".feedback-auswahl")).toBeNull();
      await act(async () => void waehleText("Feld", bereich));
      await act(async () => box.querySelector<HTMLButtonElement>('[aria-label="Daraus richtige Lektion machen"]')!.click());
      expect(tutor.lektion).toHaveBeenCalledOnce();
      expect(gesendet).not.toHaveBeenCalled();
      // Elsewhere the strip stays as it was.
      await act(async () => void waehleText("Anderswo"));
      expect(box.querySelector(".feedback-auswahl")).not.toBeNull();
      expect(box.querySelector(".feedback-auswahl-text")).toBeNull();
    } finally {
      ab();
    }
  });

  it("copies selected text and closes the menu", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await act(async () => root.render(<FeedbackSymbol />));
    await act(async () => {
      waehleText("Maxwell-Gleichungen");
    });

    const kopieren = box.querySelector<HTMLButtonElement>('button[aria-label="Kopieren"]')!;
    await act(async () => kopieren.click());

    expect(writeText).toHaveBeenCalledWith("Maxwell-Gleichungen");
    expect(box.querySelector(".feedback-auswahl")).toBeNull();
  });

  it("highlights directly with the last-used color (default fallback) and lets users switch color (#2603)", async () => {
    const markierePdf = vi.fn();
    const pdfBox = document.createElement("div");
    box.appendChild(pdfBox);
    const abPdf = registriereAuswahlAktionen(pdfBox, {
      farben: [
        { name: "Gelb", hex: "#FFFF98" },
        { name: "Blau", hex: "#80EBFF" },
      ],
      markiere: markierePdf,
    });

    const markiereNotiz = vi.fn();
    const notizBox = document.createElement("div");
    notizBox.className = "cm-content";
    notizBox.setAttribute("contenteditable", "true");
    box.appendChild(notizBox);
    const abNotiz = registriereAuswahlAktionen(notizBox, { markiere: markiereNotiz });

    try {
      await act(async () => root.render(<FeedbackSymbol />));

      // No stored color: clicking Markieren directly highlights with default (first color: Gelb).
      await act(async () => {
        waehleText("Satz von Gauß", pdfBox);
      });
      await act(async () => box.querySelector<HTMLButtonElement>('button[aria-label="Markieren"]')!.click());
      expect(markierePdf).toHaveBeenLastCalledWith("#FFFF98");
      expect(box.querySelector(".feedback-auswahl")).toBeNull();

      // Invalid stored color falls back safely to default.
      localStorage.setItem("lern.pdfMarkerFarbe", "#000000");
      await act(async () => {
        waehleText("Faraday-Gesetz", pdfBox);
      });
      await act(async () => box.querySelector<HTMLButtonElement>('button[aria-label="Markieren"]')!.click());
      expect(markierePdf).toHaveBeenLastCalledWith("#FFFF98");

      // Color picker button opens swatches; choosing Blau highlights and persists it to localStorage.
      await act(async () => {
        waehleText("Ampère-Gesetz", pdfBox);
      });
      await act(async () => box.querySelector<HTMLButtonElement>('button[aria-label="Markierungsfarbe wählen"]')!.click());
      const blau = box.querySelector<HTMLButtonElement>('button[aria-label="Markieren: Blau"]')!;
      expect(blau).not.toBeNull();
      await act(async () => blau.click());
      expect(markierePdf).toHaveBeenLastCalledWith("#80EBFF");
      expect(localStorage.getItem("lern.pdfMarkerFarbe")).toBe("#80EBFF");
      expect(box.querySelector(".feedback-auswahl")).toBeNull();

      // Next click on Markieren directly applies the remembered color (Blau).
      await act(async () => {
        waehleText("Maxwell-Gleichung", pdfBox);
      });
      await act(async () => box.querySelector<HTMLButtonElement>('button[aria-label="Markieren"]')!.click());
      expect(markierePdf).toHaveBeenLastCalledWith("#80EBFF");
      expect(box.querySelector(".feedback-auswahl")).toBeNull();

      // Note editor (.cm-content): selection is accepted and Markieren highlights directly.
      await act(async () => {
        waehleText("Energieerhaltung", notizBox);
      });
      await act(async () => box.querySelector<HTMLButtonElement>('button[aria-label="Markieren"]')!.click());
      expect(markiereNotiz).toHaveBeenCalledWith(undefined);
      expect(box.querySelector(".feedback-auswahl")).toBeNull();
    } finally {
      abPdf();
      abNotiz();
    }
  });

  it("closes the selection toolbar on ancestor/document scroll or whiteboard wheel, ignoring unrelated scrolls (#2601)", async () => {
    const brett = document.createElement("div");
    brett.className = "brett-raum";
    const fremd = document.createElement("div");
    fremd.className = "hans-verlauf";
    document.body.append(brett, fremd);
    try {
      await act(async () => root.render(<FeedbackSymbol />));
      await act(async () => {
        waehleText("Impulse im Raum", brett);
      });
      expect(box.querySelector(".feedback-auswahl")).not.toBeNull();
      // Scrolling an unrelated container (e.g. tutor chat streaming) must keep the toolbar open.
      await act(async () => void fremd.dispatchEvent(new Event("scroll", { bubbles: false })));
      expect(box.querySelector(".feedback-auswahl")).not.toBeNull();

      // Scrolling a container holding the selection closes the toolbar.
      await act(async () => void brett.dispatchEvent(new Event("scroll", { bubbles: false })));
      expect(box.querySelector(".feedback-auswahl")).toBeNull();

      await act(async () => {
        waehleText("Feldgleichung", brett);
      });
      expect(box.querySelector(".feedback-auswahl")).not.toBeNull();
      await act(async () => void brett.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 60 })));
      expect(box.querySelector(".feedback-auswahl")).toBeNull();

      await act(async () => {
        waehleText("Drehimpuls", brett);
      });
      expect(box.querySelector(".feedback-auswahl")).not.toBeNull();
      await act(async () => void window.dispatchEvent(new Event("scroll", { bubbles: false })));
      expect(box.querySelector(".feedback-auswahl")).toBeNull();
    } finally {
      brett.remove();
      fremd.remove();
    }
  });

  it("triggers Notiz action at the selection", async () => {
    const notiz = vi.fn();
    const pdfBox = document.createElement("div");
    box.appendChild(pdfBox);
    const ab = registriereAuswahlAktionen(pdfBox, { notiz });
    try {
      await act(async () => root.render(<FeedbackSymbol />));
      await act(async () => {
        waehleText("Kontinuitätsgleichung", pdfBox);
      });
      await act(async () => box.querySelector<HTMLButtonElement>('button[aria-label="Notiz"]')!.click());
      expect(notiz).toHaveBeenCalledOnce();
      expect(box.querySelector(".feedback-auswahl")).toBeNull();
    } finally {
      ab();
    }
  });

  it("Tutor fragen: sends just the quote immediately or adds a custom question", async () => {
    const tutorEmpfangen: TutorAnfrage[] = [];
    hoereTutorAnfragen((a) => tutorEmpfangen.push(a));

    await act(async () => root.render(<FeedbackSymbol />));
    await act(async () => {
      waehleText("Lorentzkraft");
    });

    // Way 1: send just the selected passage immediately.
    await act(async () => box.querySelector<HTMLButtonElement>(".feedback-tutor-knopf")!.click());
    const sofort = box.querySelector<HTMLButtonElement>('[data-testid="tutor-sofort-senden"]')!;
    expect(sofort).not.toBeNull();
    await act(async () => sofort.click());
    expect(tutorEmpfangen).toEqual([{ aktion: "weiter", text: "„Lorentzkraft“" }]);
    expect(box.querySelector(".feedback-auswahl")).toBeNull();

    // Way 2: type a question into the small field (focusing it fires selectionchange, must not close popup).
    await act(async () => {
      waehleText("Maxwell-Gleichungen");
    });
    await act(async () => box.querySelector<HTMLButtonElement>(".feedback-tutor-knopf")!.click());
    const feld = box.querySelector<HTMLInputElement>('[data-testid="tutor-frage-feld"]')!;
    expect(feld).not.toBeNull();
    await act(async () => {
      feld.focus();
      window.getSelection()?.removeAllRanges();
      document.dispatchEvent(new Event("selectionchange"));
    });
    expect(box.querySelector('[data-testid="tutor-frage-feld"]')).not.toBeNull();

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(feld, "Warum gilt das im Vakuum?");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      feld.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(tutorEmpfangen[1]).toEqual({
      aktion: "weiter",
      text: "„Maxwell-Gleichungen“\n\nWarum gilt das im Vakuum?",
    });
    expect(box.querySelector(".feedback-auswahl")).toBeNull();
  });

  it("Escape closes tutor menu and stops propagation before bubble listeners", async () => {
    hoereTutorAnfragen(() => {});
    await act(async () => root.render(<FeedbackSymbol />));
    await act(async () => {
      waehleText("Maxwell-Gleichungen");
    });

    const tutorKnopf = box.querySelector<HTMLButtonElement>(".feedback-tutor-knopf")!;
    await act(async () => tutorKnopf.click());
    expect(box.querySelector(".feedback-tutor-menue")).not.toBeNull();

    let bubbleGesehen = false;
    const bubbleHoerer = () => {
      bubbleGesehen = true;
    };
    window.addEventListener("keydown", bubbleHoerer);

    try {
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });

      expect(box.querySelector(".feedback-tutor-menue")).toBeNull();
      expect(box.querySelector<HTMLButtonElement>(".feedback-tutor-knopf")?.getAttribute("aria-expanded")).toBe("false");
      expect(bubbleGesehen).toBe(false);
    } finally {
      window.removeEventListener("keydown", bubbleHoerer);
    }
  });

  it("clicking Erklären and Übersetzen still work from the tutor menu", async () => {
    const tutorEmpfangen: TutorAnfrage[] = [];
    hoereTutorAnfragen((a) => tutorEmpfangen.push(a));

    await act(async () => root.render(<FeedbackSymbol />));
    await act(async () => {
      waehleText("Vector potential");
    });
    await act(async () => box.querySelector<HTMLButtonElement>(".feedback-tutor-knopf")!.click());
    const uebersetzen = Array.from(box.querySelectorAll(".feedback-tutor-menue button")).find(
      (b) => b.textContent === "Übersetzen",
    ) as HTMLButtonElement;
    await act(async () => uebersetzen.click());
    expect(tutorEmpfangen).toEqual([{ aktion: "uebersetzen", text: "Vector potential" }]);
    expect(box.querySelector(".feedback-auswahl")).toBeNull();
  });

  it("clicking Feedback forwards to feedback and closes popup", async () => {
    const feedbackEmpfangen: FeedbackAnfrage[] = [];
    hoereFeedbackAnfragen((a) => feedbackEmpfangen.push(a));

    await act(async () => root.render(<FeedbackSymbol />));
    await act(async () => {
      waehleText("Hier ist ein Tippfehler");
    });

    const feedbackKnopf = box.querySelector<HTMLButtonElement>(".feedback-kommentieren")!;
    await act(async () => feedbackKnopf.click());

    expect(feedbackEmpfangen.length).toBeGreaterThan(0);
    expect(feedbackEmpfangen[feedbackEmpfangen.length - 1].markierung?.zitat).toBe("Hier ist ein Tippfehler");
    expect(box.querySelector(".feedback-auswahl")).toBeNull();
  });

  it("mit useTutorBelegen(true) ohne TutorLeiste kein Tutor-Punkt, nichts gesendet", async () => {
    function Sperre() {
      useTutorBelegen(true);
      return null;
    }

    await act(async () =>
      root.render(
        <>
          <Sperre />
          <HansLeiste ansicht="heute" fach={null} blatt={null} />
          <FeedbackSymbol />
        </>,
      ),
    );

    await act(async () => {
      waehleText("Gesperrter Text in Probeprüfung");
    });

    const auswahl = box.querySelector(".feedback-auswahl");
    expect(auswahl).not.toBeNull();
    expect(auswahl?.querySelector(".feedback-kommentieren")).not.toBeNull();
    expect(auswahl?.querySelector(".feedback-tutor-punkt")).toBeNull();
    expect(sendeAnTutor({ aktion: "erklaeren", text: "Gesperrter Text in Probeprüfung" })).toBe(false);
  });

  it("zeigt den dezenten Indikator nur bei ungelesenen Rückfragen und blendet ihn nach Abhaken aus", async () => {
    await act(async () => root.render(<FeedbackSymbol />));
    const knopf = () => box.querySelector<HTMLButtonElement>('[data-testid="feedback-symbol"]')!;
    expect(knopf().hasAttribute("data-ungelesen")).toBe(false);
    expect(knopf().querySelector(".feedback-antwort-punkt")).toBeNull();

    const eintrag = {
      id: "fb-1",
      titel: "Kürzel gesucht",
      art: null,
      erstellt: "2026-12-10T10:00:00+01:00",
      ansicht: "heute",
      status: "erledigt" as const,
      antwort: "Geht schon mit Strg+M",
      antwort_am: "2026-12-11T09:00:00+01:00",
    };
    await act(async () => setzeAntwortenFuerTest([eintrag]));
    expect(knopf().hasAttribute("data-ungelesen")).toBe(false);

    const rueckfrage = { ...eintrag, status: "neu" as const };
    await act(async () => setzeAntwortenFuerTest([rueckfrage]));
    expect(knopf().hasAttribute("data-ungelesen")).toBe(true);
    expect(knopf().querySelector(".feedback-antwort-punkt")).not.toBeNull();
    expect(knopf().getAttribute("aria-label")).toContain("1 Rückfrage");

    await act(async () => hakeAntwortAb(rueckfrage));
    expect(knopf().hasAttribute("data-ungelesen")).toBe(false);
    expect(knopf().querySelector(".feedback-antwort-punkt")).toBeNull();
  });
});

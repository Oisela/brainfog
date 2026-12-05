// A sheet with every kind of line, for the tests of the tile (as in the design, Problem 1a).
export const id = (n) => `01M61H2CRWABBTQCJQ6750P${String(n).padStart(3, "0")}`;
export const beispiel = () => ({
    id: id(0),
    titel: "Problem 1a",
    sprache: "en",
    fassung: 3,
    abschnitte: [
        {
            id: id(1),
            art: "gegeben",
            zeilen: [
                { id: id(2), art: "satz", text: "Doppler, with $v$ the speed:", herkunft: "angesagt" },
                { id: id(3), art: "formel", formel: "$f=f_0\\left(1+\\frac{v}{c}\\right)$", nr: "1", herkunft: "angesagt", skript: { quelle: "Optik/Skript.pdf", seite: 87 } },
            ],
        },
        { id: id(4), art: "gesucht", zeilen: [{ id: id(5), art: "satz", text: "$\\Delta f$", herkunft: "angesagt" }] },
        {
            id: id(6),
            art: "schritt",
            titel: "Solve for $v$",
            zeilen: [
                { id: id(7), art: "kette", formeln: ["$v=\\frac{c}{f_0}(f-f_0)$", "$\\frac{dv}{df}=\\frac{c}{f_0}$"], herkunft: "angesagt" },
                {
                    id: id(8),
                    art: "formel",
                    formel: "$P=\\underbrace{\\frac{m c^2}{2kT}}_{=1/(2\\sigma^2)}$",
                    herkunft: "tutor_hinweis",
                    vorher: [{ art: "formel", formel: "$P=\\frac{mc}{2kT}$", herkunft: "angesagt" }],
                },
                {
                    id: id(14),
                    art: "formel",
                    formel: "$P_f(f)=\\frac{c}{f_0}\\sqrt{\\frac{m}{2\\pi k_BT}}\\;\\exp\\!\\left(-\\frac{m\\,c^2}{2\\,k_BT\\,f_0^2}\\,(f-f_0)^2\\right)$",
                    herkunft: "angesagt",
                },
                { id: id(15), art: "satz", text: "Compare the factor in front of $(f-f_0)^2$ with the one of a Gaussian, $\\frac{1}{2\\sigma_f^2}$, to read off the width.", herkunft: "angesagt" },
                { id: id(9), art: "ergebnis", formel: "$\\sigma=1$", stufe: "zwischen", herkunft: "angesagt" },
                { id: id(10), art: "ergebnis", formel: "$\\Delta f=2{,}28\\,\\mathrm{GHz}$", stufe: "schluss", herkunft: "angesagt" },
            ],
        },
    ],
    notizen: [{ id: id(11), anker: { zeile: id(7) }, text: "konstant: $\\frac{dv}{df}$" }],
    hinweise: [{ id: id(12), anker: { zeile: id(8), ausschnitt: "c^2" }, text: "hier fehlt ein Quadrat" }],
    symbole: [{ zeichen: "$v$", bedeutung: "speed of the atom", einheit: "m/s" }],
});

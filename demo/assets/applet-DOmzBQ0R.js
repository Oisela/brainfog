// Synthetic test applet: spring pendulum. T = 2*pi*sqrt(m/D), omega = sqrt(D/m).
// Only for tests and the playground; it carries no course content.
Kit.start({
  animiert: true,
  messgroessen: {
    T: function (w) {
      return 2 * Math.PI * Math.sqrt(w.m / w.D);
    },
    omega: function (w) {
      return Math.sqrt(w.D / w.m);
    },
  },
  zeichne: function (ctx, w, info) {
    var f = info.farben;
    var mitte = info.breite / 2;
    var decke = 24;
    var ruhe = info.hoehe * 0.55;
    // Amplitude 0.01..0.5 m maps to at most a third of the free height.
    var skala = (info.hoehe * 0.3) / 0.5;
    var omega = Math.sqrt(w.D / w.m);
    var y = ruhe + w.A * skala * Math.cos(omega * info.t);
    var kante = 18 + 10 * Math.sqrt(w.m);

    ctx.strokeStyle = f.rand;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(mitte - 60, decke);
    ctx.lineTo(mitte + 60, decke);
    ctx.stroke();

    ctx.strokeStyle = f.text;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(mitte, decke);
    var windungen = 10;
    var laenge = y - kante / 2 - decke;
    for (var i = 1; i <= windungen * 2; i++) {
      var s = i % 2 === 0 ? 0 : i % 4 === 1 ? -14 : 14;
      ctx.lineTo(mitte + s, decke + (laenge * i) / (windungen * 2));
    }
    ctx.lineTo(mitte, y - kante / 2);
    ctx.stroke();

    ctx.fillStyle = f.hover;
    ctx.strokeStyle = f.text;
    ctx.fillRect(mitte - kante / 2, y - kante / 2, kante, kante);
    ctx.strokeRect(mitte - kante / 2, y - kante / 2, kante, kante);

    ctx.strokeStyle = f.gedaempft;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(mitte - 80, ruhe);
    ctx.lineTo(mitte + 80, ruhe);
    ctx.stroke();
    ctx.setLineDash([]);
  },
});

// applet.js zu `applets/test-feder/meta.json`. Der Rahmen lädt zuerst das Kit, dann diese Datei.
Kit.start({
  zeichnung: "canvas",
  anim: true,
  zeichne: function (ctx, w, info) {
    var mitte = info.hoehe / 2;
    var ausschlag = w.A * 20 * Math.cos(Math.sqrt(w.D / w.m) * info.t);
    ctx.strokeStyle = info.farben.text;
    ctx.beginPath();
    ctx.moveTo(info.breite / 2, 0);
    ctx.lineTo(info.breite / 2, mitte + ausschlag);
    ctx.stroke();
  },
  messgroessen: {
    T: function (w) { return 2 * Math.PI * Math.sqrt(w.m / w.D); },
    omega: function (w) { return Math.sqrt(w.D / w.m); },
  },
});

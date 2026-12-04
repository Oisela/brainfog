(function() {
  var daten = window.__TAFEL_DATEN__ || {};
  var titelElem = document.getElementById("tf-titel");
  var formelElem = document.getElementById("tf-formel");
  var fehlerElem = document.getElementById("tf-fehler");
  var svgElem = document.getElementById("tf-svg");
  var achsenG = document.getElementById("tf-achsen");
  var kurvenG = document.getElementById("tf-kurven");
  var legendeElem = document.getElementById("tf-legende");
  var reglerBox = document.getElementById("tf-regler-box");
  var svgNS = "http://www.w3.org/2000/svg";

  if (daten.titel) {
    titelElem.textContent = daten.titel;
  } else {
    titelElem.style.display = "none";
  }

  if (daten.formel) {
    formelElem.textContent = daten.formel;
    if (typeof window.renderMathInElement === "function") {
      window.renderMathInElement(formelElem, {
        delimiters: [
          { left: "$$", right: "$$", display: true },
          { left: "\\[", right: "\\]", display: true },
          { left: "\\(", right: "\\)", display: false },
          { left: "$", right: "$", display: false }
        ],
        throwOnError: false
      });
    }
  } else {
    formelElem.style.display = "none";
  }

  var xMin = typeof daten.x_min === "number" ? daten.x_min : -10;
  var xMax = typeof daten.x_max === "number" ? daten.x_max : 10;
  if (xMax <= xMin) { xMax = xMin + 1; }

  var yMinFixed = typeof daten.y_min === "number" ? daten.y_min : null;
  var yMaxFixed = typeof daten.y_max === "number" ? daten.y_max : null;

  var funktionen = daten.funktionen || [];
  var reglerListe = daten.regler || [];
  var parameter = {};
  var compileErrors = [];

  reglerListe.forEach(function(r) {
    if (r.name === "x") {
      compileErrors.push("Regler darf nicht „x“ heißen (reserviert für die Laufvariable x)");
      return;
    }
    parameter[r.name] = r.wert;
  });

  var standardFarben = [
    "var(--accent, #2563eb)",
    "var(--x2, #2e6b61)",
    "var(--x3, #8a5f17)",
    "var(--x4, #8a4a3a)",
    "var(--x5, #5b5781)"
  ];

  var FARBEN = {
    accent: "var(--accent, #2563eb)",
    gruen: "var(--x2, #2e6b61)",
    orange: "var(--x3, #8a5f17)",
    pink: "var(--x4, #8a4a3a)",
    rot: "var(--bad, #dc2626)",
    ink: "var(--ink, #111)",
    muted: "var(--muted, #6b7280)"
  };

  function getFarbe(f, idx) {
    if (f && FARBEN[f]) return FARBEN[f];
    return standardFarben[idx % standardFarben.length];
  }

  var BEKANNTE_FUNKTIONEN = {
    sin: true, cos: true, tan: true, exp: true, sqrt: true,
    abs: true, ln: true, log: true, atan: true, asin: true,
    acos: true, pow: true
  };

  function parseExpr(code) {
    var tokens = [];
    var i = 0;
    while (i < code.length) {
      var c = code[i];
      if (c === ' ' || c === '\t' || c === '\r' || c === '\n') {
        i++;
      } else if (/[0-9]/.test(c) || (c === '.' && i + 1 < code.length && /[0-9]/.test(code[i+1]))) {
        var numStr = '';
        while (i < code.length && /[0-9.]/.test(code[i])) { numStr += code[i++]; }
        if (i < code.length && (code[i] === 'e' || code[i] === 'E')) {
          var nextC = code[i + 1];
          if (/[0-9]/.test(nextC) || ((nextC === '+' || nextC === '-') && i + 2 < code.length && /[0-9]/.test(code[i + 2]))) {
            numStr += code[i++];
            if (code[i] === '+' || code[i] === '-') { numStr += code[i++]; }
            while (i < code.length && /[0-9]/.test(code[i])) { numStr += code[i++]; }
          }
        }
        var val = parseFloat(numStr);
        if (isNaN(val)) throw new Error("Ungültige Zahl: " + numStr);
        tokens.push({ type: 'num', val: val });
      } else if (/[a-zA-Z_]/.test(c)) {
        var id = '';
        while (i < code.length && /[a-zA-Z0-9_]/.test(code[i])) { id += code[i++]; }
        tokens.push({ type: 'id', val: id });
      } else if (c === '+' || c === '-' || c === '*' || c === '/' || c === '^' || c === '(' || c === ')' || c === ',') {
        tokens.push({ type: c, val: c });
        i++;
      } else {
        throw new Error("Unerwartetes Zeichen „" + c + "“");
      }
    }

    var expTokens = [];
    for (var k = 0; k < tokens.length; k++) {
      var t = tokens[k];
      if (k > 0) {
        var prev = tokens[k - 1];
        var isPrevVal = prev.type === 'num' || prev.type === 'id' || prev.type === ')';
        var isCurrVal = t.type === 'num' || t.type === 'id' || t.type === '(';
        if (prev.type === 'id' && t.type === '(') {
          // Funktionsaufruf: kein implizites Mal!
        } else if (isPrevVal && isCurrVal) {
          expTokens.push({ type: '*', val: '*' });
        }
      }
      expTokens.push(t);
    }

    var pos = 0;
    function peek() { return expTokens[pos]; }
    function consume(type) {
      var cur = peek();
      if (!cur) return null;
      if (type && cur.type !== type) return null;
      pos++;
      return cur;
    }

    function parseExpression() {
      var node = parseTerm();
      while (peek() && (peek().type === '+' || peek().type === '-')) {
        var op = consume().type;
        var right = parseTerm();
        node = { op: op, left: node, right: right };
      }
      return node;
    }

    function parseTerm() {
      var node = parseUnary();
      while (peek() && (peek().type === '*' || peek().type === '/')) {
        var op = consume().type;
        var right = parseUnary();
        node = { op: op, left: node, right: right };
      }
      return node;
    }

    function parseUnary() {
      if (peek() && peek().type === '-') {
        consume('-');
        return { op: 'neg', arg: parseUnary() };
      }
      if (peek() && peek().type === '+') {
        consume('+');
        return parseUnary();
      }
      return parsePower();
    }

    function parsePower() {
      var node = parsePrimary();
      if (peek() && peek().type === '^') {
        consume('^');
        var right = parseUnary();
        return { op: '^', left: node, right: right };
      }
      return node;
    }

    function parsePrimary() {
      var cur = peek();
      if (!cur) throw new Error("Unerwartetes Ende des Ausdrucks");
      if (consume('(')) {
        var e = parseExpression();
        if (!consume(')')) throw new Error("Schließende Klammer fehlt");
        return e;
      }
      if (cur.type === 'num') {
        consume('num');
        return { op: 'const', val: cur.val };
      }
      if (cur.type === 'id') {
        consume('id');
        var name = cur.val;
        if (peek() && peek().type === '(') {
          consume('(');
          var fnName = name.toLowerCase();
          if (!BEKANNTE_FUNKTIONEN[fnName]) {
            throw new Error("Unbekannte Funktion „" + name + "“");
          }
          var args = [];
          if (!peek() || peek().type !== ')') {
            args.push(parseExpression());
            while (peek() && peek().type === ',') {
              consume(',');
              args.push(parseExpression());
            }
          }
          if (!consume(')')) throw new Error("Schließende Klammer fehlt bei „" + name + "“");
          return { op: 'call', name: fnName, args: args };
        }
        return { op: 'var', name: name };
      }
      throw new Error("Unerwartetes Token: " + cur.val);
    }

    var ast = parseExpression();
    if (pos < expTokens.length) {
      throw new Error("Unerwarteter Rest im Ausdruck: " + expTokens[pos].val);
    }

    return function evaluate(scope) {
      function evalNode(n) {
        if (!n) return 0;
        switch (n.op) {
          case 'const': return n.val;
          case 'var': {
            var vName = n.name;
            if (scope && Object.prototype.hasOwnProperty.call(scope, vName)) return scope[vName];
            if (vName === 'pi' || vName === 'PI' || vName === 'Pi') return Math.PI;
            if (vName === 'e' || vName === 'E') return Math.E;
            throw new Error("Unbekannte Variable „" + vName + "“");
          }
          case 'neg': return -evalNode(n.arg);
          case '+': return evalNode(n.left) + evalNode(n.right);
          case '-': return evalNode(n.left) - evalNode(n.right);
          case '*': return evalNode(n.left) * evalNode(n.right);
          case '/': {
            var den = evalNode(n.right);
            return den === 0 ? NaN : evalNode(n.left) / den;
          }
          case '^': return Math.pow(evalNode(n.left), evalNode(n.right));
          case 'call': {
            var a0 = n.args[0] ? evalNode(n.args[0]) : 0;
            var a1 = n.args[1] ? evalNode(n.args[1]) : 0;
            switch (n.name) {
              case 'sin': return Math.sin(a0);
              case 'cos': return Math.cos(a0);
              case 'tan': return Math.tan(a0);
              case 'exp': return Math.exp(a0);
              case 'sqrt': return Math.sqrt(a0);
              case 'abs': return Math.abs(a0);
              case 'ln':
              case 'log': return Math.log(a0);
              case 'atan': return Math.atan(a0);
              case 'asin': return Math.asin(a0);
              case 'acos': return Math.acos(a0);
              case 'pow': return Math.pow(a0, a1);
              default: throw new Error("Unbekannte Funktion „" + n.name + "“");
            }
          }
          default: return 0;
        }
      }
      return evalNode(ast);
    };
  }

  if (typeof window !== "undefined") {
    window.__tafelParseExpr = parseExpr;
  }

  if (fehlerElem) {
    fehlerElem.style.display = "none";
    fehlerElem.textContent = "";
  }

  var compiledFns = funktionen.map(function(f, idx) {
    try {
      return parseExpr(f.ausdruck);
    } catch (e) {
      compileErrors.push("Kurve " + (f.bezeichnung || (idx + 1)) + ": " + (e.message || e));
      return null;
    }
  });

  if (compileErrors.length > 0 && fehlerElem) {
    fehlerElem.textContent = compileErrors.join(" | ");
    fehlerElem.style.display = "block";
  }

  // Legende
  funktionen.forEach(function(f, idx) {
    var bez = f.bezeichnung || f.ausdruck;
    var farbe = getFarbe(f.farbe, idx);
    var item = document.createElement("div");
    item.className = "tf-leg-item";

    var linie = document.createElement("span");
    linie.className = "tf-leg-linie";
    linie.style.background = farbe;

    var text = document.createElement("span");
    text.textContent = bez;

    item.appendChild(linie);
    item.appendChild(text);
    legendeElem.appendChild(item);
  });

  // Schieberegler aufbauen
  reglerListe.forEach(function(r) {
    if (r.name === "x") return;
    var zeile = document.createElement("div");
    zeile.className = "tf-regler-zeile";

    var kopf = document.createElement("div");
    kopf.className = "tf-regler-kopf";

    var tLabel = document.createElement("span");
    tLabel.textContent = r.titel || ("Parameter " + r.name);

    var wLabel = document.createElement("span");
    wLabel.className = "tf-regler-wert";
    var einheit = r.einheit ? " " + r.einheit : "";
    wLabel.textContent = r.wert + einheit;

    kopf.appendChild(tLabel);
    kopf.appendChild(wLabel);

    var input = document.createElement("input");
    input.type = "range";
    input.className = "tf-range";
    input.min = r.min;
    input.max = r.max;
    input.step = r.schritt || ((r.max - r.min) / 100);
    input.value = r.wert;

    input.addEventListener("input", function() {
      var val = parseFloat(input.value);
      parameter[r.name] = val;
      wLabel.textContent = val + einheit;
      zeichne();
    });

    zeile.appendChild(kopf);
    zeile.appendChild(input);
    reglerBox.appendChild(zeile);
  });

  function zeichne() {
    var w = 600;
    var h = 360;
    var padL = 50, padR = 20, padT = 20, padB = 40;
    var plotW = w - padL - padR;
    var plotH = h - padT - padB;

    var minVal = Infinity;
    var maxVal = -Infinity;
    var kurvenPunkte = [];
    var schritte = 300;
    var runtimeErrors = [];

    compiledFns.forEach(function(fn, idx) {
      if (!fn) {
        kurvenPunkte.push([]);
        return;
      }
      var pts = [];
      var scope = {};
      Object.keys(parameter).forEach(function(k) { scope[k] = parameter[k]; });

      var fehlerBeimZeichnen = null;
      for (var p = 0; p <= schritte; p++) {
        var vx = xMin + (p / schritte) * (xMax - xMin);
        scope.x = vx;
        var vy = 0;
        try {
          vy = fn(scope);
        } catch (e) {
          fehlerBeimZeichnen = e.message || String(e);
          break;
        }
        if (typeof vy === "number" && isFinite(vy) && !isNaN(vy)) {
          if (vy < minVal) minVal = vy;
          if (vy > maxVal) maxVal = vy;
        }
        pts.push({ x: vx, y: vy });
      }
      if (fehlerBeimZeichnen) {
        var f = funktionen[idx] || {};
        runtimeErrors.push("Kurve " + (f.bezeichnung || (idx + 1)) + ": " + fehlerBeimZeichnen);
      }
      kurvenPunkte.push(pts);
    });

    if (runtimeErrors.length > 0 && fehlerElem) {
      fehlerElem.textContent = runtimeErrors.join(" | ");
      fehlerElem.style.display = "block";
    } else if (compileErrors.length === 0 && fehlerElem) {
      fehlerElem.style.display = "none";
      fehlerElem.textContent = "";
    }

    var yMin = yMinFixed !== null ? yMinFixed : (isFinite(minVal) ? minVal : -2);
    var yMax = yMaxFixed !== null ? yMaxFixed : (isFinite(maxVal) ? maxVal : 2);
    if (yMinFixed === null && yMaxFixed === null) {
      var dy = yMax - yMin;
      if (dy <= 0.0001) { yMin -= 1; yMax += 1; }
      else { yMin -= 0.1 * dy; yMax += 0.1 * dy; }
    }
    if (yMax <= yMin) { yMax = yMin + 1; }

    function toScreenX(x) { return padL + ((x - xMin) / (xMax - xMin)) * plotW; }
    function toScreenY(y) { return padT + ((yMax - y) / (yMax - yMin)) * plotH; }

    // Achsen DOM aufbauen (ohne innerHTML)
    while (achsenG.firstChild) {
      achsenG.removeChild(achsenG.firstChild);
    }

    var x0 = toScreenX(0);
    var y0 = toScreenY(0);

    // X-Achse
    var xLineY = (y0 >= padT && y0 <= padT + plotH) ? y0 : (padT + plotH);
    var xLine = document.createElementNS(svgNS, "line");
    xLine.setAttribute("x1", String(padL));
    xLine.setAttribute("y1", String(xLineY));
    xLine.setAttribute("x2", String(padL + plotW));
    xLine.setAttribute("y2", String(xLineY));
    xLine.setAttribute("stroke", "var(--ink, #111)");
    xLine.setAttribute("stroke-width", "1.5");
    achsenG.appendChild(xLine);

    // Y-Achse
    var yLineX = (x0 >= padL && x0 <= padL + plotW) ? x0 : padL;
    var yLine = document.createElementNS(svgNS, "line");
    yLine.setAttribute("x1", String(yLineX));
    yLine.setAttribute("y1", String(padT));
    yLine.setAttribute("x2", String(yLineX));
    yLine.setAttribute("y2", String(padT + plotH));
    yLine.setAttribute("stroke", "var(--ink, #111)");
    yLine.setAttribute("stroke-width", "1.5");
    achsenG.appendChild(yLine);

    // Ticks X
    var xTicks = 5;
    for (var tx = 0; tx <= xTicks; tx++) {
      var vx = xMin + (tx / xTicks) * (xMax - xMin);
      var sx = toScreenX(vx);

      var tickX = document.createElementNS(svgNS, "line");
      tickX.setAttribute("x1", String(sx));
      tickX.setAttribute("y1", String(xLineY - 3));
      tickX.setAttribute("x2", String(sx));
      tickX.setAttribute("y2", String(xLineY + 3));
      tickX.setAttribute("stroke", "var(--ink, #111)");
      tickX.setAttribute("stroke-width", "1");
      achsenG.appendChild(tickX);

      var textX = document.createElementNS(svgNS, "text");
      textX.setAttribute("x", String(sx));
      textX.setAttribute("y", String(padT + plotH + 18));
      textX.setAttribute("font-size", "11");
      textX.setAttribute("fill", "var(--muted, #6b7280)");
      textX.setAttribute("text-anchor", "middle");
      textX.setAttribute("font-family", "var(--mono, monospace)");
      textX.textContent = String(+vx.toFixed(2));
      achsenG.appendChild(textX);
    }

    // Ticks Y
    var yTicks = 4;
    for (var ty = 0; ty <= yTicks; ty++) {
      var vy = yMin + (ty / yTicks) * (yMax - yMin);
      var sy = toScreenY(vy);

      var tickY = document.createElementNS(svgNS, "line");
      tickY.setAttribute("x1", String(yLineX - 3));
      tickY.setAttribute("y1", String(sy));
      tickY.setAttribute("x2", String(yLineX + 3));
      tickY.setAttribute("y2", String(sy));
      tickY.setAttribute("stroke", "var(--ink, #111)");
      tickY.setAttribute("stroke-width", "1");
      achsenG.appendChild(tickY);

      var textY = document.createElementNS(svgNS, "text");
      textY.setAttribute("x", String(padL - 6));
      textY.setAttribute("y", String(sy + 4));
      textY.setAttribute("font-size", "11");
      textY.setAttribute("fill", "var(--muted, #6b7280)");
      textY.setAttribute("text-anchor", "end");
      textY.setAttribute("font-family", "var(--mono, monospace)");
      textY.textContent = String(+vy.toFixed(2));
      achsenG.appendChild(textY);
    }

    // Kurven DOM aufbauen (ohne innerHTML)
    while (kurvenG.firstChild) {
      kurvenG.removeChild(kurvenG.firstChild);
    }

    kurvenPunkte.forEach(function(pts, idx) {
      var f = funktionen[idx] || {};
      var farbe = getFarbe(f.farbe, idx);
      var dash = '';
      if (f.stil === 'gestrichelt') dash = '6 4';
      else if (f.stil === 'gepunktet') dash = '2 3';

      var d = '';
      var inPath = false;
      for (var p = 0; p < pts.length; p++) {
        var pt = pts[p];
        if (typeof pt.y !== "number" || !isFinite(pt.y) || isNaN(pt.y)) {
          inPath = false;
          continue;
        }
        var px = toScreenX(pt.x);
        var py = toScreenY(pt.y);
        // Clamp visually within bounds
        if (py < padT - 50 || py > padT + plotH + 50) {
          inPath = false;
          continue;
        }
        if (!inPath) {
          d += ' M ' + px.toFixed(1) + ' ' + py.toFixed(1);
          inPath = true;
        } else {
          d += ' L ' + px.toFixed(1) + ' ' + py.toFixed(1);
        }
      }
      if (d) {
        var path = document.createElementNS(svgNS, "path");
        path.setAttribute("d", d);
        path.setAttribute("fill", "none");
        path.setAttribute("stroke", farbe);
        path.setAttribute("stroke-width", "2.5");
        path.setAttribute("stroke-linecap", "round");
        path.setAttribute("stroke-linejoin", "round");
        if (dash) {
          path.setAttribute("stroke-dasharray", dash);
        }
        kurvenG.appendChild(path);
      }
    });
  }

  zeichne();
})();

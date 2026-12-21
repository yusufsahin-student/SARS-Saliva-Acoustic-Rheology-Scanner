function plot(id, series, styles = {}) {
  const canvas = $(id);
  if (!canvas) return;
  series = series
    .map((s) => s.filter((p) => p.every(Number.isFinite)))
    .filter((s) => s.length);
  if (!series.length) return;
  const points = series.flat(),
    xs = points.map((p) => p[0]),
    ys = points.map((p) => p[1]);
  const min = Math.min(...xs),
    max = Math.max(...xs),
    full = max - min || 1;
  let lo = min,
    hi = min + full,
    y0 = Math.min(...ys),
    y1 = Math.max(...ys),
    dy = y1 - y0 || 1;
  y0 -= dy * 0.1;
  y1 += dy * 0.1;
  const ctx = canvas.getContext("2d"),
    colors = ["#0f766e", "#cc722d", "#647caa"];
  let cursor = null,
    previous = null;
  const fingers = new Map();
  function paint() {
    let w = canvas.clientWidth || 300,
      h = canvas.clientHeight || 175,
      s = devicePixelRatio || 1;
    canvas.width = w * s;
    canvas.height = h * s;
    ctx.scale(s, s);
    const X = (v) => 42 + ((v - lo) / (hi - lo)) * (w - 52),
      Y = (v) => h - 23 - ((v - y0) / (y1 - y0)) * (h - 46);
    ctx.font = "10px monospace";
    ctx.fillStyle = "#546c7c";
    ctx.strokeStyle = "#dce5e7";
    for (let j = 0; j < 4; j++) {
      let v = y0 + ((y1 - y0) * j) / 3,
        y = Y(v);
      ctx.beginPath();
      ctx.moveTo(42, y);
      ctx.lineTo(w - 8, y);
      ctx.stroke();
      ctx.fillText(Number(v.toPrecision(3)), 0, y + 3);
    }
    const axis = (v) =>
      styles.date
        ? new Date(v).toLocaleDateString("tr-TR", {
            day: "numeric",
            month: "numeric",
          })
        : styles.mhz
          ? fmt(v / 1e6, 4)
          : fmt(v, 0);
    ctx.fillText(axis(lo), 42, h - 4);
    ctx.textAlign = "right";
    ctx.fillText(axis(hi), w - 8, h - 4);
    ctx.textAlign = "left";
    ctx.save();
    ctx.beginPath();
    ctx.rect(42, 0, w - 50, h - 18);
    ctx.clip();
    series.forEach((line, k) => {
      ctx.strokeStyle = colors[k % 3];
      ctx.fillStyle = ctx.strokeStyle;
      ctx.lineWidth = 2;
      ctx.setLineDash(k === 1 ? [5, 3] : []);
      ctx.beginPath();
      line.forEach(([x, y], i) =>
        i ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y)),
      );
      ctx.stroke();
      if (line.length < 25)
        for (const [x, y] of line) {
          ctx.beginPath();
          ctx.arc(X(x), Y(y), 3, 0, 2 * Math.PI);
          ctx.fill();
        }
    });
    ctx.restore();
    if (cursor) {
      ctx.fillStyle = "#193849";
      ctx.fillText(
        axis(cursor[0]) + " · " + Number(cursor[1].toPrecision(5)),
        48,
        12,
      );
    }
  }
  function gesture() {
    let a = [...fingers.values()];
    return {
      mid: a.reduce((s, v) => s + v, 0) / a.length,
      dist: a.length === 2 ? Math.abs(a[1] - a[0]) : 0,
    };
  }
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId, e.offsetX);
    previous = gesture();
    let x = lo + ((e.offsetX - 42) / (canvas.clientWidth - 52)) * (hi - lo);
    cursor = series[0].reduce((a, b) =>
      Math.abs(a[0] - x) < Math.abs(b[0] - x) ? a : b,
    );
    paint();
  };
  canvas.onpointermove = (e) => {
    if (!fingers.has(e.pointerId)) return;
    fingers.set(e.pointerId, e.offsetX);
    const g = gesture(),
      span = hi - lo,
      newSpan =
        g.dist && previous.dist
          ? Math.min(full, Math.max(full / 30, (span * previous.dist) / g.dist))
          : span;
    const w = canvas.clientWidth - 52,
      anchor = lo + ((previous.mid - 42) / w) * span;
    lo = Math.min(
      min + full - newSpan,
      Math.max(min, anchor - ((g.mid - 42) / w) * newSpan),
    );
    hi = lo + newSpan;
    previous = g;
    paint();
  };
  canvas.onpointerup = canvas.onpointercancel = (e) => {
    fingers.delete(e.pointerId);
    previous = gesture();
  };
  canvas.ondblclick = () => {
    lo = min;
    hi = min + full;
    cursor = null;
    paint();
  };
  paint();
}
function comparison(r, c) {
  const b = r.ref ? read(r.ref)?.curves.find((v) => v.h === c.h) : null;
  if (!b) return {};
  return {
    df: c.params.fr - b.params.fr,
    dg: c.params.gamma - b.params.gamma,
    pct: 100 * (c.params.gamma / b.params.gamma - 1),
    b,
  };
}
function result() {
  if (!current) return dashboard();
  const r = current,
    c = r.curves[hindex] || r.curves[0],
    p = c.params,
    cmp = comparison(r, c),
    bands = JSON.parse(localStorage.bands || "null");
  const level =
    Number.isFinite(cmp.pct) && bands
      ? Math.abs(cmp.pct) < bands[0]
        ? 0
        : Math.abs(cmp.pct) < bands[1]
          ? 1
          : 2
      : -1;
  let status =
    ["Bazal aralıkta", "Hafif sapma", "Belirgin sapma"][level] ||
    (cmp.b ? "Deney eşikleri tanımlanmadı" : "Eşleşen bazal yok");
  let s =
    '<h1>Ölçüm sonucu</h1><div class="badges"><span>' +
    esc(r.profile) +
    "</span><span>" +
    esc(r.source) +
    "</span><span>" +
    esc(r.top) +
    '</span></div><div class="card state ' +
    (["green", "amber", "red"][level] || "") +
    '"><small>BAZALA GÖRE YARI BANT GENİŞLİĞİ</small><b class="metric">' +
    fmt(cmp.pct) +
    " %</b>" +
    status +
    "</div>" +
    select(
      "Harmonik (MHz)",
      "harm",
      r.curves.map((x) => x.h * 10),
      c.h * 10,
    ) +
    '<div class="grid"><div class="card">Δf<b class="metric">' +
    fmt(cmp.df, 0) +
    ' Hz</b></div><div class="card">ΔΓ<b class="metric">' +
    fmt(cmp.dg, 0) +
    " Hz</b></div></div><p>Numune " +
    fmt((c.temperature || r.temperature)?.[0]) +
    " °C · RF " +
    fmt((c.temperature || r.temperature)?.[1]) +
    " °C</p>";
  if (r.samples?.length)
    s +=
      "<small>" +
      r.samples.length +
      " çift sıcaklık kaydı · " +
      fmt((r.samples.at(-1).time - r.samples[0].time) / 1000, 1) +
      " sn</small>";
  if (cfg.mode === "lab") {
    s +=
      select("Eğri", "curve", ["G", "B", "|S11|"], curve) +
      '<div class="card"><small>' +
      esc(curve) +
      " · " +
      (curve === "|S11|" ? "genlik" : "S") +
      " / MHz · Ölçüm (yeşil)" +
      (curve === "G" ? " · Fit (turuncu)" : "") +
      (cmp.b ? " · Referans" : "") +
      '</small><canvas id="analysis"></canvas></div><div class="scroll"><table><tr>' +
      [
        "MHz",
        "fᵣ (Hz)",
        "Δf (Hz)",
        "Γ (Hz)",
        "ΔΓ (Hz)",
        "Q",
        "D ×10⁻⁶",
        "Rₘ (Ω)",
      ]
        .map((x) => "<th>" + x + "</th>")
        .join("") +
      "</tr>" +
      r.curves
        .map((x) => {
          let a = x.params,
            d = comparison(r, x);
          return (
            "<tr>" +
            [x.h * 10, a.fr, d.df, a.gamma, d.dg, a.Q, a.D * 1e6, a.Rm]
              .map((v) => "<td>" + fmt(v, 1) + "</td>")
              .join("") +
            "</tr>"
          );
        })
        .join("") +
      "</table></div>" +
      calibration(r, c, cmp);
  }
  if (r.skipped) s += "<p><small>Isıl kontrol atlandı.</small></p>";
  if (r.rinse === null) s += "<p><small>Durulama kontrolü atlandı.</small></p>";
  if (r.rinse)
    s +=
      "<p>Durulama · " +
      r.rinse
        .map(
          (x) =>
            x.h * 10 +
            " MHz: " +
            fmt(x.hz, 0) +
            " Hz · " +
            (Math.abs(x.hz) <= x.tolerance
              ? "bir tarama adımı içinde"
              : "referanstan sapma"),
        )
        .join(" / ") +
      "</p>";
  s +=
    "<p><small>" +
    disclaimer +
    "</small></p>" +
    btn("Kişisel / deney bazalı olarak seç", "setBaseline()") +
    btn("Dosyaya aktar", "go('files')");
  if (cfg.mode === "lab")
    s +=
      btn("Ham CSV kaydet", "quickExport('csv')") +
      btn("S1P kaydet", "quickExport('s1p')");
  return s;
}
function quickExport(type) {
  page = "files";
  render();
  $("exportH").value = current.curves[hindex].h * 10;
  exportFile(type);
}
function setBaseline() {
  localStorage.setItem("base:" + referenceKey(current), current.id);
  notify("Sonraki ölçümler için bazal seçildi.");
}
function calibration(r, c, d) {
  let key = ["kg", r.profile, r.source, r.top, c.h, r.ref].join(":"),
    k = Number(localStorage.getItem(key));
  let load = k > 0 && d.df < 0 ? -d.df / k : null,
    out = fmt(load, 4);
  let rho = Number(localStorage.getItem("density:" + r.id));
  let effective =
    Number.isFinite(load) && rho > 0 ? fmt((1000 * load * load) / rho, 3) : "—";
  return (
    '<div class="card"><b>Etkin akustik yük</b><p>√(ρη) · ' +
    out +
    " (SI)</p>" +
    (r.sample === "Su" || r.sample === "Gliserol"
      ? "<p>η etkin · " +
        effective +
        " mPa·s</p>" +
        btn("Sıvı yoğunluğu gir", "density()")
      : "") +
    "<small>Kuru kristal referansı ve bilinen Newton tipi standart ile tek noktalı kalibrasyon.</small>" +
    btn("Standart ile katsayı hesapla", "calibrate()") +
    "</div>"
  );
}
function density() {
  const rho = Number(prompt("Ölçüm sıcaklığında sıvı yoğunluğu (kg/m³)"));
  if (rho > 0) {
    localStorage.setItem("density:" + current.id, rho);
    render();
  }
}
function calibrate() {
  let r = current,
    c = r.curves[hindex],
    d = comparison(r, c);
  if (!r.ref || read(r.ref).kind !== "Kuru kristal" || !(d.df < 0))
    return notify("Kuru referansa göre negatif Δf gerekiyor.");
  const rho = Number(prompt("Standart yoğunluğu (kg/m³)")),
    eta = Number(prompt("Ölçüm sıcaklığında dinamik viskozite (Pa·s)"));
  if (rho > 0 && eta > 0) {
    localStorage.setItem(
      ["kg", r.profile, r.source, r.top, c.h, r.ref].join(":"),
      -d.df / Math.sqrt(rho * eta),
    );
    render();
  }
}
function drawResult() {
  if (!$("analysis")) return;
  let c = current.curves[hindex],
    p = c.params,
    comp = comparison(current, c),
    get = (pt) =>
      curve === "|S11|"
        ? Math.hypot(pt[1], pt[2])
        : adm(pt, current.top)[curve === "G" ? 0 : 1];
  let series = [c.raw.map((pt) => [pt[0], get(pt)])];
  if (curve === "G")
    series.push(
      c.raw.map(([f]) => [
        f,
        p.base +
          (p.slope * (f - p.lo)) / p.span +
          p.amp / (1 + ((f - p.fr) / p.gamma) ** 2),
      ]),
    );
  if (comp.b) series.push(comp.b.raw.map((pt) => [pt[0], get(pt)]));
  plot("analysis", series, { mhz: true });
}
let trendSource = sourceLabel();
function historyPage() {
  return (
    "<h1>Geçmiş ve trend</h1>" +
    profilePicker() +
    select(
      "Trend veri kaynağı",
      "trendSource",
      [
        "Demo",
        "Donanım",
        "Dosya",
        "USB + test NTC",
        "Demo RF + BLE",
        "Demo RF + test NTC",
      ],
      trendSource,
    ) +
    select("Gün aralığı", "days", [7, 14], days) +
    '<div class="card"><small>Δf / ΔΓ · Hz · ' +
    esc(trendSource) +
    " · " +
    esc(cfg.top) +
    '</small><canvas id="trend"></canvas><small id="trendInfo"></small></div>' +
    (cfg.mode === "lab" ? '<div id="groups"></div>' : "") +
    listHtml(rows())
  );
}
function drawTrend() {
  let a = [],
    b = [],
    groups = {};
  for (const row of rows().reverse()) {
    if (
      row.time < Date.now() - days * 864e5 ||
      row.source !== trendSource ||
      row.top !== cfg.top ||
      !row.ref
    )
      continue;
    let r = read(row.id),
      c = r.curves.find((x) => x.h === cfg.hs[0]);
    if (!c) continue;
    let d = comparison(r, c);
    if (!Number.isFinite(d.df)) continue;
    a.push([r.time, d.df]);
    b.push([r.time, d.dg]);
    (groups[r.tag || r.kind] ||= []).push(d.df);
  }
  $("trendInfo").textContent = a.length
    ? "Yeşil Δf · Turuncu ΔΓ · " + cfg.hs[0] * 10 + " MHz"
    : "Bu dönem için bazal ile eşleşen ölçüm yok.";
  plot("trend", [a, b], { date: true });
  if ($("groups"))
    $("groups").innerHTML =
      "<h2>Deney grupları · ortalama Δf</h2>" +
      Object.entries(groups)
        .map(([k, v]) => {
          let mean = v.reduce((a, b) => a + b) / v.length;
          return (
            '<div class="card">' +
            esc(k) +
            " · " +
            fmt(mean, 0) +
            " Hz · N=" +
            v.length +
            '<br><meter min="0" max="' +
            Math.max(1, ...Object.values(groups).flat().map(Math.abs)) +
            '" value="' +
            Math.abs(mean) +
            '"></meter></div>'
          );
        })
        .join("");
}
function files() {
  return (
    '<h1>Veri dosyaları</h1><div class="card"><b>NanoVNA-Saver içe aktar</b><p>Tek rezonans içeren 50 Ω Touchstone RI, MA, DB veya kompleks CSV.</p>' +
    btn("Dosya seç", "Tart.fileOpen()", "primary") +
    "</div>" +
    select("Ölçüm", "exportId", [], null) +
    '<div id="exports"></div>'
  );
}
function exportPanel() {
  let r = read($("exportId").value);
  $("exports").innerHTML = r
    ? select(
        "Harmonik (MHz)",
        "exportH",
        r.curves.map((c) => c.h * 10),
        r.curves[0].h * 10,
      ) +
      btn("Özet CSV", "exportFile('summary')") +
      (r.samples?.length
        ? btn("Sıcaklık CSV", "exportFile('temperatures')")
        : "") +
      btn("Ham CSV", "exportFile('csv')") +
      btn("Touchstone S1P", "exportFile('s1p')") +
      (r.curves.some((c) => c.raw[0].length === 9)
        ? btn("Touchstone S2P", "exportFile('s2p')")
        : "")
    : "<small>Dışa aktarmak için ölçüm kaydedin.</small>";
}
function exportFile(type) {
  let r = read($("exportId").value),
    c = r.curves.find((x) => x.h * 10 == $("exportH").value),
    data;
  if (type === "temperatures") {
    data =
      "time_ms,t_num_C,t_rf_C,source\n" +
      r.samples
        .map((p) => [p.time, ...p.values, r.source].join(","))
        .join("\n");
  } else if (type === "summary") {
    data =
      "harmonic,fr_Hz,df_Hz,gamma_Hz,dgamma_Hz,Q,D,Rm_ohm,t_num_C,t_rf_C,source,start_ms,end_ms\n" +
      r.curves
        .map((c) => {
          const p = c.params,
            d = comparison(r, c);
          return [
            c.h,
            p.fr,
            d.df,
            p.gamma,
            d.dg,
            p.Q,
            p.D,
            p.Rm,
            ...(c.temperature || r.temperature),
            r.source,
            c.startedAt,
            c.endedAt,
          ].join(",");
        })
        .join("\n");
  } else if (type === "csv")
    data = [
      "frequency_Hz,s11_re,s11_im,s21_re,s21_im,s12_re,s12_im,s22_re,s22_im"
        .split(",")
        .slice(0, c.raw[0].length)
        .join(","),
      ...c.raw.map((p) => p.join(",")),
    ].join("\n");
  else {
    if (type === "s2p" && c.raw.some((p) => p.length !== 9))
      return notify("S2P için dört ölçülmüş S-parametresi gerekir.");
    data =
      "# Hz S RI R 50\n" +
      c.raw.map((p) => p.slice(0, type === "s2p" ? 9 : 3).join(" ")).join("\n");
  }
  Tart.fileSave(
    "TART-" +
      r.time +
      "-" +
      c.h +
      "-" +
      type +
      "." +
      (["summary", "temperatures"].includes(type) ? "csv" : type),
    data,
  );
}
function importFile(text) {
  const raw = parseData(text, cfg.top),
    params = fit(raw, cfg.top),
    h = params.fr / 1e7,
    nearest = [1, 3, 5, 7, 9].reduce((a, b) =>
      Math.abs(a - h) < Math.abs(b - h) ? a : b,
    );
  let r = {
    id: Date.now() + "-import",
    time: Date.now(),
    profile: cfg.profile,
    kind: "Dosya",
    tag: "İçe aktarma",
    source: "Dosya",
    top: cfg.top,
    temperature: [null, null],
    curves: [{ h: nearest, raw, params }],
  };
  r.ref = baseline(r)?.id;
  save(r);
  openRecord(r.id);
}
function render() {
  $("mode").value = cfg.mode;
  $("mode").disabled = busy || page === "wizard";
  $("nav").innerHTML = [
    ["home", "Ölçüm"],
    ["connection", "Bağlantılar"],
    ["history", "Geçmiş"],
    ["files", "Dosyalar"],
  ]
    .map(([k, t]) =>
      btn(
        icon(k) + t,
        "go('" + k + "')",
        page === k || (page === "calibration" && k === "connection")
          ? "active"
          : "",
      ),
    )
    .join("");
  $("app").innerHTML = {
    home: dashboard,
    connection: connections,
    calibration: calibrationPage,
    wizard,
    result,
    history: historyPage,
    files,
  }[page]();
  const bind = (id, fn) => {
    if ($(id)) $(id).onchange = (e) => fn(e.target.value);
  };
  for (const id of ["profile", "source", "scenario", "top", "span", "slot"])
    bind(id, (v) => {
      cfg[id] = v;
      persist();
      if (page !== "wizard") render();
    });
  bind("activeTag", (v) => {
    cfg.tag = v.trim();
    persist();
  });
  bind("trendSource", (v) => {
    trendSource = v;
    render();
  });
  bind("refKind", (v) => (refKind = v));
  bind("days", (v) => {
    days = Number(v);
    render();
  });
  bind("curve", (v) => {
    curve = v;
    render();
  });
  bind("harm", (v) => {
    hindex = current.curves.findIndex((c) => c.h * 10 == v);
    render();
  });
  if (page === "history") drawTrend();
  if (page === "result") drawResult();
  if (page === "files") {
    let select = $("exportId");
    for (const r of rows()) {
      let o = new Option(
        (r.tag || r.kind) + " · " + new Date(r.time).toLocaleString("tr-TR"),
        r.id,
      );
      select.add(o);
    }
    if (current && rows().some((r) => r.id === current.id))
      select.value = current.id;
    bind("exportId", exportPanel);
    exportPanel();
  }
  if ($("thermal")) $("thermal").innerHTML = thermal();
  if (busy)
    document
      .querySelectorAll("button,input,select")
      .forEach((e) => (e.disabled = true));
}
function setBands() {
  const low = Number(prompt("Laboratuvar için hafif sapma eşiği · |ΔΓ%|")),
    high = Number(prompt("Belirgin sapma eşiği · |ΔΓ%|"));
  if (low > 0 && high > low) {
    localStorage.bands = JSON.stringify([low, high]);
    notify("Deneysel eşikler kaydedildi.");
  } else notify("İkinci eşik ilk eşikten büyük olmalı.");
}
$("mode").onchange = (e) => settings("mode", e.target.value);
render();

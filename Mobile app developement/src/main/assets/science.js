"use strict";
const div = ([a, b], [c, d]) => [
  (a * c + b * d) / (c * c + d * d),
  (b * c - a * d) / (c * c + d * d),
];
function adm(p, mode) {
  const [r, i] = mode === "S11" ? p.slice(1, 3) : p.slice(3, 5);
  return mode === "S11"
    ? div([1 - r, -i], [50 * (1 + r), 50 * i])
    : div([r, i], [100 * (1 - r), -100 * i]);
}
function simulate(center, span, h, n, load) {
  const fr = h * 1e7 - 900 * Math.sqrt(h) - load * 440 * Math.sqrt(h),
    gamma = 950 * Math.sqrt(h) + load * 160;
  return Array.from({ length: n }, (_, k) => {
    const f = center - span + (2 * span * k) / (n - 1),
      u = (f - fr) / gamma;
    const g = 0.00013 + 0.009 / (1 + u * u) + 0.000006 * Math.sin(k * 1.74),
      b = 0.0004 - (0.009 * u) / (1 + u * u);
    return [
      f,
      ...div([1 - 50 * g, -50 * b], [1 + 50 * g, 50 * b]),
      ...div([100 * g, 100 * b], [1 + 100 * g, 100 * b]),
    ];
  });
}
// At each trial center/width, solve the linear baseline, slope and amplitude.
function fit(points, mode) {
  const data = points
    .map((p) => [p[0], adm(p, mode)[0]])
    .filter((p) => p.every(Number.isFinite))
    .sort((a, b) => a[0] - b[0]);
  if (data.length < 9) throw Error("En az 9 geçerli kompleks nokta gerekiyor.");
  const lo = data[0][0],
    span = data.at(-1)[0] - lo;
  if (!(span > 0)) throw Error("Frekans aralığı geçersiz.");
  const x = data.map((p) => (p[0] - lo) / span),
    y = data.map((p) => p[1]),
    peak = y.indexOf(Math.max(...y));
  if (peak < 2 || peak >= y.length - 2)
    throw Error("Rezonans tarama sınırında.");
  function solve(c, w) {
    let m = [
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ];
    const shape = x.map((v) => 1 / (1 + ((v - c) / w) ** 2));
    for (let k = 0; k < x.length; k++) {
      const v = [1, x[k], shape[k], y[k]];
      for (let i = 0; i < 3; i++)
        for (let j = 0; j < 4; j++) m[i][j] += v[i] * v[j];
    }
    for (let i = 0; i < 3; i++) {
      let d = m[i][i];
      if (Math.abs(d) < 1e-14) return { err: Infinity };
      for (let j = i; j < 4; j++) m[i][j] /= d;
      for (let k = 0; k < 3; k++)
        if (k !== i) {
          let a = m[k][i];
          for (let j = i; j < 4; j++) m[k][j] -= a * m[i][j];
        }
    }
    const [base, slope, amp] = m.map((row) => row[3]);
    let err = amp > 0 ? 0 : Infinity;
    for (let k = 0; k < x.length; k++)
      err += (y[k] - base - slope * x[k] - amp * shape[k]) ** 2;
    return { err, c, w, base, slope, amp };
  }
  let best = { err: Infinity },
    dc = 0.025,
    dw = 0.45;
  for (let w = 0.003; w <= 0.5; w *= 1.6) {
    let a = solve(x[peak], w);
    if (a.err < best.err) best = a;
  }
  for (let iter = 0; iter < 24; iter++) {
    const cur = best;
    for (let i of [-1, 0, 1])
      for (let j of [-1, 0, 1]) {
        let c = cur.c + i * dc,
          w = cur.w * Math.exp(j * dw);
        if (c <= 0 || c >= 1 || w <= 0 || w > 0.6) continue;
        let a = solve(c, w);
        if (a.err < best.err) best = a;
      }
    if (best === cur) {
      dc *= 0.5;
      dw *= 0.5;
    }
  }
  const { c, w, base, slope, amp } = best,
    fr = lo + c * span,
    gamma = w * span,
    Q = fr / (2 * gamma);
  if (
    !Number.isFinite(Q) ||
    gamma < (span / (data.length - 1)) * 0.5 ||
    Math.sqrt(best.err / data.length) > amp * 0.2 ||
    c - w < 0 ||
    c + w > 1
  )
    throw Error(
      "Fit güvenilir değil. Tarama aralığını ve çözünürlüğünü kontrol edin.",
    );
  return { fr, gamma, Q, D: 1 / Q, Rm: 1 / amp, lo, span, base, slope, amp };
}
function parseData(text, mode) {
  const lines = text
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .map((s) => s.split("!")[0].trim())
    .filter(Boolean);
  let unit = 1e9,
    format = "MA",
    headers = null,
    result = [],
    touch = lines.some((l) => l.startsWith("#") && /\bS\b/i.test(l));
  const complex = (a, b) =>
    format === "RI"
      ? [a, b]
      : [
          (format === "DB" ? 10 ** (a / 20) : a) *
            Math.cos((b * Math.PI) / 180),
          (format === "DB" ? 10 ** (a / 20) : a) *
            Math.sin((b * Math.PI) / 180),
        ];
  for (const l of lines) {
    if (l.startsWith("#")) {
      if (touch) {
        const m = l
          .toUpperCase()
          .match(/^#\s*(HZ|KHZ|MHZ|GHZ)\s+S\s+(RI|MA|DB)(?:\s+R\s+([\d.]+))?/);
        if (!m || (m[3] && Number(m[3]) !== 50))
          throw Error("50 Ω S-parametre dosyası gerekiyor.");
        unit = { HZ: 1, KHZ: 1e3, MHZ: 1e6, GHZ: 1e9 }[m[1]];
        format = m[2];
      }
      continue;
    }
    const cells = l.split(/[,;\s]+/);
    if (!touch && !Number.isFinite(Number(cells[0]))) {
      headers = cells.map((s) => s.toLowerCase().replace(/[^a-z0-9]/g, ""));
      continue;
    }
    const v = cells.map(Number);
    let row;
    if (touch) {
      if (![3, 9].includes(v.length) || !v.every(Number.isFinite))
        throw Error("Geçersiz Touchstone satırı.");
      row = [v[0] * unit, ...complex(v[1], v[2])];
      if (v.length === 9)
        row.push(
          ...complex(v[3], v[4]),
          ...complex(v[5], v[6]),
          ...complex(v[7], v[8]),
        );
    } else {
      if (![3, 5, 9].includes(v.length) || !v.every(Number.isFinite))
        throw Error(
          "CSV sütunları: Hz, S11 reel, sanal ve isteğe bağlı S21 reel, sanal.",
        );
      row = v;
      if (headers && headers[0].includes("mhz")) row[0] *= 1e6;
    }
    if (!(row[0] > 0) || (mode === "S21" && row.length < 5))
      throw Error("Seçili topoloji için veri eksik.");
    result.push(row);
  }
  if (result.length > 12000 || result.length < 9)
    throw Error("9–12000 nokta içeren tek bir rezonans taraması seçin.");
  return result.sort((a, b) => a[0] - b[0]);
}

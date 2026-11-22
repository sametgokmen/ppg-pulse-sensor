/* PPG signal-chain simulator and heart-rate estimation.
 * Every result is a simulation. Nothing here is a hardware measurement. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.PPGSim = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const FS = 100, OVERSAMPLE = 16, ADC_FS = FS * OVERSAMPLE, SECONDS = 30;
  const VDD = 3.3, VMID = 1.65, SWING = 0.03;
  const R1 = 100e3, C1 = 1e-9, C2 = 1e-6, R2 = 330e3, R3 = 10e3, R4 = 1e6, C9 = 10e-9, R5 = 100e3, C3 = 330e-9;
  const ANALOG_NOISE_A_RTHZ = 1.41e-12; // calculated total at 2 uA

  const ADC_FULL_SCALE = 65535, BPM_MIN = 40, BPM_MAX = 200;
  const LIMITS = { minPulseMv: 5, maxClipped: 0.005, minConcentration: 0.45, minGoodBeats: 0.85,
    maxIbiCv: 0.12, maxDisagreement: 5, minResidual: 0.02 };

  // scipy.signal.butter(3, band, btype="band", fs=100, output="sos") and sosfilt_zi
  const FILTERS = {
    band: { sos: [[0.0021706908418476036, 0.004341381683695207, 0.0021706908418476036, 1, -1.6953850017940453, 0.7762447421208276],
      [1, 0, -1, 1, -1.7421304193880467, 0.7508212380387647], [1, -2, 1, 1, -1.9717924413694023, 0.9728408821929433]],
      zi: [[0.10520985888908593, -0.08118289629283361], [-0.10738054973093324, -0.10738054973093357], [0, 0]], pad: 21 },
    wave: { sos: [[0.04561778953383356, 0.09123557906766712, 0.04561778953383356, 1, -0.8638565792434496, 0.44697801152384653],
      [1, 0, -1, 1, -1.3210576914323189, 0.3423765257286831], [1, -2, 1, 1, -1.9690970330708124, 0.9700971717111336]],
      zi: [[0.2673035816147955, -0.09425118270549622], [-0.3129213711486284, -0.3129213711486293], [0, 0]], pad: 21 },
  };

  function rng(seed) {
    let a = seed >>> 0, spare = null;
    const uniform = () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const normal = () => {
      if (spare !== null) { const s = spare; spare = null; return s; }
      let u, v, q;
      do { u = 2 * uniform() - 1; v = 2 * uniform() - 1; q = u * u + v * v; } while (q >= 1 || q === 0);
      const m = Math.sqrt(-2 * Math.log(q) / q);
      spare = v * m;
      return u * m;
    };
    return { uniform, normal };
  }

  function addGaussian(p, center, sigma, amp) {
    const a = Math.max(0, Math.floor((center - 5 * sigma) * ADC_FS));
    const b = Math.min(p.length - 1, Math.ceil((center + 5 * sigma) * ADC_FS));
    for (let i = a; i <= b; i++) { const z = (i / ADC_FS - center) / sigma; p[i] += amp * Math.exp(-0.5 * z * z); }
  }

  function pulseWave(bpm, n, r) {
    const p = new Float64Array(n), scale = Math.min(1, 60 / bpm / 0.8);
    for (let tb = 0.3; tb < SECONDS; tb += (60 / bpm) * (1 + 0.03 * r.normal())) {
      addGaussian(p, tb + 0.15 * scale, 0.07 * scale, 1);
      addGaussian(p, tb + 0.42 * scale, 0.10 * scale, 0.35);
    }
    let max = 0;
    for (let i = 0; i < n; i++) if (p[i] > max) max = p[i];
    if (max > 0) for (let i = 0; i < n; i++) p[i] /= max;
    return p;
  }

  const clip = (v) => Math.min(VDD - SWING, Math.max(SWING, v));

  /* Time-domain model of the Rev B schematic, run at the ADC's 1600 Hz channel rate.
   * opts.stimulus(t) replaces the photocurrent, for frequency-response checks. */
  function simulate(opts) {
    const o = Object.assign({ bpm: 72, pi: 1, idcUa: 2, flickerNa: 0, motionNa: 0, adcMv: 2.29, seed: 1 }, opts);
    const n = SECONDS * ADC_FS, dt = 1 / ADC_FS, r = rng(o.seed), idc = o.idcUa * 1e-6;
    const pulse = o.pi > 0 && !o.stimulus ? pulseWave(o.bpm, n, r) : null;
    const bursts = [];
    for (let k = 0; k < 4; k++) bursts.push(3 + r.uniform() * (SECONDS - 6));
    const analogSigma = ANALOG_NOISE_A_RTHZ * Math.sqrt(ADC_FS / 2);

    const aTia = Math.exp(-dt / (R1 * C1)), aHp = Math.exp(-dt / (R2 * C2));
    const aGain = Math.exp(-dt / (R4 * C9)), aLp = Math.exp(-dt / (R5 * C3));
    const first = o.stimulus ? o.stimulus(0) : idc;
    let tia = clip(VMID + first * R1), hp = 0, prevTia = tia, gainLp = 0, ppg = VMID;

    const m = SECONDS * FS, current = new Float64Array(m), tiaOut = new Float64Array(m), ppgOut = new Float64Array(m);
    const counts = new Float64Array(m);
    let sumI = 0, sumT = 0, sumV = 0, sumC = 0, tiaSat = 0, gainSat = 0;

    for (let i = 0; i < n; i++) {
      const t = i * dt;
      let I;
      if (o.stimulus) I = o.stimulus(t);
      else {
        I = idc;
        if (pulse) I -= idc * (o.pi / 100) * pulse[i];
        if (pulse) I += idc * (o.pi / 100) * 0.05 * Math.sin(2 * Math.PI * 0.25 * t);
        if (o.flickerNa) I += o.flickerNa * 1e-9 * Math.sin(2 * Math.PI * 100.05 * t + 0.5);
        if (o.motionNa) for (const c of bursts) {
          const z = (t - c) / 0.25;
          if (Math.abs(z) < 5) I += o.motionNa * 1e-9 * Math.exp(-0.5 * z * z) * Math.sin(2 * Math.PI * 1.8 * (t - c));
        }
        I = Math.max(0, I + analogSigma * r.normal());
      }

      tia = clip(aTia * tia + (1 - aTia) * (VMID + I * R1));
      if (tia >= VDD - SWING - 1e-6) tiaSat++;
      hp = aHp * (hp + tia - prevTia);
      prevTia = tia;
      gainLp = aGain * gainLp + (1 - aGain) * hp;
      const gainOut = clip(VMID + hp + (R4 / R3) * gainLp);
      if (gainOut <= SWING + 1e-6 || gainOut >= VDD - SWING - 1e-6) gainSat++;
      ppg = aLp * ppg + (1 - aLp) * gainOut;

      const noisy = ppg + (o.stimulus ? 0 : o.adcMv * 1e-3 * r.normal());
      const code = Math.max(0, Math.min(4095, Math.floor((noisy / VDD) * 4096)));
      sumI += I; sumT += tia; sumV += ppg; sumC += code;
      if ((i + 1) % OVERSAMPLE === 0) {
        const j = (i + 1) / OVERSAMPLE - 1;
        current[j] = sumI / OVERSAMPLE; tiaOut[j] = sumT / OVERSAMPLE; ppgOut[j] = sumV / OVERSAMPLE; counts[j] = sumC;
        sumI = sumT = sumV = sumC = 0;
      }
    }
    return { current, tiaOut, ppgOut, counts, fs: FS, tiaSaturated: tiaSat / n, gainSaturated: gainSat / n };
  }

  function sosfilt(f, x, x0) {
    const y = new Float64Array(x);
    f.sos.forEach((s, k) => {
      let z0 = f.zi[k][0] * x0, z1 = f.zi[k][1] * x0;
      for (let i = 0; i < y.length; i++) {
        const v = y[i], out = s[0] * v + z0;
        z0 = s[1] * v - s[4] * out + z1;
        z1 = s[2] * v - s[5] * out;
        y[i] = out;
      }
    });
    return y;
  }

  function filtfilt(f, x) {
    const n = x.length, e = f.pad, ext = new Float64Array(n + 2 * e);
    for (let i = 0; i < e; i++) ext[i] = 2 * x[0] - x[e - i];
    ext.set(x, e);
    for (let i = 0; i < e; i++) ext[n + e + i] = 2 * x[n - 1] - x[n - 2 - i];
    const fwd = sosfilt(f, ext, ext[0]);
    const rev = Float64Array.from(fwd).reverse();
    const back = sosfilt(f, rev, rev[0]).reverse();
    return back.slice(e, e + n);
  }

  const mean = (a) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s / a.length; };
  const std = (a) => { const m = mean(a); let s = 0; for (let i = 0; i < a.length; i++) s += (a[i] - m) ** 2; return Math.sqrt(s / a.length); };
  function percentile(a, q) {
    const s = Float64Array.from(a).sort(), k = (q / 100) * (s.length - 1), l = Math.floor(k), h = Math.min(l + 1, s.length - 1);
    return s[l] + (s[h] - s[l]) * (k - l);
  }
  const median = (a) => percentile(a, 50);

  function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = (-2 * Math.PI) / len, half = len >> 1;
      for (let i = 0; i < n; i += len) for (let k = 0; k < half; k++) {
        const c = Math.cos(ang * k), s = Math.sin(ang * k), a = i + k, b = a + half;
        const tr = re[b] * c - im[b] * s, ti = re[b] * s + im[b] * c;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
      }
    }
  }

  // scipy.signal.welch: Hann window, 50 % overlap, linear detrend, median averaging
  function welch(x, fs) {
    const seg = Math.min(x.length, fs * 10), step = seg - (seg >> 1), nfft = 8192, bins = nfft / 2 + 1;
    const win = new Float64Array(seg);
    for (let i = 0; i < seg; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / seg);
    let w2 = 0;
    for (let i = 0; i < seg; i++) w2 += win[i] * win[i];
    const spectra = [], tm = (seg - 1) / 2;
    let tt = 0;
    for (let i = 0; i < seg; i++) tt += (i - tm) ** 2;
    for (let s = 0; s + seg <= x.length; s += step) {
      let my = 0, mty = 0;
      for (let i = 0; i < seg; i++) { my += x[s + i]; mty += (i - tm) * x[s + i]; }
      my /= seg; const slope = mty / tt;
      const re = new Float64Array(nfft), im = new Float64Array(nfft);
      for (let i = 0; i < seg; i++) re[i] = (x[s + i] - my - slope * (i - tm)) * win[i];
      fft(re, im);
      const p = new Float64Array(bins);
      for (let k = 0; k < bins; k++) p[k] = ((re[k] * re[k] + im[k] * im[k]) / (fs * w2)) * (k === 0 || k === bins - 1 ? 1 : 2);
      spectra.push(p);
    }
    const f = new Float64Array(bins), pxx = new Float64Array(bins), column = new Float64Array(spectra.length);
    for (let k = 0; k < bins; k++) {
      f[k] = (k * fs) / nfft;
      for (let j = 0; j < spectra.length; j++) column[j] = spectra[j][k];
      pxx[k] = median(column);
    }
    return { f, pxx };
  }

  const nearest = (f, v) => Math.max(0, Math.min(f.length - 1, Math.round((v / f[1]))));

  function fundamental(f, pxx) {
    let best = -1;
    for (let k = 0; k < f.length; k++) if (f[k] >= BPM_MIN / 60 && f[k] <= BPM_MAX / 60 && (best < 0 || pxx[k] > pxx[best])) best = k;
    let f0 = f[best];
    const half = f0 / 2;
    if (half >= BPM_MIN / 60 && pxx[nearest(f, half)] >= 0.25 * pxx[nearest(f, f0)]) f0 = half;
    return f0;
  }

  const linePower = (f, pxx, c) => { let s = 0; for (let k = 0; k < f.length; k++) if (Math.abs(f[k] - c) <= 0.15) s += pxx[k]; return s; };

  // scipy.signal.find_peaks with distance, then prominence
  function findPeaks(y, distance, prominence) {
    const cand = [];
    for (let i = 1, n = y.length - 1; i < n;) {
      if (y[i - 1] < y[i]) {
        let a = i + 1;
        while (a < n && y[a] === y[i]) a++;
        if (y[a] < y[i]) { cand.push(Math.floor((i + a - 1) / 2)); i = a; continue; }
      }
      i++;
    }
    const keep = new Uint8Array(cand.length).fill(1);
    const order = cand.map((_, k) => k).sort((p, q) => y[cand[p]] - y[cand[q]] || p - q);
    for (let o = order.length - 1; o >= 0; o--) {
      const j = order[o];
      if (!keep[j]) continue;
      for (let k = j - 1; k >= 0 && cand[j] - cand[k] < distance; k--) keep[k] = 0;
      for (let k = j + 1; k < cand.length && cand[k] - cand[j] < distance; k++) keep[k] = 0;
    }
    const out = [];
    cand.forEach((p, k) => {
      if (!keep[k]) return;
      let left = y[p], right = y[p];
      for (let i = p; i >= 0 && y[i] <= y[p]; i--) if (y[i] < left) left = y[i];
      for (let i = p; i < y.length && y[i] <= y[p]; i++) if (y[i] < right) right = y[i];
      if (y[p] - Math.max(left, right) >= prominence) out.push(p);
    });
    return out;
  }

  function waveformResidual(x, peaks, fs) {
    const w = filtfilt(FILTERS.wave, x).map((v) => -v);
    const gaps = []; for (let i = 1; i < peaks.length; i++) gaps.push(peaks[i] - peaks[i - 1]);
    const period = Math.trunc(median(gaps)), beat = new Float64Array(period);
    let count = 0;
    for (let i = 0; i < peaks.length - 1; i++) if (peaks[i] + period <= w.length) {
      for (let k = 0; k < period; k++) beat[k] += w[peaks[i] + k];
      count++;
    }
    const m = mean(beat) / count;
    let cc = 0, ss = 0, cs = 0, cb = 0, sb = 0, power = 0;
    for (let k = 0; k < period; k++) {
      beat[k] = beat[k] / count - m;
      const c = Math.cos((2 * Math.PI * k) / period), s = Math.sin((2 * Math.PI * k) / period);
      cc += c * c; ss += s * s; cs += c * s; cb += c * beat[k]; sb += s * beat[k]; power += beat[k] * beat[k];
    }
    const det = cc * ss - cs * cs, a = (cb * ss - sb * cs) / det, b = (sb * cc - cb * cs) / det;
    let residual = 0;
    for (let k = 0; k < period; k++) residual += (beat[k] - a * Math.cos((2 * Math.PI * k) / period) - b * Math.sin((2 * Math.PI * k) / period)) ** 2;
    return power > 0 ? residual / power : 0;
  }

  function analyze(raw, fs = FS) {
    const volts = Float64Array.from(raw, (v) => (v / ADC_FULL_SCALE) * VDD), m = mean(volts);
    const x = volts.map((v) => v - m);
    const y = filtfilt(FILTERS.band, x).map((v) => -v);
    const out = { filtered: y, peaks: [], bpm: NaN, valid: false, reason: "", bpmPeaks: NaN, bpmFft: NaN, sdnnMs: NaN,
      pulsePpMv: 1000 * (percentile(y, 95) - percentile(y, 5)), quality: {} };

    let clipped = 0;
    for (const v of raw) if (v <= 0.005 * ADC_FULL_SCALE || v >= 0.995 * ADC_FULL_SCALE) clipped++;
    out.quality.clippedFraction = clipped / raw.length;
    if (out.quality.clippedFraction > LIMITS.maxClipped) { out.reason = "clipped"; return out; }
    if (out.pulsePpMv < LIMITS.minPulseMv) { out.reason = "no_signal"; return out; }

    const { f, pxx } = welch(y, fs), f0 = fundamental(f, pxx);
    out.bpmFft = 60 * f0;
    const distance = Math.max(1, Math.trunc((0.6 * fs) / f0));
    const edge = Math.trunc(fs);
    const peaks = findPeaks(y, distance, 0.4 * std(y)).filter((p) => p >= edge && p < y.length - edge);
    out.peaks = peaks;
    if (peaks.length < 4) { out.reason = "too_few_beats"; return out; }

    const ibi = []; for (let i = 1; i < peaks.length; i++) ibi.push((peaks[i] - peaks[i - 1]) / fs);
    const plausible = ibi.filter((v) => v >= 60 / (BPM_MAX * 1.05) && v <= 60 / (BPM_MIN * 0.95));
    if (plausible.length < 3) { out.reason = "implausible_rate"; return out; }
    const med = median(plausible), good = plausible.filter((v) => Math.abs(v - med) < 0.25 * med);
    if (good.length < 3) { out.reason = "irregular_beats"; return out; }
    const goodMean = mean(good);
    out.bpmPeaks = 60 / goodMean;
    out.sdnnMs = 1000 * std(good);

    let total = 0, lines = 0;
    for (let k = 0; k < f.length; k++) if (f[k] >= 0.5 && f[k] <= 5) total += pxx[k];
    for (const h of [1, 2, 3]) if (h * f0 <= 5) lines += linePower(f, pxx, h * f0);
    const q = out.quality;
    q.spectralConcentration = total > 0 ? lines / total : 0;
    q.goodBeatFraction = good.length / ibi.length;
    q.ibiCv = std(good) / goodMean;
    q.waveformResidual = waveformResidual(x, peaks, fs);
    q.methodDisagreement = Math.abs(out.bpmPeaks - out.bpmFft);

    if (q.spectralConcentration < LIMITS.minConcentration) out.reason = "no_dominant_rhythm";
    else if (q.goodBeatFraction < LIMITS.minGoodBeats) out.reason = "irregular_beats";
    else if (q.ibiCv > LIMITS.maxIbiCv) out.reason = "irregular_beats";
    else if (q.methodDisagreement > LIMITS.maxDisagreement) out.reason = "methods_disagree";
    else if (out.bpmPeaks < BPM_MIN - 3 || out.bpmPeaks > BPM_MAX + 3) out.reason = "implausible_rate";
    else if (q.waveformResidual < LIMITS.minResidual) out.reason = "non_physiological_periodic";
    else { out.valid = true; out.bpm = out.bpmPeaks; }
    return out;
  }

  return { simulate, analyze, LIMITS, FS, SECONDS, VMID };
});

/*
 * PodGrip — syncing a camera clip to the recorder by sound, for shows whose cameras get no timecode but record the
 * room with their own mics. (On a show where the cameras record timecode instead of sound, this finds nothing, and
 * the clips stay "Not synced".)
 *
 * For each camera clip, a few windows of its sound (spread over the clip) are matched against each recorder take:
 *   1. coarse: the loudness envelope (100 per second) of the window against the whole take, keeping the best few
 *      places it could be;
 *   2. fine: the sound itself (4 kHz, speech band) against the take around each of those places, whitened (PHAT) so
 *      the sharp peak of the true match stands out; the best of them wins, to a fraction of a millisecond.
 * A clip is synced only when at least two windows agree on where it starts (within a frame); a clip too short for
 * two windows needs one very clear match. Anything else stays unsynced, to line up by hand.
 *
 * Pure JS (fft, envelope, prepareTake, matchWindow, combine); readPcm and syncClips need Node + ffmpeg.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (typeof window !== "undefined") window.PodAudioSync = api;
  else if (root) root.PodAudioSync = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var RATE = 4000;                 // samples per second of the sound that's matched
  var HOP = 40;                    // envelope: one value per 10 ms
  var ENV_RATE = RATE / HOP;
  var WINDOW_SEC = 20;             // length of each camera window
  var CANDIDATES = 5;              // coarse places checked finely
  var SEARCH_SEC = 1;              // fine search, either side of a coarse place
  var AGREE_SEC = 0.05;            // windows agree when within this (about a frame)
  var MIN_SCORE = 8;               // a clear fine match: peak over the spread of the rest
  var ONE_WINDOW_SCORE = 15;       // a lone window (short clip) has to be this clear. Measured on The Homeschool
                                   // Journal: true matches score 12–44, sound that doesn't match 4–7.5

  function nextPow2(n) { var p = 1; while (p < n) p <<= 1; return p; }

  /** In-place radix-2 FFT (inverse unscaled). */
  function fft(re, im, inverse) {
    var n = re.length, i, j, len, k;
    for (i = 1, j = 0; i < n; i++) {
      var bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { var t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (len = 2; len <= n; len <<= 1) {
      var ang = (inverse ? 2 : -2) * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang), half = len >> 1;
      for (i = 0; i < n; i += len) {
        var cr = 1, ci = 0;
        for (k = 0; k < half; k++) {
          var a = i + k, b = a + half;
          var vr = re[b] * cr - im[b] * ci, vi = re[b] * ci + im[b] * cr;
          re[b] = re[a] - vr; im[b] = im[a] - vi; re[a] += vr; im[a] += vi;
          var nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
        }
      }
    }
  }

  /** Loudness envelope at ENV_RATE: log RMS per 10 ms, mean removed. */
  function envelope(pcm) {
    var n = Math.floor(pcm.length / HOP), out = new Float64Array(n), sum = 0, i, k;
    for (i = 0; i < n; i++) {
      var e = 0;
      for (k = i * HOP; k < (i + 1) * HOP; k++) e += pcm[k] * pcm[k];
      out[i] = Math.log(1 + Math.sqrt(e / HOP));
      sum += out[i];
    }
    var mean = n ? sum / n : 0;
    for (i = 0; i < n; i++) out[i] -= mean;
    return out;
  }

  function spectrum(x, n) {
    var re = new Float64Array(n), im = new Float64Array(n);
    re.set(x.length > n ? x.subarray(0, n) : x);
    fft(re, im);
    return { re: re, im: im };
  }

  /**
   * Cross-correlation r[s] = Σ a[t]·b[t+s] for s from sLo to sHi (b's spectrum given at size n ≥ len(a) + len(b)).
   * phat: whiten first, so a true match is a sharp peak whatever the sounds' colour.
   */
  function xcorr(a, B, n, phat) {
    var A = spectrum(a, n), re = A.re, im = A.im, i;
    for (i = 0; i < n; i++) {
      var r = A.re[i] * B.re[i] + A.im[i] * B.im[i], q = A.re[i] * B.im[i] - A.im[i] * B.re[i];   // conj(A)·B
      if (phat) { var m = Math.sqrt(r * r + q * q) || 1; r /= m; q /= m; }
      re[i] = r; im[i] = q;
    }
    fft(re, im, true);
    return function (s) { return re[s >= 0 ? s : n + s]; };
  }

  /** A recorder take, ready to match against: its sound, its envelope and the envelope's spectrum. */
  function prepareTake(pcm, extra) {
    var env = envelope(pcm), n = nextPow2(env.length + WINDOW_SEC * ENV_RATE * 2);
    var take = { pcm: pcm, env: env, n: n, spec: spectrum(env, n), seconds: pcm.length / RATE };
    for (var k in extra || {}) take[k] = extra[k];
    return take;
  }

  /** The best few local maxima of f over [lo, hi], at least `apart` from each other. */
  function peaks(f, lo, hi, count, apart) {
    var all = [];
    for (var s = lo + 1; s < hi; s++) { var v = f(s); if (v > f(s - 1) && v >= f(s + 1)) all.push({ s: s, v: v }); }
    all.sort(function (a, b) { return b.v - a.v; });
    var out = [];
    for (var i = 0; i < all.length && out.length < count; i++) {
      if (out.every(function (p) { return Math.abs(p.s - all[i].s) >= apart; })) out.push(all[i]);
    }
    return out;
  }

  /**
   * Where a window of camera sound (4 kHz) sits in a take: { start (take seconds at the window's first sample),
   * score } or null. The window may hang off either end of the take by up to half its length.
   */
  function matchWindow(win, take) {
    var we = envelope(win);
    if (we.length < ENV_RATE * 2 || take.env.length < ENV_RATE * 2) return null;
    var coarse = xcorr(we, take.spec, take.n, true);
    var lo = -Math.floor(we.length / 2), hi = take.env.length - Math.ceil(we.length / 2);
    var cands = peaks(coarse, lo, hi, CANDIDATES, ENV_RATE);
    var best = null, pad = SEARCH_SEC * RATE;
    cands.forEach(function (c) {
      var at = c.s * HOP - pad;                                 // take sample where the fine search begins
      var from = Math.max(0, at), to = Math.min(take.pcm.length, at + win.length + 2 * pad);
      if (to - from < win.length / 2) return;
      var seg = take.pcm.subarray(from, to), n = nextPow2(win.length + seg.length);
      var f = xcorr(win, spectrum(seg, n), n, true);
      var sLo = Math.max(-(win.length - 1), at - from), sHi = Math.min(seg.length - 1, at - from + 2 * pad);
      var top = -Infinity, topS = 0, sum2 = 0, cnt = 0, s;
      for (s = sLo; s <= sHi; s++) { var v = f(s); sum2 += v * v; cnt++; if (v > top) { top = v; topS = s; } }
      var rest = 0, rc = 0;                                     // spread of everything away from the peak
      for (s = sLo; s <= sHi; s++) if (Math.abs(s - topS) > RATE / 100) { var u = f(s); rest += u * u; rc++; }
      var score = top / (Math.sqrt(rest / (rc || 1)) || 1);
      if (!best || score > best.score) best = { start: (from + topS) / RATE, score: score };
    });
    return best;
  }

  /**
   * One clip's windows -> where the clip starts in which take, or null when they don't agree.
   * windows: [{ at (seconds into the clip), take (an index), start, score }]. Returns { take, start (take seconds at
   * the clip's first frame; negative if the camera rolled first), agree, of, score }.
   */
  function combine(windows) {
    var good = windows.filter(function (w) { return w && w.score >= MIN_SCORE; });
    var best = null;
    good.forEach(function (w) {
      var s0 = w.start - w.at;
      var near = good.filter(function (x) { return x.take === w.take && Math.abs((x.start - x.at) - s0) <= AGREE_SEC; });
      if (!best || near.length > best.length || (near.length === best.length && sumScore(near) > sumScore(best))) best = near;
    });
    if (!best) return null;
    var lone = best.length === 1;
    if (lone && (windows.length > 1 || best[0].score < ONE_WINDOW_SCORE)) return null;
    var starts = best.map(function (x) { return x.start - x.at; }).sort(function (a, b) { return a - b; });
    return { take: best[0].take, start: starts[Math.floor(starts.length / 2)], agree: best.length, of: windows.length,
      score: Math.round(Math.min.apply(null, best.map(function (x) { return x.score; })) * 10) / 10 };
  }
  function sumScore(list) { return list.reduce(function (s, x) { return s + x.score; }, 0); }

  /** Where in a clip of `seconds` the windows go: 3 for a long clip, 2 for a medium one, else the whole clip. */
  function windowStarts(seconds) {
    if (!(seconds > WINDOW_SEC)) return [0];
    var free = seconds - WINDOW_SEC, fr = seconds > 180 ? [0.15, 0.5, 0.85] : seconds > 2.5 * WINDOW_SEC ? [0.2, 0.8] : [0];
    return fr.map(function (f) { return Math.round(f * free * 100) / 100; });
  }

  // ---------------------------------------------------------------- Node + ffmpeg
  /** Mono sound at RATE in the speech band (all channels mixed), from atSec for lenSec (whole file if no lenSec). */
  function readPcm(ffmpeg, file, atSec, lenSec) {
    var cp = require("child_process");
    var args = ["-v", "error"].concat(atSec ? ["-ss", String(atSec)] : [], lenSec ? ["-t", String(lenSec)] : [],
      ["-i", file, "-vn", "-sn", "-dn", "-ac", "1", "-ar", String(RATE), "-af", "highpass=f=150,lowpass=f=1800", "-f", "s16le", "-"]);
    var r = cp.spawnSync(ffmpeg, args, { maxBuffer: 1 << 30, windowsHide: true });
    if (r.error) throw r.error;
    var b = r.stdout || [], out = new Float32Array(Math.floor(b.length / 2));
    for (var i = 0; i < out.length; i++) out[i] = b.readInt16LE(i * 2);
    return out;
  }

  /**
   * Sync camera clips by sound. cams: clip facts ({ path, name, frames }); takes: [{ wavs: [{ path, frames }] in
   * order, tc0 (the take's timecode, frames) }]. Each clip it can place gets tc (frames, in the takes' timecode),
   * syncedBy "sound" and sound { agree, of, score }; the others get soundTried. o: { log }.
   */
  function syncClips(ffmpeg, cams, takes, o) {
    o = o || {};
    var log = o.log || function () {};
    var prepared = takes.map(function (t, i) {
      log("reading the recorder's sound, take " + (i + 1) + " of " + takes.length);
      var parts = t.wavs.map(function (w) { return readPcm(ffmpeg, w.path); });
      var len = parts.reduce(function (s, p) { return s + p.length; }, 0), pcm = new Float32Array(len), pos = 0;
      parts.forEach(function (p) { pcm.set(p, pos); pos += p.length; });
      return prepareTake(pcm, { tc0: t.tc0 });
    });
    cams.forEach(function (c) {
      log("matching the sound of " + c.name);
      var seconds = c.frames * 1001 / 24000;
      var wins = [];
      windowStarts(seconds).forEach(function (at) {
        var pcm = readPcm(ffmpeg, c.path, at, WINDOW_SEC);
        var best = null;
        prepared.forEach(function (t, ti) {
          var m = matchWindow(pcm, t);
          if (m && (!best || m.score > best.score)) best = { at: at, take: ti, start: m.start, score: m.score };
        });
        wins.push(best);
      });
      var r = combine(wins);
      c.soundTried = true;
      if (!r) { log("  no clear match"); return; }
      c.tc = prepared[r.take].tc0 + Math.round(r.start * 24000 / 1001);
      c.syncedBy = "sound";
      c.sound = { agree: r.agree, of: r.of, score: r.score, startSec: Math.round(r.start * 1000) / 1000 };
      log("  starts " + r.start.toFixed(3) + " s into take " + (r.take + 1) + " (" + r.agree + " of " + r.of + " windows agree)");
    });
    return cams;
  }

  return { RATE: RATE, WINDOW_SEC: WINDOW_SEC, MIN_SCORE: MIN_SCORE, fft: fft, envelope: envelope, prepareTake: prepareTake,
    matchWindow: matchWindow, combine: combine, windowStarts: windowStarts, readPcm: readPcm, syncClips: syncClips };
});

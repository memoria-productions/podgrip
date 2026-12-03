/*
 * PodGrip — timecode sync planner.
 *
 * Lays an episode's camera clips and F6 WAVs out on one timeline by timecode, the way David's Resolve routine
 * does, without Resolve:
 *   - each F6 take (_001, _002, …) is a group; its WAV splits (_0001, _0002) sit end to end at their own timecode
 *     (the F6 splits seamlessly, so that's the same as chaining by length);
 *   - camera clips join the take whose audio they overlap, at their LTC timecode;
 *   - take 1 starts the timeline; each later take follows the one before after a short gap (as David drags them);
 *   - clips with no timecode, or that overlap no take, go at the end, flagged.
 * One video track per camera, the wide first. Pure: the caller supplies clip facts.
 *
 * Which camera is which: by its serial number (from the clip's own metadata), else its folder (footage\cam_1\…)
 * and body name and lens. The wide is the 24-70 at its widest: of the cameras on a 24-70, the one at the shortest
 * focal length (a second 24-70 zoomed in is a closeup, like the 70-200s). With no focal lengths, any 24-70 is the
 * wide; with no 24-70, the camera at the shortest focal length is, unless it's on a 70-200: that's always a closeup.
 *
 * plan(clips, opts) where clips are
 *   { kind: "camera", name, path, body, lens, tc (frames, null = no LTC), frames (length), syncedBy ("sound" when tc
 *     came from matching its sound to the recorder's, lib/episode.js), soundTried,
 *     folder (its subfolder of footage, or null), serial, focal (mm, or null) }
 *   { kind: "wav", name, path, date (yymmdd), take, part, tc, frames, channels }   (take null = not an F6 file)
 * opts: { date: the episode day (yymmdd), gapFrames between takes (2 s), leadFrames of space before the first
 *   clip (0), expectWide (true: warn if no 24-70) }
 * split(clips, opts) separates the episode take from the short promo takes, each laid out with plan().
 * Positions are in timeline frames at 23.976 (timecode frames at 24 nominal map 1:1 onto them).
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (typeof window !== "undefined") window.PodSync = api;
  else if (root) root.PodSync = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var FPS = 24, DAY = FPS * 86400;
  /** b − a in frames, across midnight: the shorter way round. */
  function delta(a, b) { var d = (((b - a) % DAY) + DAY) % DAY; return d > DAY / 2 ? d - DAY : d; }

  function isWide(lens) { return /24-70/.test(lens || ""); }
  /** A closeup lens: one whose short end is 70 mm or more (the 70-200), never the wide. */
  function isTele(lens) { var m = /(\d+)(?:-\d+)?\s*mm/i.exec(lens || ""); return !!m && Number(m[1]) >= 70; }

  /** A camera's focal length: its longest clip's that has one (mm), or null. */
  function trackFocal(t) {
    var withFocal = t.clips.filter(function (c) { return c.focal > 0; });
    if (!withFocal.length) return null;
    return withFocal.sort(function (a, b) { return b.frames - a.frames; })[0].focal;
  }

  /**
   * The wide: of the 24-70 cameras the shortest focal length; then any 24-70; else the shortest focal length of the
   * cameras that aren't on a closeup lens (a 70-200 is always a closeup).
   */
  function pickWide(tracks) {
    var pool = tracks.filter(function (t) { return !isTele(t.lens); });
    var shortest = function (list) {
      var known = list.filter(function (t) { return t.focal !== null; });
      return known.sort(function (a, b) { return a.focal - b.focal || b.synced - a.synced; })[0] || null;
    };
    var lensWide = pool.filter(function (t) { return isWide(t.lens); });
    if (lensWide.length) return { track: shortest(lensWide) || lensWide.sort(function (a, b) { return b.synced - a.synced; })[0], by: shortest(lensWide) ? "focal" : "lens", lensWide: lensWide };
    var any = shortest(pool);
    return any ? { track: any, by: "focal only", lensWide: [] } : null;
  }

  /** How a camera is named in logs: its folder (cam_2), else its body name (A7S3_1). */
  function label(t) { return t.folder || t.body; }
  function mm(f) { return f === null || f === undefined ? "" : (Math.round(f * 10) / 10) + " mm"; }

  /** One camera in plain words: "cam_2 (A7S3_1, the wide: 24-70mm at 52.7 mm)". */
  function describe(t) {
    var lens = ((t.lens || "").match(/\d+(?:-\d+)?mm/) || [])[0] || t.lens || "";
    var how = [lens, t.focal ? "at " + mm(t.focal) : ""].filter(Boolean).join(" ");
    var what = (t.wide ? "the wide" : "closeup") + (how ? ": " + how : "");
    return label(t) + " (" + (t.folder ? t.body + ", " : "") + what + ")";
  }

  function plan(clips, opts) {
    opts = opts || {};
    var gap = opts.gapFrames !== undefined ? opts.gapFrames : 2 * FPS;
    var warnings = [];
    var cams = clips.filter(function (c) { return c.kind === "camera"; });
    // Only the F6's own files: leftovers like "… Audio Extracted.wav" have no take number. Files from another day
    // (opts.date, yymmdd) are left out too, when the episode's own day has audio.
    var wavs = clips.filter(function (c) { return c.kind === "wav"; }), stray = wavs.filter(function (w) { return !w.take; });
    if (stray.length) warnings.push(stray.length + " WAV file(s) that aren't F6 recordings left out (" + stray.map(function (w) { return w.name; }).slice(0, 3).join(", ") + (stray.length > 3 ? "…" : "") + ")");
    wavs = wavs.filter(function (w) { return w.take; });
    if (opts.date && wavs.some(function (w) { return w.date === opts.date; })) {
      wavs.filter(function (w) { return w.date && w.date !== opts.date; }).forEach(function (w) { warnings.push(w.name + ": recorded on another day, left out"); });
      wavs = wavs.filter(function (w) { return !w.date || w.date === opts.date; });
    }

    // Takes: WAVs grouped by take number, each placed at its own timecode relative to the take's first part.
    var takes = {};
    wavs.forEach(function (w) {
      if (w.tc === null || w.tc === undefined) { warnings.push(w.name + ": no BWF timecode, left out"); return; }
      var key = (w.date || "") + "_" + (1000 + w.take);
      (takes[key] = takes[key] || { take: w.take, date: w.date || null, wavs: [], cams: [] }).wavs.push(w);
    });
    var takeList = Object.keys(takes).sort().map(function (k) { return takes[k]; });
    takeList.forEach(function (t) {
      t.wavs.sort(function (a, b) { return a.part - b.part; });
      t.tc0 = t.wavs[0].tc;
      t.wavs.forEach(function (w) { w.rel = delta(t.tc0, w.tc); });
      t.lo = 0; t.hi = Math.max.apply(null, t.wavs.map(function (w) { return w.rel + w.frames; }));
      // Splits should butt up exactly; say so if they don't.
      for (var i = 1; i < t.wavs.length; i++) {
        var p = t.wavs[i - 1], d = t.wavs[i].rel - (p.rel + p.frames);
        if (Math.abs(d) > 1) warnings.push(t.wavs[i].name + " starts " + (d / FPS * 1.001).toFixed(2) + " s from the end of " + p.name);
      }
    });

    // Cameras join the take whose audio they overlap most.
    var loose = [];
    cams.forEach(function (c) {
      if (c.tc === null || c.tc === undefined) {
        loose.push(c);
        warnings.push(c.name + (c.soundTried ? ": no timecode on its audio, and its sound doesn't clearly match the recorder's: put at the end"
          : ": no timecode on its audio (not on the F6 splitter?), put at the end"));
        return;
      }
      var best = null;
      takeList.forEach(function (t) {
        var a = delta(t.tc0, c.tc), ov = Math.min(a + c.frames, t.hi) - Math.max(a, t.lo);
        if (ov > 0 && (!best || ov > best.ov)) best = { t: t, a: a, ov: ov };
      });
      if (!best) { loose.push(c); warnings.push(c.name + ": overlaps none of the audio, put at the end"); return; }
      c.rel = best.a; best.t.cams.push(c);
    });

    // Take extents (cameras can start before or run past the audio), then lay the takes end to end.
    // Lead-in: David leaves room before the first clip so a sync nudge never pushes media off the left edge.
    var pos = opts.leadFrames || 0;
    takeList.forEach(function (t) {
      t.cams.forEach(function (c) { t.lo = Math.min(t.lo, c.rel); t.hi = Math.max(t.hi, c.rel + c.frames); });
      t.offset = pos - t.lo;
      t.wavs.forEach(function (w) { w.start = t.offset + w.rel; });
      t.cams.forEach(function (c) { c.start = t.offset + c.rel; });
      pos = t.offset + t.hi + gap;
    });
    loose.forEach(function (c) { c.start = pos; c.unsynced = true; pos += c.frames + gap; });

    // Video tracks: one per camera. Two bodies can share a name (two "A7S3-3"s on the same lens), so a camera is its
    // serial number when the clip has one, else its folder + body name + lens. If a camera still overlaps itself,
    // the overlapping clips get a track of their own. The wide always goes first (V1, even if its clips couldn't be
    // synced: they're flagged), then the cameras with synced footage: in folder order when they have folders
    // (cam_1, cam_3), else most footage first; then by name.
    var groups = {}, order = [];
    cams.forEach(function (c) {
      var k = c.serial ? "serial " + c.serial : (c.folder || "") + "|" + c.body + "|" + (c.lens || "");
      if (!groups[k]) { groups[k] = []; order.push(k); }
      groups[k].push(c);
    });
    var tracks = [];
    order.forEach(function (k) {
      var mine = [];
      groups[k].sort(function (a, b) { return a.start - b.start; }).forEach(function (c) {
        var t = mine.filter(function (x) { var last = x.clips[x.clips.length - 1]; return last.start + last.frames <= c.start; })[0];
        if (!t) { t = { body: c.body, lens: c.lens || null, folder: c.folder || null, serial: c.serial || null, clips: [] }; mine.push(t); tracks.push(t); }
        t.clips.push(c);
      });
    });
    tracks.forEach(function (t) {
      t.focal = trackFocal(t);
      t.synced = t.clips.reduce(function (s, c) { return s + (c.unsynced ? 0 : c.frames); }, 0);
    });
    var pick = pickWide(tracks);
    tracks.forEach(function (t) { t.wide = !!pick && t === pick.track; t.role = t.wide ? "wide" : "closeup"; });
    tracks.sort(function (a, b) {
      var byName = (label(a) < label(b) ? -1 : label(a) > label(b) ? 1 : 0) || ((a.serial || "") < (b.serial || "") ? -1 : 1);
      return (b.wide ? 1 : 0) - (a.wide ? 1 : 0) || (b.synced > 0) - (a.synced > 0) ||
        (a.folder && b.folder ? byName : b.synced - a.synced || byName);
    });
    if (opts.expectWide !== false && tracks.length) {
      if (!pick) warnings.push("no camera has the 24-70 lens" + (tracks.every(function (t) { return isTele(t.lens); }) ? " (only closeup lenses)" : " and no clip says its focal length") + ": couldn't tell which is the wide, so V1 is " + label(tracks[0]));
      else if (pick.by === "focal only") warnings.push("no camera has the 24-70 lens: the wide is the one at the shortest focal length, " + label(pick.track) + " at " + mm(pick.track.focal));
      if (pick && pick.by === "lens" && pick.lensWide.length > 1) warnings.push("more than one camera has the 24-70 lens and their clips don't say how far they're zoomed in; V1 is the one with the most footage (" + label(pick.track) + ")");
    }

    var allWavs = takeList.reduce(function (a, t) { return a.concat(t.wavs); }, []);
    var channels = allWavs.reduce(function (m, w) { return Math.max(m, w.channels || 0); }, 0);
    var duration = pos > 0 ? pos - gap : 0;
    return { video: tracks, wavs: allWavs, channels: channels, takes: takeList, durationFrames: duration, warnings: warnings };
  }

  /**
   * split(clips, opts) -> { episode: plan, promos: plan or null }. The episode is the day's longest F6 take; every
   * other take is a short promo recording (made for Instagram around the show), laid out on its own with its
   * cameras. Across the 2026 episodes the episode take runs 32–71 min and the promos 0.3–4 min, so a "promo"
   * over 5 min is flagged for a person to check. Clips with no timecode stay with the episode, where they're flagged.
   */
  var PROMO_CHECK_FRAMES = 5 * 60 * FPS;
  function split(clips, opts) {
    var all = plan(clips, opts);
    if (all.takes.length < 2) return { episode: all, promos: null };
    var len = function (t) { return t.wavs.reduce(function (s, w) { return s + w.frames; }, 0); };
    var main = all.takes.slice().sort(function (a, b) { return len(b) - len(a); })[0];
    var promoClips = [], notes = [];
    all.takes.forEach(function (t) {
      if (t === main) return;
      promoClips = promoClips.concat(t.wavs, t.cams);
      if (len(t) > PROMO_CHECK_FRAMES)
        notes.push("take " + t.take + " (" + (len(t) / FPS * 1.001 / 60).toFixed(1) + " min) is long for a promo: check it isn't part of the episode");
    });
    var episode = plan(clips.filter(function (c) { return promoClips.indexOf(c) < 0; }), opts);
    // Promos are often shot on the dolly alone, so a missing wide isn't worth a warning there.
    var promos = plan(promoClips, Object.assign({}, opts, { expectWide: false }));
    episode.warnings = episode.warnings.concat(notes, promos.warnings.map(function (w) { return "promos: " + w; }));
    return { episode: episode, promos: promos };
  }

  return { FPS: FPS, plan: plan, split: split, delta: delta, isWide: isWide, isTele: isTele, label: label, describe: describe };
});

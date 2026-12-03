/*
 * PodGrip — Sony per-frame camera metadata ("rtmd", SMPTE RDD 18), read from the clip itself.
 *
 * Every Sony XAVC clip carries a data track with one packet per frame: the lens (focal length, focus distance,
 * f-number) and the camera body (model and serial number). The sidecar M01.XML only names the lens, so this is where
 * PodGrip finds how far each camera is zoomed in (the wide is the 24-70 at its widest), and which body shot a clip
 * when two bodies share a name ("A7S3-3" on both).
 *
 * A packet: a header (its length in the first two bytes), then sets, each a 16-byte key (06 0E 2B 34 …) and a BER
 * length, holding items of tag (2 bytes), length (2 bytes) and value. Distances (focal length, focus) are 2 bytes:
 * a signed 4-bit power of ten and a 12-bit number of metres, so C319 = 793 × 10^-4 m = 79.3 mm.
 *
 * Pure JS (parse); clipLens needs Node + ffmpeg.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (typeof window !== "undefined") window.PodRtmd = api;
  else if (root) root.PodRtmd = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var TAG = { FNUMBER: 0x8000, FOCUS: 0x8001, FOCAL_35MM: 0x8004, FOCAL: 0x8005, SERIAL: 0x8114 };

  function u16(b, i) { return (b[i] << 8) | b[i + 1]; }
  function isKey(b, i) { return b[i] === 0x06 && b[i + 1] === 0x0e && b[i + 2] === 0x2b && b[i + 3] === 0x34; }

  /** Every item in one packet: { tag: bytes } (the first of each tag). */
  function items(b) {
    var out = {}, pos = b.length >= 2 ? u16(b, 0) : 0;
    while (pos + 17 <= b.length && isKey(b, pos)) {
      pos += 16;
      var len = b[pos++];
      if (len & 0x80) { var n = len & 0x7f; len = 0; for (var k = 0; k < n; k++) len = len * 256 + b[pos++]; }
      var end = Math.min(pos + len, b.length);
      while (pos + 4 <= end) {
        var tag = u16(b, pos), l = u16(b, pos + 2);
        if (!tag && !l) break;
        if (!(tag in out)) out[tag] = b.slice(pos + 4, Math.min(pos + 4 + l, end));
        pos += 4 + l;
      }
      pos = end;
    }
    return out;
  }

  /** A 2-byte RDD 18 distance, in metres (null for none). */
  function distance(v) {
    if (v == null || v === 0 || v === 0xffff) return null;
    var e = (v >> 12) & 0xf;
    if (e >= 8) e -= 16;
    return (v & 0xfff) * Math.pow(10, e);
  }

  function round(x, d) { var p = Math.pow(10, d); return Math.round(x * p) / p; }

  /**
   * What one packet says: { focal (mm, actual), focal35 (mm, 35 mm equivalent), focus (m), fnumber, serial
   * ("ILCE-7SM3 3412910") }, each null when it isn't there. Null if the packet has none of them.
   */
  function parse(buf) {
    var b = buf instanceof Uint8Array ? buf : new Uint8Array(buf || []);
    var it = items(b), word = function (t) { return it[t] && it[t].length >= 2 ? u16(it[t], 0) : null; };
    var mm = function (t) { var m = distance(word(t)); return m === null ? null : round(m * 1000, 1); };
    var f = word(TAG.FNUMBER), focus = distance(word(TAG.FOCUS));
    var serial = null;
    if (it[TAG.SERIAL]) {
      var s = "";
      for (var i = 0; i < it[TAG.SERIAL].length && it[TAG.SERIAL][i]; i++) s += String.fromCharCode(it[TAG.SERIAL][i]);
      serial = s.trim() || null;
    }
    var out = { focal: mm(TAG.FOCAL), focal35: mm(TAG.FOCAL_35MM), focus: focus === null ? null : round(focus, 2),
      fnumber: f === null ? null : round(Math.pow(2, 8 - f / 8192), 1), serial: serial };
    return out.focal === null && out.focal35 === null && out.fnumber === null && !out.serial ? null : out;
  }

  /**
   * One frame's metadata from a clip, at atSec (default: the start), read with ffmpeg: copies a single packet of the
   * data track, so it's quick even for a big clip on a network share. Null if the clip has no Sony data track.
   */
  function clipLens(ffmpeg, file, opts) {
    opts = opts || {};
    var cp = require("child_process");
    var args = ["-v", "error"].concat(opts.atSec ? ["-ss", String(opts.atSec)] : [])
      .concat(["-i", file, "-map", "0:d:0", "-c", "copy", "-frames:d", "1", "-f", "data", "-"]);
    var r = cp.spawnSync(ffmpeg, args, { maxBuffer: 1 << 24, windowsHide: true });
    if (r.error || !r.stdout || !r.stdout.length) return null;
    return parse(r.stdout);
  }

  return { TAG: TAG, parse: parse, distance: distance, clipLens: clipLens };
});

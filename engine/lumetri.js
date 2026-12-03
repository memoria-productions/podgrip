/*
 * PodGrip — Lumetri Color with the show LUT, for the assembly XML.
 *
 * Premiere's scripting can't set Lumetri's Creative Look to a LUT file ("Illegal Parameter type"; Adobe: there's no
 * API for it). An imported XML can: Premiere writes the whole effect into its XML exports and reads it back, following
 * the LUT path and Creative Saturation it finds (checked in Premiere 25.2, 2026-12-03). engine/lumetri_template.js
 * holds one such export with the path and saturation left open (tools/lumetri_template.js makes it).
 *
 *   filter(lut, saturation)   the <filter> lines for a clipitem: Lumetri Color, Creative Look = that LUT file,
 *                             Creative Saturation (null: 100, Lumetri's default)
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./lumetri_template.js"));
  else root.PodGripLumetri = factory(root.PodGripLumetriTemplate);
})(typeof self !== "undefined" ? self : this, function (T) {
  "use strict";

  var B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

  function base64(bytes) {
    var out = "", i, n;
    for (i = 0; i < bytes.length; i += 3) {
      n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0);
      out += B64.charAt((n >> 18) & 63) + B64.charAt((n >> 12) & 63) +
        (i + 1 < bytes.length ? B64.charAt((n >> 6) & 63) : "=") + (i + 2 < bytes.length ? B64.charAt(n & 63) : "=");
    }
    return out;
  }

  function utf8(s) {
    var out = [], i, c;
    for (i = 0; i < s.length; i++) {
      c = s.charCodeAt(i);
      if (c >= 0xd800 && c < 0xdc00 && i + 1 < s.length) c = 0x10000 + ((c - 0xd800) << 10) + (s.charCodeAt(++i) - 0xdc00);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
      else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return out;
  }

  function utf16le(s) {
    var out = [], i, c;
    for (i = 0; i < s.length; i++) { c = s.charCodeAt(i); out.push(c & 255, c >> 8); }
    return out;
  }

  /** Premiere writes Windows paths with backslashes: a chosen file with forward slashes (M:/…) is turned round. */
  function windowsPath(p) {
    p = String(p);
    return /^([A-Za-z]:[\\/]|[\\/]{2})/.test(p) ? p.replace(/\//g, "\\") : p;
  }

  /** Premiere's way of writing a number in a parameter value: 90 -> "90.", 92.5 -> "92.5". */
  function number(v) { var s = String(+v); return s.indexOf(".") < 0 && s.indexOf("e") < 0 ? s + "." : s; }

  function filter(lut, saturation) {
    if (!lut) throw new Error("No LUT given");
    var p = windowsPath(lut), sat = saturation === null || saturation === undefined || saturation === "" ? 100 : +saturation;
    if (!isFinite(sat)) throw new Error("Not a saturation: " + saturation);
    var blob = base64(utf8(T.BLOB.split("{{LUT}}").join(p))), text = base64(utf16le(p + "\u0000"));
    return T.FILTER.map(function (l) { return l.replace("{{BLOB}}", blob).replace("{{LUT16}}", text).replace("{{SAT}}", number(sat)); });
  }

  return { filter: filter, windowsPath: windowsPath, base64: base64, utf8: utf8, utf16le: utf16le };
});

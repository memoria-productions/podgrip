/*
 * PodGrip — the show LUT (Node). Choosing the show's LUT is part of setting up: PodGrip never goes looking for one,
 * because other people keep their LUTs wherever they like and a guess could put the wrong look on every camera.
 * The panel remembers the LUT chosen for each show (family of projects: classical_et_cetera, margin_notes…), on
 * each PC, and puts it on the cameras as Lumetri's Creative Look.
 */
"use strict";
const fs = require("fs"), path = require("path");

const SATURATION = 90;                            // Creative › Saturation, as David sets it
const LUT_FILE = /\.(cube|3dl|look|itx)$/i;

/** Is this a LUT file name Lumetri's Look accepts? */
function isLut(name) { return LUT_FILE.test(String(name || "")); }

/** The LUT files in a folder, sorted by name ([] if the folder isn't there). */
function list(folder) {
  try { return fs.readdirSync(folder).filter(isLut).sort((a, b) => a.localeCompare(b)); }
  catch (e) { return []; }
}

/**
 * The state of a show's chosen LUT, from the full path remembered for it (or null):
 *   { state: "none" }                      nothing chosen yet for this show
 *   { state: "missing", file }             chosen, but the file isn't there any more (moved, or another drive)
 *   { state: "ok", file, folder, name }    ready
 */
function chosen(file) {
  if (!file) return { state: "none" };
  try { if (fs.statSync(file).isFile()) return { state: "ok", file, folder: path.dirname(file), name: path.basename(file) }; }
  catch (e) { /* fall through */ }
  return { state: "missing", file };
}

/** Saturation as typed in the panel: 0–200 (Lumetri's range), or null to leave it alone. */
function saturation(text) {
  const s = String(text == null ? "" : text).trim();
  if (!s) return null;
  const n = Number(s);
  return isFinite(n) && n >= 0 && n <= 200 ? n : NaN;
}

module.exports = { SATURATION, isLut, list, chosen, saturation };

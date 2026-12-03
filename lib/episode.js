/*
 * PodGrip — reading an episode folder (Node): what was shot, and each clip's timecode and length.
 *
 *   <season>\<yyyymmdd>_<ep>_<slug>\media\captured\footage\     Sony clips <yyyymmdd>_<body>_<nnnn>.MP4 + <clip>M01.XML
 *                                     \footage\<folder>\        one level of subfolders too: theater\ (some episodes),
 *                                                               or one per camera (cam_1\, cam_2\…)
 *                                     \sync_sound\              F6 WAVs <yymmdd>_<take>[_<part>].WAV (audio_test\ skipped)
 */
"use strict";
const fs = require("fs"), path = require("path"), cp = require("child_process");
const L = require("../engine/ltc.js"), B = require("../engine/bwf.js"), X = require("../engine/xml.js"), R = require("../engine/rtmd.js");
const AS = require("../engine/audiosync.js");

/**
 * "20261012_243_mailbag" -> { date: "20261012", ep: "243", slug: "mailbag" }. The episode number has 2 to 4 digits,
 * as each show writes it ("20261130_48_balance" -> ep "48"), and is kept as written: "048" stays "048".
 */
function folderInfo(dir) {
  const m = /^(\d{8})_(\d{2,4})(?!\d)_?(.*)$/.exec(path.basename(dir));
  return m ? { date: m[1], ep: m[2], slug: m[3] } : { date: null, ep: null, slug: path.basename(dir) };
}

function listMedia(dir) {
  const files = (d, re) => {
    try { return fs.readdirSync(d).filter((f) => re.test(f)).sort().map((f) => path.join(d, f)); } catch (e) { return []; }
  };
  const footage = path.join(dir, "media", "captured", "footage"), video = /\.(mp4|mov)$/i;
  let subs = [];
  try { subs = fs.readdirSync(footage, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort(); } catch (e) { /* none */ }
  return {
    cameras: files(footage, video).concat(...subs.map((s) => files(path.join(footage, s), video))),
    wavs: files(path.join(dir, "media", "captured", "sync_sound"), /\.wav$/i)
  };
}

/** The clip's subfolder of footage (cam_1, theater…), or null when it's in footage itself. */
function cameraFolder(file) {
  const parent = path.basename(path.dirname(file));
  return /^footage$/i.test(parent) ? null : parent;
}

/** Sony sidecar facts: { frames, lens, model } (nulls when there's no sidecar). */
function sidecar(file) {
  const xmlFile = file.replace(/\.(mp4|mov)$/i, "M01.XML");
  if (!fs.existsSync(xmlFile)) return { frames: null, lens: null, model: null };
  const doc = X.parse(fs.readFileSync(xmlFile, "utf8"));
  const attr = (name, a) => { const e = X.all(doc, name)[0]; return e ? e.attrs[a] : null; };
  const frames = Number(attr("Duration", "value"));
  return { frames: frames > 0 ? frames : null, lens: attr("Lens", "modelName"), model: attr("Device", "modelName") };
}

/** Length in 23.976 frames from ffmpeg's Duration line (fallback when there's no sidecar). */
function probeFrames(ffmpeg, file) {
  const r = cp.spawnSync(ffmpeg, ["-hide_banner", "-i", file], { encoding: "utf8", windowsHide: true });
  const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(r.stderr || "");
  return m ? Math.round((+m[1] * 3600 + +m[2] * 60 + +m[3]) * 24000 / 1001) : null;
}

/**
 * The lens and body from the clip's own per-frame metadata (engine/rtmd.js), halfway through the clip so a zoom
 * at the start doesn't count: { focal (mm), serial }, nulls if the clip has none.
 */
function lensAt(ffmpeg, file, frames) {
  let m = null;
  try { m = R.clipLens(ffmpeg, file, { atSec: frames ? frames / 2 * 1001 / 24000 : 0 }) || (frames ? R.clipLens(ffmpeg, file) : null); }
  catch (e) { m = null; }
  return { focal: m ? m.focal : null, serial: m ? m.serial : null };
}

function cameraClip(ffmpeg, file) {
  const name = path.basename(file), sc = sidecar(file);
  const body = (/^\d{8}_(.+)_\d+\.(mp4|mov)$/i.exec(name) || [])[1] || name.replace(/\.[^.]+$/, "");
  const frames = sc.frames || probeFrames(ffmpeg, file), lens = lensAt(ffmpeg, file, frames);
  const ltc = L.clipTimecode(ffmpeg, file);
  return { kind: "camera", name, path: file, body, lens: sc.lens, model: sc.model, folder: cameraFolder(file),
    serial: lens.serial, focal: lens.focal, frames, tc: ltc ? ltc.frames : null, ltcChannel: ltc ? ltc.channel : null };
}

function wavClip(file) {
  const name = path.basename(file), h = B.read(file), np = B.nameParts(name) || { date: null, take: null, part: 1 };
  return { kind: "wav", name, path: file, date: np.date, take: np.take, part: np.part, channels: h.channels,
    frames: Math.round(h.durationSec * 24000 / 1001), tc: B.timecodeFrames(h) };
}

/**
 * The recorder's takes, as engine/sync.js groups them: F6 files only, from the episode's day when it has any, each
 * take's parts in order. [{ wavs, tc0 }], leaving out takes with no timecode.
 */
function takes(clips, f6Date) {
  let wavs = clips.filter((c) => c.kind === "wav" && c.take && c.tc !== null && c.tc !== undefined);
  if (f6Date && wavs.some((w) => w.date === f6Date)) wavs = wavs.filter((w) => !w.date || w.date === f6Date);
  const groups = {};
  wavs.forEach((w) => { const k = (w.date || "") + "_" + (1000 + w.take); (groups[k] = groups[k] || []).push(w); });
  return Object.keys(groups).sort().map((k) => {
    const parts = groups[k].sort((a, b) => a.part - b.part);
    return { wavs: parts, tc0: parts[0].tc };
  });
}

/**
 * Everything about an episode folder that the sync needs. Camera clips with no timecode on their audio are then
 * matched to the recorder by sound (engine/audiosync.js), for shows whose cameras record the room instead;
 * o.sound === false skips that.
 */
function read(dir, ffmpeg, log, o) {
  const media = listMedia(dir), clips = [];
  media.wavs.forEach((f) => { clips.push(wavClip(f)); });
  media.cameras.forEach((f) => { if (log) log("reading timecode: " + path.basename(f)); clips.push(cameraClip(ffmpeg, f)); });
  const info = folderInfo(dir), f6Date = info.date ? info.date.slice(2) : null;
  const loose = clips.filter((c) => c.kind === "camera" && (c.tc === null || c.tc === undefined) && c.frames);
  const tk = takes(clips, f6Date);
  if (loose.length && tk.length && !(o && o.sound === false)) {
    if (log) log(loose.length + " clip(s) have no timecode: matching their sound to the recorder's");
    AS.syncClips(ffmpeg, loose, tk, { log: log });
  }
  return Object.assign(info, { dir, clips, f6Date });
}

module.exports = { folderInfo, listMedia, cameraFolder, sidecar, lensAt, cameraClip, wavClip, takes, read };

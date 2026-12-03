/*
 * PodGrip — "Begin episode assembly" (Node): from an open episode project to an assembly XML ready to import.
 * Used by the panel (client/panel.js) and the command line (podgrip assemble), so both build the same thing.
 *
 *   episodeDir(projectPath)   the episode folder a project lives in: <season>\<yyyymmdd>_<ep>_<slug>\project_files\premiere\x.prproj
 *   showFromProject(p, ep)    the show's name from the project file: margin_notes_015.prproj -> margin_notes
 *   showFromEpisode(dir, ep)  the same, read off the episode's own project (the CLI, which has none open)
 *   showFromFolder(dir)       the show's name from its folders (the one holding #global), when no project names it
 *   findFfmpeg(extRoot)       ffmpeg: PodGrip's own, then PodCutter's (formerly PodDirector) bundled copy, then PATH
 *   prepare(dir, ffmpeg, o)   read and sync the episode: { info, show, plan, promos, names, markers, warnings }
 *   write(prep, outDir, o)    writes <show>_<ep>_assembly.xml into outDir and returns its path; o.lut: { file, saturation },
 *                             the show LUT on every camera clip in the nests
 */
"use strict";
const fs = require("fs"), path = require("path"), os = require("os");
const S = require("../engine/sync.js"), A = require("../engine/assemble.js"), E = require("./episode.js");

const FPS = 24;

/** The episode folder: the nearest folder above the project named <yyyymmdd>_<ep>_…, or null. */
function episodeDir(projectPath) {
  let d = path.dirname(projectPath);
  for (let i = 0; i < 4; i++) {
    if (E.folderInfo(d).ep) return d;
    const up = path.dirname(d);
    if (up === d) break;
    d = up;
  }
  return null;
}

/** A name without its yyyymmdd dates: "20261012_my_show" and "my_show_20261130" -> "my_show". */
function undated(s) { return s.split("_").filter((t) => !/^(19|20)\d{6}$/.test(t)).join("_"); }

/** How an episode number may be written in a file name: as written, then with 2 to 4 digits (048, 48, 0048). */
function epForms(ep) {
  if (!ep) return [];
  const forms = [String(ep)];
  if (/^\d+$/.test(ep)) [2, 3, 4].forEach((n) => { const f = String(Number(ep)).padStart(n, "0"); if (forms.indexOf(f) < 0) forms.push(f); });
  return forms;
}

/** { show } when the file name has the episode number (or ###) in it: the show is what comes before it, dates left out. */
function showAt(base, ep) {
  const toks = epForms(ep).concat("###");
  for (let i = 0; i < toks.length; i++) {
    const m = new RegExp("^(.+?)_" + toks[i] + "(?=$|[_. ])").exec(base);
    if (m) return { show: undated(m[1]) || null };
  }
  return null;
}

const baseName = (p) => path.win32.basename(p).replace(/\.prproj$/i, "");   // win32: Premiere's paths are Windows paths, wherever this runs

/**
 * The show's name, from the project file: what comes before the episode number (or ###), so
 * margin_notes_015.prproj -> "margin_notes" and classical_et_cetera_245_25.2.prproj -> "classical_et_cetera".
 * Dates are left out (20261012_my_show_42_title and my_show_20261130_48_title -> "my_show"), and the number may be
 * written with more or fewer zeros than the folder's (folder 048, project my_show_48). With no number in the name,
 * a trailing version ("_25.2") is dropped. Null if nothing is left (20261012_42_title.prproj).
 */
function showFromProject(projectPath, ep) {
  const base = baseName(projectPath), at = showAt(base, ep);
  return at ? at.show : undated(base.replace(/(_[\d.]+)+$/, "")) || null;
}

/** True if the folder holds the show's #global folder, so it's the show's own folder. */
function isShowFolder(d) { try { return fs.statSync(path.join(d, "#global")).isDirectory(); } catch (e) { return false; } }

/**
 * The show's name from its folders, for when there's no project: the folder that holds #global, either just above
 * the episode (<show>\<episode>) or above its season (<show>\<season>\<episode>). With no #global, the folder
 * above the season ("margin_notes").
 */
function showFromFolder(episodeDir) {
  const parent = path.dirname(episodeDir), grand = path.dirname(parent);
  if (isShowFolder(parent)) return path.basename(parent) || null;
  return path.basename(grand) || null;
}

/**
 * The show's name read off the episode's own project, for the command line, which has no project open: the first
 * .prproj in <episode>\<…>files\ or <episode>\<…>files\premiere…\ (project_files, "project files", typos too) whose
 * name has the episode number in it. Null if none does. Auto-saves are in a folder further down and aren't read.
 */
function showFromEpisode(dir, ep) {
  const dirs = (d, re) => { try { return fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory() && re.test(e.name)).map((e) => path.join(d, e.name)).sort(); } catch (e) { return []; } };
  const projects = (d) => { try { return fs.readdirSync(d).filter((f) => /\.prproj$/i.test(f)).sort(); } catch (e) { return []; } };
  const places = [].concat(...dirs(dir, /files$/i).map((f) => dirs(f, /^premiere/i).concat(f)));
  for (let i = 0; i < places.length; i++) {
    const names = projects(places[i]);
    for (let j = 0; j < names.length; j++) { const at = showAt(baseName(names[j]), ep); if (at && at.show) return at.show; }
  }
  return null;
}

/** First ffmpeg that exists: an explicit path, PodGrip's vendor copy, PodCutter's or PodDirector's, else "ffmpeg". */
function findFfmpeg(extRoot, explicit) {
  const appdata = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
  const vendor = (root) => path.join(root, "vendor", "ffmpeg", "win32-x64", "ffmpeg.exe");
  const list = [explicit, process.env.FFMPEG, extRoot && vendor(extRoot)]
    .concat(["PodCutter", "PodDirector"].map((n) => vendor(path.join(appdata, "Adobe", "CEP", "extensions", n))))
    .filter(Boolean);
  return list.find((p) => fs.existsSync(p)) || "ffmpeg";
}

/**
 * Read and sync an episode folder. o: { leadSec (10), gapSec (2), log, sound (false: don't match clips with no
 * timecode by sound), show (the show's name: from the project
 * file in the panel, else from the episode's project, else from the folders), inTemplate (the XML goes into the show's template project: its
 * ready-made sequence is "<show>_<ep> (Program)") }.
 * The episode take and the promo takes are laid out apart (sync.split); everything starts leadSec in.
 */
function prepare(dir, ffmpeg, o) {
  o = o || {};
  const ep = E.read(dir, ffmpeg, o.log, { sound: o.sound });
  if (!ep.clips.some((c) => c.kind === "camera")) throw new Error("No camera clips in " + path.join(dir, "media", "captured", "footage"));
  if (!ep.clips.some((c) => c.kind === "wav")) throw new Error("No F6 WAVs in " + path.join(dir, "media", "captured", "sync_sound"));
  const lead = o.leadSec === undefined ? 10 : o.leadSec, gap = o.gapSec === undefined ? 2 : o.gapSec;
  const { episode: plan, promos } = S.split(ep.clips, { date: ep.f6Date, gapFrames: Math.round(gap * FPS), leadFrames: Math.round(lead * FPS) });
  const id = ep.ep || ep.slug;
  const markers = plan.video.flatMap((t) => t.clips).filter((c) => c.unsynced)
    .map((c) => ({ frame: c.start, name: "Not synced: " + c.name, comment: "No timecode on this clip's audio, or it overlaps none of the F6 audio. Line it up by hand." }));
  const show = o.show || showFromEpisode(dir, ep.ep) || showFromFolder(dir);
  return { info: ep, id, show, plan, promos, inTemplate: !!o.inTemplate, names: A.names(plan, id, o.inTemplate, show), markers, warnings: plan.warnings };
}

function xmlName(id, show) { return (show ? show + "_" : "") + id + "_assembly.xml"; }

/** Write the assembly XML into outDir; returns its path. o.lut: { file, saturation } puts the show LUT on the cameras. */
function write(prep, outDir, o) {
  o = o || {};
  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, xmlName(prep.id, prep.show));
  fs.writeFileSync(file, A.xml(prep.plan, { ep: prep.id, show: prep.show, markers: prep.markers, promos: prep.promos, inTemplate: prep.inTemplate, lut: o.lut || null }));
  return file;
}

module.exports = { episodeDir, showFromProject, showFromFolder, showFromEpisode, findFfmpeg, prepare, write, xmlName };

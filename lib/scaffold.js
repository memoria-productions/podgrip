/*
 * PodGrip — setting up a show's folders for a new creator (Node), so everything is where PodGrip looks for it.
 * Used by the panel ("Set up a show") and the command line (podgrip init), so both build the same thing.
 *
 *   <parent>\<show>\
 *     #global\project_files\premiere\<show>_###.prproj    a copy of the template project you point to (optional)
 *     #global\media\color\                                an empty folder for LUTs (PodGrip never picks one: Choose LUT…)
 *     <season>\<yyyymmdd>_<ep>_<slug>\                    the first episode (optional)
 *       media\captured\footage\
 *       media\captured\sync_sound\
 *       project_files\premiere\<show>_<ep>.prproj         another copy of the template
 *
 *   plan(o)               what would be made, and anything that needs an OK first; writes nothing
 *   existingEpisodes(r)   the episode folders already in a show (read only), to number the next one the same way
 *   apply(plan, ok)       makes it: only folders and copies that aren't there yet; never overwrites, moves or deletes
 *   networkDrives()       the mapped network drive letters on this PC ([] elsewhere, null if it can't tell)
 *
 * Safety: nothing is written into a show folder that already exists, or onto a network location, without an
 * explicit OK (ok.existing, ok.network). The template itself is only ever read.
 */
"use strict";
const fs = require("fs"), path = require("path"), cp = require("child_process");
const E = require("./episode.js");

const SHOW = /^[a-z0-9]+(_[a-z0-9]+)*$/;          // lower_snake_case: it's the start of every file and sequence name
const BAD_NAME = /[<>:"/\\|?*\x00-\x1f]|^\.+$|[. ]$/;

function pad(n, w) { return String(n).padStart(w, "0"); }
function today(d) { d = d || new Date(); return d.getFullYear() + pad(d.getMonth() + 1, 2) + pad(d.getDate(), 2); }

/** "My first show!" -> "my_first_show": a suggestion for the show or episode name. */
function snake(text) {
  return String(text || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

function validDate(s) {
  if (!/^\d{8}$/.test(s)) return false;
  const y = +s.slice(0, 4), m = +s.slice(4, 6), d = +s.slice(6, 8), dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

/** The episode folder's name, as lib/episode.js folderInfo reads it: yyyymmdd_<ep>_<slug>. */
function episodeFolder(date, ep, slug) { return date + "_" + ep + (slug ? "_" + slug : ""); }

/** Is this path on another computer? \\server\share paths, and mapped network drives (drives: from networkDrives()). */
function isNetwork(p, drives) {
  const s = String(p || "");
  if (/^(\\\\|\/\/)/.test(s)) return true;
  const m = /^([a-z]):/i.exec(s);
  if (!m) return false;
  if (drives === null) return true;                 // couldn't tell: ask rather than guess
  return (drives || []).indexOf(m[1].toUpperCase()) >= 0;
}

/** Mapped network drive letters, from "net use" (Windows). [] on other systems; null if it couldn't check. */
function networkDrives() {
  if (process.platform !== "win32") return [];
  try {
    const r = cp.spawnSync("net", ["use"], { encoding: "utf8", windowsHide: true, timeout: 10000 });
    if (r.status !== 0 && !r.stdout) return null;
    const out = [];
    String(r.stdout || "").split(/\r?\n/).forEach((line) => {
      const m = /(?:^|\s)([A-Z]):\s+\\\\/i.exec(line);
      if (m && out.indexOf(m[1].toUpperCase()) < 0) out.push(m[1].toUpperCase());
    });
    return out;
  } catch (e) { return null; }
}

function exists(p) { try { fs.statSync(p); return true; } catch (e) { return false; } }
function subfolders(dir) {
  try { return fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => path.join(dir, d.name)); }
  catch (e) { return []; }
}

/**
 * The episode folders already in a show, <show>\<season>\<episode> or <show>\<episode>: [{ dir, ep }]. Only reads
 * folder names, so it's quick on a network share too.
 */
function existingEpisodes(root) {
  const out = [];
  const look = (d) => { const i = E.folderInfo(d); if (i.ep) out.push({ dir: d, ep: i.ep }); return !!i.ep; };
  subfolders(root).forEach((d) => {
    if (look(d) || /^#/.test(path.basename(d))) return;
    subfolders(d).forEach(look);
  });
  return out;
}

/** How many digits the show's episode numbers have: { digits, from: "chosen"|"existing"|"default", count }. */
function episodeDigits(choice, found) {
  if (choice != null && choice !== "" && choice !== "auto") return { digits: Number(choice), from: "chosen", count: found.length };
  if (!found.length) return { digits: 3, from: "default", count: 0 };
  const tally = {};
  found.forEach((f) => { tally[f.ep.length] = (tally[f.ep.length] || 0) + 1; });
  const digits = Number(Object.keys(tally).sort((a, b) => tally[b] - tally[a] || b - a)[0]);
  return { digits, from: "existing", count: found.length };
}

/**
 * What setting up would make. o: {
 *   parent     the folder the show goes in (must already exist)
 *   show       the show's name, lower_snake_case: my_show
 *   season     the season folder (default: this year)
 *   template   a Premiere project to copy as the show's template (optional)
 *   episode    { date (yyyymmdd, default today), ep (a number: default the next after the show's episodes, else 1),
 *              slug } or false for no first episode
 *   digits     2, 3 or 4: how episode numbers are written (01, 001, 0001). Default "auto": as the show's existing
 *              episode folders have them, else 3

 *   drives     network drive letters (default: networkDrives())
 *   now        a Date, for the defaults (tests)
 * }
 * Returns { root, items: [{ kind: "folder"|"copy", path, from?, exists }], showExists, network, problems, notes,
 *   episodeDir, project, lutFolder, ep, digits }. Problems must be fixed; showExists and network need an OK.
 */
function plan(o) {
  o = o || {};
  const problems = [], notes = [], items = [];
  const now = o.now || new Date();
  const parent = o.parent ? path.resolve(String(o.parent)) : "";
  const show = String(o.show || "").trim();
  const season = String(o.season == null || o.season === "" ? now.getFullYear() : o.season).trim();
  const template = o.template ? path.resolve(String(o.template)) : null;

  if (!parent) problems.push("Choose the folder the show goes in.");
  else if (!exists(parent)) problems.push("The folder " + parent + " isn't there. Make it first, or choose another.");
  else if (!fs.statSync(parent).isDirectory()) problems.push(parent + " is a file, not a folder.");
  if (!show) problems.push("Type the show's name.");
  else if (!SHOW.test(show)) problems.push("The show's name should be lower case letters and digits joined by _, like " + (snake(show) || "my_show") + ".");
  if (!season || BAD_NAME.test(season)) problems.push("The season \"" + season + "\" can't be a folder name.");
  if (template) {
    if (!/\.prproj$/i.test(template)) problems.push("The template should be a Premiere project (.prproj).");
    else if (!exists(template)) problems.push("The template " + template + " isn't there.");
  }

  const root = parent && show ? path.join(parent, show) : null;
  const found = root ? existingEpisodes(root) : [];
  const dg = episodeDigits(o.digits, found);
  if (!(dg.digits >= 2 && dg.digits <= 4 && Math.round(dg.digits) === dg.digits)) problems.push("Episode numbers can have 2, 3 or 4 digits.");

  let ep = null;
  if (o.episode !== false) {
    const e = o.episode || {};
    const typed = String(e.ep == null ? "" : e.ep).trim();
    const next = found.reduce((m, f) => Math.max(m, Number(f.ep) + 1), 1);
    ep = { date: String(e.date || today(now)), ep: "", slug: snake(e.slug) };
    if (!validDate(ep.date)) problems.push("The episode date should be a real date written yyyymmdd, like " + today(now) + ".");
    if (typed && !/^\d+$/.test(typed)) problems.push("The episode number should be digits only, like " + pad(1, dg.digits) + ".");
    else {
      ep.ep = pad(typed ? Number(typed) : next, dg.digits);
      if (ep.ep.length > dg.digits) problems.push("Episode " + Number(ep.ep) + " needs more than " + dg.digits + " digits. Choose " + ep.ep.length + " digits for episode numbers.");
      const same = found.filter((f) => Number(f.ep) === Number(ep.ep));
      if (same.length) problems.push("There's already an episode " + same[0].ep + ": " + path.basename(same[0].dir) + ". Choose another number.");
    }
    if (e.slug && !ep.slug) problems.push("The episode's title has no letters or digits to name its folder with.");
  }

  const out = { root, items, showExists: false, network: false, problems, notes, episodeDir: null, project: null, lutFolder: null,
    ep: ep && ep.ep, digits: dg.digits };
  if (!root) return out;

  out.showExists = exists(root);
  const drives = o.drives === undefined ? networkDrives() : o.drives;
  out.network = isNetwork(root, drives);

  const folder = (p) => items.push({ kind: "folder", path: p, exists: exists(p) });
  const copy = (from, p) => items.push({ kind: "copy", from, path: p, exists: exists(p) });
  const global = path.join(root, "#global"), templateDir = path.join(global, "project_files", "premiere");

  folder(root);
  folder(templateDir);
  out.lutFolder = path.join(global, "media", "color");
  folder(out.lutFolder);
  if (template) copy(template, path.join(templateDir, show + "_###.prproj"));
  folder(path.join(root, season));
  if (ep) {
    const dir = path.join(root, season, episodeFolder(ep.date, ep.ep, ep.slug));
    out.episodeDir = dir;
    folder(path.join(dir, "media", "captured", "footage"));
    folder(path.join(dir, "media", "captured", "sync_sound"));
    folder(path.join(dir, "project_files", "premiere"));
    if (template) { out.project = path.join(dir, "project_files", "premiere", show + "_" + ep.ep + ".prproj"); copy(template, out.project); }
  }

  if (ep) notes.push("Episode numbers have " + dg.digits + " digits (" + pad(1, dg.digits) + ")" +
    (dg.from === "existing" ? ", like the show's " + dg.count + " episode" + (dg.count === 1 ? "" : "s") + " already there." :
     dg.from === "chosen" ? ", as you chose." : ". Choose 2 or 4 if you number them differently."));
  if (!template) notes.push("No template project: save your show's Premiere project as " + path.join(templateDir, show + "_###.prproj") +
    ", with ### where the episode number goes in its sequence names (" + show + "_###). PodGrip renames them for each episode.");
  notes.push("PodGrip never picks a LUT. Put your show's LUT in " + out.lutFolder + " (or anywhere every editing PC reaches), " +
    "then open an episode project and press Choose LUT….");
  if (out.showExists) notes.push(root + " is already there: only what's missing would be added. Nothing in it is changed, moved or deleted.");
  if (out.network) notes.push(drives === null ? "PodGrip couldn't check whether " + root.slice(0, 2) + " is a network drive, so it treats it as one."
    : root + " is on a network location.");
  return out;
}

/** Plain-language lines for the plan, for the panel and the command line. */
function describe(p) {
  const lines = [];
  p.items.forEach((it) => {
    const rel = path.relative(path.dirname(p.root), it.path);
    if (it.exists) lines.push("  (already there) " + rel);
    else if (it.kind === "folder") lines.push("  make  " + rel + path.sep);
    else lines.push("  copy  " + rel + "   from " + it.from);
  });
  return lines;
}

/**
 * Make what the plan says. ok: { existing: true to add to a show folder that's already there, network: true to
 * write onto a network location }. Only makes folders and copies that aren't there; never overwrites.
 * Returns { made: [paths] }.
 */
function apply(p, ok) {
  ok = ok || {};
  if (p.problems.length) throw new Error(p.problems.join(" "));
  if (p.showExists && !ok.existing) throw new Error(p.root + " is already there. Nothing was made; say OK to add only what's missing.");
  if (p.network && !ok.network) throw new Error(p.root + " is on a network location. Nothing was made; say OK to write there.");
  const made = [];
  p.items.forEach((it) => {
    if (exists(it.path)) return;
    if (it.kind === "folder") fs.mkdirSync(it.path, { recursive: true });
    else {
      fs.mkdirSync(path.dirname(it.path), { recursive: true });
      fs.copyFileSync(it.from, it.path, fs.constants.COPYFILE_EXCL);
    }
    made.push(it.path);
  });
  return { made };
}

module.exports = { plan, apply, describe, networkDrives, isNetwork, existingEpisodes, episodeDigits, episodeFolder, snake, today, validDate };

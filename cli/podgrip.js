#!/usr/bin/env node
/*
 * PodGrip command line.
 *
 *   podgrip timecode <file|episode folder> ...   timecode of camera clips (LTC on their audio) and F6 WAVs (BWF)
 *   podgrip sync <episode folder> [--out file.xml] [--gap seconds] [--lead seconds] [--show name]
 *       lays the cameras and F6 audio out by timecode and writes an FCP7 XML sequence for Premiere, in place of the
 *       Resolve round trip. Default output: <WORK_DIR>\sync\<show>_<ep>_sync.xml
 *       The promo takes (the short recordings besides the episode) get their own "promos (Sync)" sequence.
 *       --lead: space before the first clip (10 s), so a sync nudge never pushes media off the left edge.
 *       --show: the show's name in front of the episode number; by default read off the episode's project, as the
 *       panel does (my_show_048.prproj, 20261012_my_show_42_title.prproj -> my_show), else the show's folder (the
 *       one holding #global).
 *       Camera clips with no timecode are matched to the recorder by their sound (shows whose cameras record the
 *       room); --no-sound skips that.
 *   podgrip assemble <episode folder> [--out file.xml] [--gap seconds] [--lead seconds] [--show name]
 *       the synced sequences plus the camera nests (<ep>_b_cam = wide, <ep>_a_cam = dolly) and the main sequence
 *       <show>_<ep> with mics 1–4 on A1–A4. The <ep>_mc multicam is made from the nests in Premiere
 *       (one step; printed at the end) and goes on V1.
 *       Default output: <WORK_DIR>\assemble\<show>_<ep>_assembly.xml
 *   podgrip init <parent folder> --show my_show [--season name] [--template file.prproj] [--digits 2|3|4]
 *                [--episode n] [--slug title] [--date yyyymmdd] [--no-episode] [--yes] [--existing-ok] [--network-ok]
 *       sets up a new show's folders the way PodGrip expects them (lib/scaffold.js). Prints the plan only;
 *       --yes makes it. An existing show folder needs --existing-ok, a network location --network-ok.
 *       --digits: how episode numbers are written (01, 001, 0001); by default as the show's episode folders have
 *       them, else 3. --episode: by default the next number after the show's episodes.
 */
"use strict";
const fs = require("fs"), path = require("path");
const L = require("../engine/ltc.js"), B = require("../engine/bwf.js"), S = require("../engine/sync.js"), E = require("../lib/episode.js");
const XM = require("../engine/xmeml.js"), A = require("../engine/assemble.js");
const LA = require("../lib/assembly.js"), SC = require("../lib/scaffold.js");
const PATHS = require("../tools/paths.js");

const [cmd, ...rest] = process.argv.slice(2);

function mediaIn(target) {
  if (!fs.statSync(target).isDirectory()) return [target];
  const m = E.listMedia(target), here = fs.readdirSync(target).filter((f) => /\.(mp4|mov|wav)$/i.test(f)).map((f) => path.join(target, f));
  return here.concat(m.wavs, m.cameras);
}

function timecode(targets) {
  if (!targets.length) { console.error("usage: podgrip timecode <file|episode folder> ..."); process.exit(1); }
  targets.flatMap(mediaIn).forEach((f) => {
    const name = path.basename(f);
    if (/\.wav$/i.test(f)) {
      const w = B.read(f), tc = B.timecodeFrames(w);
      console.log(name.padEnd(30), tc === null ? "no BWF timecode" : L.format(tc),
        w.channels + " ch", (w.durationSec / 60).toFixed(1) + " min");
    } else {
      const r = L.clipTimecode(PATHS.FFMPEG, f), sc = E.sidecar(f), m = E.lensAt(PATHS.FFMPEG, f, sc.frames);
      const lens = [E.cameraFolder(f), ((sc.lens || "").match(/\d+(?:-\d+)?mm/) || [])[0], m.focal ? "at " + m.focal + " mm" : "", m.serial ? "body " + m.serial : ""].filter(Boolean).join(" ");
      console.log(name.padEnd(30), r ? L.format(r.frames) : "no LTC found", r ? "LTC on ch" + r.channel + " (" + r.agree + "/" + r.of + " frames agree)" : "", lens ? "| " + lens : "");
    }
  });
}

function opt(args, k, d) { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; }

/** Read an episode folder and lay it out by timecode; prints what went where. Shared by sync and assemble. */
function synced(args, usage) {
  const dir = args.find((a, i) => !a.startsWith("--") && !(i > 0 && args[i - 1].startsWith("--")));
  if (!dir || !fs.existsSync(dir)) { console.error("usage: " + usage); process.exit(1); }
  const prep = LA.prepare(dir, PATHS.FFMPEG, { gapSec: Number(opt(args, "--gap", 2)), leadSec: Number(opt(args, "--lead", 10)),
    show: opt(args, "--show", null), sound: args.indexOf("--no-sound") < 0, log: (m) => process.stderr.write(m + "\n") });
  const { plan, promos, id, markers } = prep, name = prep.names.sync;

  const min = (f) => (f / 24 * 1.001 / 60).toFixed(1) + " min";
  const show = (title, p) => {
    console.log("\n" + title + ": " + min(p.durationFrames));
    p.video.forEach((t, i) => console.log("  V" + (i + 1) + "  " + S.describe(t) + ": " +
      t.clips.map((c) => c.name + (c.unsynced ? " NOT SYNCED" : " @" + L.format(c.tc) + (c.syncedBy === "sound" ? " by sound" : ""))).join(", ")));
    console.log("  A1-A" + p.channels + "  " + p.takes.map((t) => "take " + t.take + ": " + t.wavs.map((w) => w.name).join(" + ")).join("; "));
  };
  show(name, plan);
  if (promos) show("Promos, kept apart from the episode", promos);
  plan.warnings.forEach((w) => console.log("  ! " + w));
  return { prep, plan, promos, id, name, markers };
}

function writeOut(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  console.log("Wrote " + file);
}

function sync(args) {
  const { prep, plan, promos, id, name, markers } = synced(args, "podgrip sync <episode folder> [--out file.xml] [--gap seconds] [--lead seconds] [--show name]");
  const p = promos && { plan: promos, name: prep.names.promos };
  writeOut(opt(args, "--out", path.join(PATHS.WORK_DIR, "sync", (prep.show ? prep.show + "_" : "") + id + "_sync.xml")), XM.write(plan, { name, markers, promos: p }));
}

function assemble(args) {
  const { prep, plan, id } = synced(args, "podgrip assemble <episode folder> [--out file.xml] [--gap seconds] [--lead seconds] [--show name]");
  const n = prep.names;
  console.log("\n  Nests " + n.nests.join(", ") + "; " + n.main + " with mics 1-" + Math.min(4, plan.channels) + " on A1-A" + Math.min(4, plan.channels));
  const out = opt(args, "--out", null);
  if (out) writeOut(out, A.xml(plan, { ep: id, show: prep.show, markers: prep.markers, promos: prep.promos }));
  else console.log("Wrote " + LA.write(prep, path.join(PATHS.WORK_DIR, "assemble")));
  console.log("\nIn Premiere, after importing it: " + A.mcStep(n));
}

const INIT_USAGE = "podgrip init <parent folder> --show my_show [--season name] [--template file.prproj] [--digits 2|3|4] [--episode n] [--slug title] [--date yyyymmdd] [--no-episode] [--yes] [--existing-ok] [--network-ok]";

function init(args) {
  const flags = ["--yes", "--existing-ok", "--network-ok", "--no-episode"];
  const parent = args.find((a, i) => !a.startsWith("--") && !(i > 0 && args[i - 1].startsWith("--") && flags.indexOf(args[i - 1]) < 0));
  if (!parent) { console.error("usage: " + INIT_USAGE); process.exit(1); }
  const has = (f) => args.indexOf(f) >= 0;
  const p = SC.plan({ parent, show: opt(args, "--show", ""), season: opt(args, "--season", ""), template: opt(args, "--template", null),
    digits: opt(args, "--digits", "auto"), episode: has("--no-episode") ? false : { ep: opt(args, "--episode", ""), slug: opt(args, "--slug", ""), date: opt(args, "--date", "") } });
  if (p.problems.length) { p.problems.forEach((m) => console.error("! " + m)); process.exit(1); }
  console.log("Setting up " + p.root + ":");
  SC.describe(p).forEach((l) => console.log(l));
  p.notes.forEach((n) => console.log("\n" + n));
  if (p.showExists && !has("--existing-ok")) { console.log("\nThe show folder is already there. Add --existing-ok to add only what's missing."); process.exit(1); }
  if (p.network && !has("--network-ok")) { console.log("\nThat's a network location. Add --network-ok to write there."); process.exit(1); }
  if (!has("--yes")) { console.log("\nNothing made yet. Run it again with --yes to make it."); return; }
  const r = SC.apply(p, { existing: has("--existing-ok"), network: has("--network-ok") });
  console.log("\nMade " + r.made.length + " folder(s) and file(s)." + (p.project ? " Open " + p.project + " in Premiere to start the first episode." : ""));
}

const USAGE = "usage:\n  podgrip timecode <file|episode folder> ...\n  podgrip sync <episode folder> [--out file.xml] [--gap seconds] [--lead seconds] [--show name]\n" +
  "  podgrip assemble <episode folder> [--out file.xml] [--gap seconds] [--lead seconds] [--show name]\n  " + INIT_USAGE;
if (cmd === "timecode") timecode(rest);
else if (cmd === "sync") sync(rest);
else if (cmd === "assemble") assemble(rest);
else if (cmd === "init") init(rest);
else {
  console.log(USAGE);
  process.exit(cmd ? 1 : 0);
}

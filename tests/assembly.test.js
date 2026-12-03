"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs"), os = require("os"), path = require("path");
const LA = require("../lib/assembly.js"), S = require("../engine/sync.js"), A = require("../engine/assemble.js"), X = require("../engine/xml.js");
const { ep243 } = require("./ep243.js");

test("assembly: the episode folder is found above the project, by its yyyymmdd_###_title name", () => {
  const ep = path.join("M:", "2026", "20261026_245_once_idea_lit");
  assert.equal(LA.episodeDir(path.join(ep, "project_files", "premiere", "classical_et_cetera_245.prproj")), ep);
  assert.equal(LA.episodeDir(path.join(ep, "peoject_files", "premiere", "x.prproj")), ep, "typos in the subfolders don't matter");
  assert.equal(LA.episodeDir(path.join("C:", "Users", "david", "Desktop", "scratch.prproj")), null);
});

test("assembly: in the template, the ready-made sequence is '(Program)' so it doesn't clash with the renamed main sequence", () => {
  const { episode, promos } = S.split(ep243(), { date: "261012" });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "podgrip-"));
  try {
    const prep = { id: "243", show: "classical_et_cetera", plan: episode, promos, markers: [], inTemplate: true, names: A.names(episode, "243", true, "classical_et_cetera") };
    const file = LA.write(prep, dir);
    assert.equal(path.basename(file), "classical_et_cetera_243_assembly.xml");
    const names = X.kids(X.child(X.parse(fs.readFileSync(file, "utf8")), "xmeml"), "sequence").map((s) => X.textOf(s, "name"));
    assert.deepEqual(names, ["classical_et_cetera_243 (Sync)", "classical_et_cetera_243 promos (Sync)", "243_b_cam", "243_a_cam", "classical_et_cetera_243 (Program)"]);
    assert.ok(!names.includes("classical_et_cetera_243"));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("assembly: another show's episode is named after that show, not Classical et cetera", () => {
  const { episode, promos } = S.split(ep243(), { date: "261012" });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "podgrip-"));
  try {
    const prep = { id: "015", show: "margin_notes", plan: episode, promos, markers: [], inTemplate: true, names: A.names(episode, "015", true, "margin_notes") };
    const file = LA.write(prep, dir);
    assert.equal(path.basename(file), "margin_notes_015_assembly.xml");
    const text = fs.readFileSync(file, "utf8");
    assert.deepEqual(X.kids(X.child(X.parse(text), "xmeml"), "sequence").map((s) => X.textOf(s, "name")),
      ["margin_notes_015 (Sync)", "margin_notes_015 promos (Sync)", "015_b_cam", "015_a_cam", "margin_notes_015 (Program)"]);
    assert.ok(!/classical_et_cetera/.test(text));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("assembly: the show's name comes from the project file, before the episode number", () => {
  assert.equal(LA.showFromProject("M:\\x\\margin_notes_015_25.2.prproj", "015"), "margin_notes");
  assert.equal(LA.showFromProject("M:\\x\\classical_et_cetera_245.prproj", "245"), "classical_et_cetera");
  assert.equal(LA.showFromProject("M:\\x\\classical_et_cetera_247_25.2.prproj", "247"), "classical_et_cetera", "a copy of the renamed template");
  assert.equal(LA.showFromProject("M:\\x\\classical_et_ceterea_243_25.2.prproj", "243"), "classical_et_ceterea", "past episodes: as typed in the file name");
  assert.equal(LA.showFromProject("M:\\x\\margin_notes_###_25.2.prproj", "015"), "margin_notes", "an unrenamed template copy");
  assert.equal(LA.showFromProject("M:\\x\\margin_notes_25.2.prproj", "015"), "margin_notes", "no number: the version is dropped");
  assert.equal(LA.showFromProject("M:\\x\\margin_notes_0150.prproj", "015"), "margin_notes", "015 must stand alone, else the trailing number goes");
  assert.equal(LA.showFromFolder(path.join("M:", "#serial", "margin_notes", "2026", "20260811_015_nightingale")), "margin_notes");
});

test("assembly: dates in a project's name aren't part of the show's name, and the number may have more or fewer zeros", () => {
  assert.equal(LA.showFromProject("M:\\x\\20261012_my_show_42_to_teach.prproj", "42"), "my_show", "date first");
  assert.equal(LA.showFromProject("M:\\x\\my_show_20261130_48_balance.prproj", "48"), "my_show", "date after the show");
  assert.equal(LA.showFromProject("M:\\x\\my_show_20261130_48_balance.prproj", "048"), "my_show", "folder 048, project 48");
  assert.equal(LA.showFromProject("M:\\x\\my_show_048_25.2.prproj", "48"), "my_show", "folder 48, project 048");
  assert.equal(LA.showFromProject("M:\\x\\my_show_20261130_20_x.prproj", "20"), "my_show", "an episode number that starts like a date");
  assert.equal(LA.showFromProject("M:\\x\\20261130_48_balance.prproj", "48"), null, "no show in the name");
});

test("assembly: the show's folder is the one holding #global, with or without a season folder", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "podgrip-"));
  try {
    const flat = path.join(root, "shows", "my_show"), seasons = path.join(root, "shows", "other_show");
    [path.join(flat, "#global"), path.join(seasons, "#global"), path.join(seasons, "season_2")].forEach((d) => fs.mkdirSync(d, { recursive: true }));
    assert.equal(LA.showFromFolder(path.join(flat, "20261130_048_balance")), "my_show", "no season level");
    assert.equal(LA.showFromFolder(path.join(seasons, "season_2", "20261130_048_balance")), "other_show");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("assembly: with no project open (the command line), the show is read off the episode's own project", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "podgrip-"));
  try {
    const ep = path.join(root, "shows", "my_show", "20261130_48_balance"), prem = path.join(ep, "project_files", "premiere");
    fs.mkdirSync(path.join(prem, "Adobe Premiere Pro Auto-Save"), { recursive: true });
    fs.writeFileSync(path.join(prem, "Adobe Premiere Pro Auto-Save", "zz_48.prproj"), "");
    fs.writeFileSync(path.join(prem, "notes_without_number.prproj"), "");
    assert.equal(LA.showFromEpisode(ep, "48"), null, "no project with the episode's number: auto-saves aren't read");
    fs.writeFileSync(path.join(prem, "ms_20261130_48_balance.prproj"), "");
    assert.equal(LA.showFromEpisode(ep, "48"), "ms");
    const old = path.join(root, "shows", "my_show", "20261001_41_goals");   // a project right in project_files, as in some older episodes
    fs.mkdirSync(path.join(old, "project_files"), { recursive: true });
    fs.writeFileSync(path.join(old, "project_files", "20261001_ms_41_goals.prproj"), "");
    assert.equal(LA.showFromEpisode(old, "041"), "ms");
    const spaced = path.join(root, "shows", "my_show", "20261111_247_title");   // "project files", with a space
    fs.mkdirSync(path.join(spaced, "project files"), { recursive: true });
    fs.writeFileSync(path.join(spaced, "project files", "my_show_247_25.2.prproj"), "");
    assert.equal(LA.showFromEpisode(spaced, "247"), "my_show");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("assembly: ffmpeg is found from an explicit path first, and falls back to PATH", () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "podgrip-")), "ffmpeg.exe");
  fs.writeFileSync(f, "");
  try { assert.equal(LA.findFfmpeg(null, f), f); } finally { fs.rmSync(path.dirname(f), { recursive: true, force: true }); }
  const saved = { APPDATA: process.env.APPDATA, FFMPEG: process.env.FFMPEG };
  process.env.APPDATA = path.join(os.tmpdir(), "podgrip-no-such-appdata"); delete process.env.FFMPEG;
  try { assert.equal(LA.findFfmpeg(path.join(os.tmpdir(), "podgrip-no-ext")), "ffmpeg"); }
  finally { process.env.APPDATA = saved.APPDATA; if (saved.FFMPEG !== undefined) process.env.FFMPEG = saved.FFMPEG; }
});

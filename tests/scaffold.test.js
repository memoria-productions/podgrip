"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs"), os = require("os"), path = require("path");
const SC = require("../lib/scaffold.js");
const E = require("../lib/episode.js"), LA = require("../lib/assembly.js");

const NOW = new Date(2027, 0, 5);
function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), "podgrip-init-")); }
function withTemplate(dir) { const t = path.join(dir, "starter.prproj"); fs.writeFileSync(t, "template bytes"); return t; }

test("scaffold: makes the show, #global, a season and a first episode where PodGrip looks for them", () => {
  const dir = tmp();
  try {
    const template = withTemplate(dir);
    const p = SC.plan({ parent: dir, show: "my_show", season: "2027", template, episode: { ep: "001", slug: "Pilot Episode" }, drives: [], now: NOW });
    assert.deepEqual(p.problems, []);
    assert.equal(p.showExists, false);
    assert.equal(p.network, false);
    const r = SC.apply(p);
    const root = path.join(dir, "my_show"), epDir = path.join(root, "2027", "20270105_001_pilot_episode");
    assert.equal(p.episodeDir, epDir);
    ["media/captured/footage", "media/captured/sync_sound", "project_files/premiere"].forEach((s) => assert.ok(fs.statSync(path.join(epDir, s)).isDirectory(), s));
    assert.ok(fs.statSync(path.join(root, "#global", "media", "color")).isDirectory());
    assert.equal(fs.readdirSync(path.join(root, "#global", "media", "color")).length, 0, "the LUT folder is left empty: PodGrip never picks a LUT");
    assert.equal(fs.readFileSync(path.join(root, "#global", "project_files", "premiere", "my_show_###.prproj"), "utf8"), "template bytes");
    assert.equal(fs.readFileSync(p.project, "utf8"), "template bytes");
    assert.ok(r.made.indexOf(p.project) >= 0);

    // Read back the way the panel and the CLI read them.
    assert.deepEqual(E.folderInfo(epDir), { date: "20270105", ep: "001", slug: "pilot_episode" });
    assert.equal(LA.episodeDir(p.project), epDir);
    assert.equal(LA.showFromProject(p.project, "001"), "my_show");
    assert.equal(LA.showFromProject(path.join(root, "#global", "project_files", "premiere", "my_show_###.prproj")), "my_show");
    assert.equal(LA.showFromFolder(epDir), "my_show");
    assert.equal(fs.readFileSync(template, "utf8"), "template bytes", "the template itself is only read");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("scaffold: without a template, only folders are made, and it says where to save one", () => {
  const dir = tmp();
  try {
    const p = SC.plan({ parent: dir, show: "my_show", drives: [], now: NOW });
    assert.deepEqual(p.problems, []);
    assert.ok(p.items.every((it) => it.kind === "folder"));
    assert.equal(p.project, null);
    assert.ok(p.notes.some((n) => /my_show_###\.prproj/.test(n)));
    assert.ok(p.notes.some((n) => /never picks a LUT/.test(n) && /Choose LUT/.test(n)));
    SC.apply(p);
    assert.ok(fs.statSync(path.join(dir, "my_show", "2027", "20270105_001", "media", "captured", "footage")).isDirectory(), "season defaults to the year, episode to 001 today");
    const p2 = SC.plan({ parent: path.join(dir, "other"), show: "x", episode: false, drives: [], now: NOW });
    assert.equal(p2.episodeDir, null);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("scaffold: an existing show folder needs an OK, then only what's missing is added", () => {
  const dir = tmp();
  try {
    const template = withTemplate(dir), root = path.join(dir, "my_show");
    const keep = path.join(root, "#global", "project_files", "premiere", "my_show_###.prproj");
    fs.mkdirSync(path.dirname(keep), { recursive: true });
    fs.writeFileSync(keep, "their own template");
    const p = SC.plan({ parent: dir, show: "my_show", template, drives: [], now: NOW });
    assert.equal(p.showExists, true);
    assert.throws(() => SC.apply(p), /already there/);
    assert.equal(fs.readdirSync(root).length, 1, "nothing was made without the OK");
    const r = SC.apply(p, { existing: true });
    assert.equal(fs.readFileSync(keep, "utf8"), "their own template", "never overwrites");
    assert.ok(r.made.indexOf(keep) < 0);
    assert.ok(fs.existsSync(path.join(root, "#global", "media", "color")));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("scaffold: a network location needs an OK", () => {
  assert.ok(SC.isNetwork("\\\\server\\share\\shows", []));
  assert.ok(SC.isNetwork("//server/share", []));
  assert.ok(SC.isNetwork("N:\\shows", ["N"]));
  assert.ok(!SC.isNetwork("C:\\shows", ["N"]));
  assert.ok(SC.isNetwork("C:\\shows", null), "couldn't tell: ask");
  assert.ok(!SC.isNetwork("/home/me/shows", null));
  const dir = tmp();
  try {
    const p = SC.plan({ parent: dir, show: "my_show", drives: [], now: NOW });
    p.network = true;                                // as if the parent were a share
    assert.throws(() => SC.apply(p), /network/);
    assert.ok(!fs.existsSync(path.join(dir, "my_show")));
    SC.apply(p, { network: true });
    assert.ok(fs.existsSync(path.join(dir, "my_show")));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("scaffold: bad names are caught before anything is made", () => {
  const dir = tmp();
  try {
    const bad = (o) => SC.plan(Object.assign({ parent: dir, show: "my_show", drives: [], now: NOW }, o)).problems;
    assert.match(bad({ show: "My Show" })[0], /like my_show/);
    assert.match(bad({ show: "" })[0], /show's name/);
    assert.match(bad({ parent: path.join(dir, "nope") })[0], /isn't there/);
    assert.match(bad({ season: "a/b" })[0], /folder name/);
    assert.match(bad({ episode: { ep: "1a" } })[0], /digits only/);
    assert.match(bad({ episode: { ep: "1234" } })[0], /needs more than 3 digits/);
    assert.match(bad({ digits: 5 })[0], /2, 3 or 4 digits/);
    assert.match(bad({ episode: { date: "20270231" } })[0], /real date/);
    assert.match(bad({ template: path.join(dir, "t.txt") })[0], /\.prproj/);
    assert.match(bad({ template: path.join(dir, "gone.prproj") })[0], /isn't there/);
    const p = SC.plan({ parent: dir, show: "My Show", drives: [] });
    assert.throws(() => SC.apply(p), /lower case/);
    assert.deepEqual(fs.readdirSync(dir), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("scaffold: helpers", () => {
  assert.equal(SC.snake("  Ça va? Episode #2 "), "ca_va_episode_2");
  assert.equal(SC.today(NOW), "20270105");
  assert.equal(SC.episodeFolder("20270105", "001", "pilot"), "20270105_001_pilot");
  assert.ok(SC.validDate("20280229") && !SC.validDate("20270229"));
});

test("episode folders: the number can have 2, 3 or 4 digits, kept as written", () => {
  assert.deepEqual(E.folderInfo("20261130_48_balance"), { date: "20261130", ep: "48", slug: "balance" });
  assert.deepEqual(E.folderInfo("20261012_243_mailbag"), { date: "20261012", ep: "243", slug: "mailbag" });
  assert.deepEqual(E.folderInfo("20270105_0007_pilot"), { date: "20270105", ep: "0007", slug: "pilot" });
  assert.deepEqual(E.folderInfo("20270105_048"), { date: "20270105", ep: "048", slug: "" });
  assert.equal(E.folderInfo("20270105_12345_pilot").ep, null, "5 digits isn't an episode number");
  assert.equal(E.folderInfo("20270105_7_pilot").ep, null, "nor is 1");
  assert.equal(E.folderInfo("20270105_pilot").ep, null);
  assert.equal(LA.episodeDir(path.join("X:", "my_show", "20261130_48_balance", "project_files", "premiere", "my_show_48.prproj")),
    path.join("X:", "my_show", "20261130_48_balance"));
});

test("scaffold: the next episode is numbered like the show's own, with or without season folders", () => {
  const dir = tmp();
  try {
    const root = path.join(dir, "my_show");
    ["20261005_41_goals", "20261012_42_teach", "#global"].forEach((d) => fs.mkdirSync(path.join(root, d), { recursive: true }));
    const p = SC.plan({ parent: dir, show: "my_show", drives: [], now: NOW });
    assert.equal(p.digits, 2);
    assert.equal(p.ep, "43", "the next number after the show's episodes");
    assert.ok(p.notes.some((n) => /2 digits \(01\), like the show's 2 episodes/.test(n)));
    assert.equal(SC.plan({ parent: dir, show: "my_show", episode: { ep: "7" }, drives: [], now: NOW }).ep, "07");
    assert.match(SC.plan({ parent: dir, show: "my_show", episode: { ep: "42" }, drives: [], now: NOW }).problems[0], /already an episode 42: 20261012_42_teach/);
    const chosen = SC.plan({ parent: dir, show: "my_show", digits: 3, drives: [], now: NOW });
    assert.equal(chosen.ep, "043", "a choice wins over what's there");
    assert.ok(chosen.notes.some((n) => /as you chose/.test(n)));

    fs.mkdirSync(path.join(dir, "other", "2026", "20260101_001_a"), { recursive: true });
    fs.mkdirSync(path.join(dir, "other", "2027", "20270101_002_b"), { recursive: true });
    const seasons = SC.plan({ parent: dir, show: "other", season: "2027", drives: [], now: NOW });
    assert.equal(seasons.digits, 3);
    assert.equal(seasons.ep, "003");
    assert.equal(path.basename(seasons.episodeDir), "20270105_003");

    const fresh = SC.plan({ parent: dir, show: "new_show", drives: [], now: NOW });
    assert.equal(fresh.digits, 3);
    assert.equal(fresh.ep, "001");
    assert.equal(SC.plan({ parent: dir, show: "new_show", digits: "2", drives: [], now: NOW }).ep, "01");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

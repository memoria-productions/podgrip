"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs"), os = require("os"), path = require("path");
const LUT = require("../lib/luts.js");

test("luts: never goes looking for a LUT; only the one chosen for the show is used", () => {
  assert.equal(LUT.find, undefined, "no self-discovery: a guess could be the wrong look");
  assert.equal(LUT.pick, undefined);
});

test("luts: the chosen LUT is ready, missing, or not chosen yet", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "podgrip-lut-"));
  try {
    const f = path.join(dir, "2024_slog3_set_custom.cube");
    fs.writeFileSync(f, "");
    assert.deepEqual(LUT.chosen(null), { state: "none" });
    assert.deepEqual(LUT.chosen(f), { state: "ok", file: f, folder: dir, name: "2024_slog3_set_custom.cube" });
    assert.deepEqual(LUT.chosen(path.join(dir, "gone.cube")), { state: "missing", file: path.join(dir, "gone.cube") });
    assert.equal(LUT.chosen(dir).state, "missing", "a folder isn't a LUT");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("luts: the LUTs in a folder, for switching to another one beside the chosen LUT", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "podgrip-lut-"));
  try {
    ["cetc_showlut_v2.cube", "2024_slog3_set_custom.cube", "notes.txt", "CinemaGamut_CanonLog3-to-Canon709_65_Ver.1.0.cube"].forEach((f) => fs.writeFileSync(path.join(dir, f), ""));
    assert.deepEqual(LUT.list(dir), ["2024_slog3_set_custom.cube", "cetc_showlut_v2.cube", "CinemaGamut_CanonLog3-to-Canon709_65_Ver.1.0.cube"]);
    assert.deepEqual(LUT.list(path.join(dir, "missing")), []);
    assert.ok(LUT.isLut("Look.3DL") && LUT.isLut("a.itx") && !LUT.isLut("a.txt") && !LUT.isLut(null));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("luts: saturation is 0–200, or empty to leave it alone", () => {
  assert.equal(LUT.saturation("90"), 90);
  assert.equal(LUT.saturation(" "), null);
  assert.ok(isNaN(LUT.saturation("250")));
  assert.ok(isNaN(LUT.saturation("lots")));
});

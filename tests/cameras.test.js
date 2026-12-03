"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs"), os = require("os"), path = require("path");
const R = require("../engine/rtmd.js"), S = require("../engine/sync.js"), E = require("../lib/episode.js");
const { tc, WIDE, TELE, wav, cam } = require("./ep243.js");

/** A Sony per-frame packet shaped like a real one: lens set, then camera set with the body's serial. */
function packet(o) {
  const bytes = [0x00, 0x1c].concat(new Array(26).fill(0));
  const key = (n) => [0x06, 0x0e, 0x2b, 0x34, 0x02, 0x53, 0x01, 0x01, 0x0c, 0x02, 0x01, 0x01, n, 0x01, 0x00, 0x00];
  const item = (tag, val) => [tag >> 8, tag & 255, val.length >> 8, val.length & 255].concat(val);
  const set = (n, items) => { const body = [].concat(...items); return key(n).concat([0x83, 0, body.length >> 8, body.length & 255], body); };
  const w = (v) => [v >> 8, v & 255];
  const lens = [item(0x8000, w(o.f || 0x95bf)), item(0x8001, w(0xdacf)), item(0x800a, w(0xb42c)), item(0x8004, w(o.f35 || 0xc347)), item(0x8005, w(o.focal || 0xc319)), item(0x800b, w(0))];
  const serial = Array.from(Buffer.from(o.serial || "ILCE-7SM3 3412910")).concat(new Array(8).fill(0));
  return Buffer.from(bytes.concat(set(1, lens), set(2, [item(0x8106, [0, 0, 0x5d, 0xc0, 0, 0, 0x03, 0xe9]), item(0x8114, serial)]), new Array(16).fill(0)));
}

test("rtmd: reads the focal length, focus, f-number and body serial from a clip's per-frame metadata", () => {
  assert.deepEqual(R.parse(packet({})), { focal: 79.3, focal35: 83.9, focus: 2.77, fnumber: 10, serial: "ILCE-7SM3 3412910" });
  assert.equal(R.parse(packet({ focal: 0xc20f })).focal, 52.7, "a 24-70 at 52.7 mm");
  assert.ok(Math.abs(R.distance(0xc319) - 0.0793) < 1e-12);
  assert.equal(R.distance(0), null);
  assert.equal(R.parse(Buffer.from([0, 4, 0, 0, 1, 2, 3])), null, "not a Sony packet");
  assert.equal(R.parse(Buffer.alloc(0)), null);
});

const lens = (c, o) => Object.assign(c, o);
const shoot = (cams) => [wav("261130_001.WAV", tc(9, 0, 0), 60000)].concat(cams);

test("cameras: two bodies with the same name and lens are told apart by serial; the wide is V1", () => {
  const p = S.plan(shoot([
    lens(cam("20261130_A7S3-3_5400.MP4", "A7S3-3", TELE, tc(9, 0, 1), 57768), { folder: "cam_1", serial: "ILCE-7SM3 3412910", focal: 78.2 }),
    lens(cam("20261130_A7S3-3_5401.MP4", "A7S3-3", TELE, tc(9, 40, 20), 1000), { folder: "cam_1", serial: "ILCE-7SM3 3412910", focal: 79.3 }),
    lens(cam("20261130_A7S3_1_5634.MP4", "A7S3_1", WIDE, tc(9, 0, 2), 57984), { folder: "cam_2", serial: "ILCE-7SM3 3418267", focal: 52.7 }),
    lens(cam("20261130_A7S3-3_5645.MP4", "A7S3-3", TELE, tc(9, 0, 3), 57972), { folder: "cam_3", serial: "ILCE-7SM3 3429263", focal: 78.2 })
  ]));
  assert.deepEqual(p.video.map((t) => t.folder), ["cam_2", "cam_1", "cam_3"]);
  assert.deepEqual(p.video.map((t) => t.role), ["wide", "closeup", "closeup"]);
  assert.deepEqual(p.video[1].clips.map((c) => c.name), ["20261130_A7S3-3_5400.MP4", "20261130_A7S3-3_5401.MP4"]);
  assert.equal(S.describe(p.video[0]), "cam_2 (A7S3_1, the wide: 24-70mm at 52.7 mm)");
  assert.equal(S.describe(p.video[1]), "cam_1 (A7S3-3, closeup: 70-200mm at 78.2 mm)");
  assert.deepEqual(p.warnings, []);
});

test("cameras: with two 24-70s, the one zoomed in is a closeup; the wider one is the wide", () => {
  const p = S.plan(shoot([
    lens(cam("a_0001.MP4", "A7S3_1", WIDE, tc(9, 0, 1), 50000), { serial: "1", focal: 58 }),
    lens(cam("b_0001.MP4", "A7S3_2", WIDE, tc(9, 0, 1), 59000), { serial: "2", focal: 70 }),
    lens(cam("c_0001.MP4", "A7S3_3", WIDE, tc(9, 0, 1), 59000), { serial: "3", focal: 31 })
  ]));
  assert.equal(p.video[0].serial, "3");
  assert.deepEqual(p.video.map((t) => t.wide), [true, false, false]);
  assert.deepEqual(p.warnings, [], "the focal length settles it, so there's nothing to check");
});

test("cameras: a 24-70 at the same focal length as a 70-200 is still the wide", () => {
  const p = S.plan(shoot([
    lens(cam("t_0001.MP4", "A7S3-3", TELE, tc(9, 0, 1), 59000), { serial: "1", focal: 70 }),
    lens(cam("w_0001.MP4", "A7S3_1", WIDE, tc(9, 0, 1), 50000), { serial: "2", focal: 70 })
  ]));
  assert.equal(p.video[0].serial, "2");
});

test("cameras: without focal lengths, the old rules still decide, and say when they can't", () => {
  const two = S.plan(shoot([cam("a_0001.MP4", "A7S3_1", WIDE, tc(9, 0, 1), 50000), cam("b_0001.MP4", "A7S3_2", WIDE, tc(9, 0, 1), 59000)]));
  assert.equal(two.video[0].body, "A7S3_2", "most footage");
  assert.ok(two.warnings.some((w) => /more than one camera has the 24-70 lens/.test(w)));
  const prime = S.plan(shoot([lens(cam("a_0001.MP4", "A7S3_1", TELE, tc(9, 0, 1), 59000), { focal: 70 }), lens(cam("b_0001.MP4", "A7S3_2", "FE 35mm F1.8", tc(9, 0, 1), 50000), { focal: 35 })]));
  assert.equal(prime.video[0].body, "A7S3_2");
  assert.ok(prime.warnings.some((w) => /no camera has the 24-70 lens: the wide is the one at the shortest focal length, A7S3_2 at 35 mm/.test(w)));
});

test("cameras: a 70-200 is always a closeup, even when it's the only camera (a promo)", () => {
  const p = S.plan(shoot([lens(cam("t_0001.MP4", "A7S3-3", TELE, tc(9, 0, 1), 5000), { folder: "cam_3", focal: 98.3 })]), { expectWide: false });
  assert.equal(p.video[0].wide, false);
  assert.equal(S.describe(p.video[0]), "cam_3 (A7S3-3, closeup: 70-200mm at 98.3 mm)");
  assert.deepEqual(p.warnings, []);
  const ep = S.plan(shoot([lens(cam("t_0001.MP4", "A7S3-3", TELE, tc(9, 0, 1), 5000), { focal: 98.3 })]));
  assert.ok(ep.warnings.some((w) => /no camera has the 24-70 lens \(only closeup lenses\)/.test(w)));
});

test("cameras: with no serial, a camera's folder keeps two same-named bodies apart", () => {
  const p = S.plan(shoot([
    lens(cam("x_5400.MP4", "A7S3-3", TELE, tc(9, 0, 1), 50000), { folder: "cam_1" }),
    lens(cam("x_5645.MP4", "A7S3-3", TELE, tc(9, 0, 1), 50000), { folder: "cam_3" }),
    lens(cam("x_5634.MP4", "A7S3_1", WIDE, tc(9, 0, 1), 50000), { folder: "cam_2" })
  ]));
  assert.deepEqual(p.video.map((t) => t.folder), ["cam_2", "cam_1", "cam_3"]);
});

test("episode folders: footage is read from camera subfolders too", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "podgrip-cams-"));
  try {
    const foot = path.join(dir, "media", "captured", "footage");
    ["cam_1/a_0001.MP4", "cam_2/b_0001.mp4", "theater/c_0001.MP4", "d_0001.MP4", "cam_2/b_0001M01.XML"].forEach((f) => {
      fs.mkdirSync(path.dirname(path.join(foot, f)), { recursive: true });
      fs.writeFileSync(path.join(foot, f), "");
    });
    const m = E.listMedia(dir);
    assert.deepEqual(m.cameras.map((f) => path.relative(foot, f).replace(/\\/g, "/")), ["d_0001.MP4", "cam_1/a_0001.MP4", "cam_2/b_0001.mp4", "theater/c_0001.MP4"]);
    assert.equal(E.cameraFolder(m.cameras[0]), null);
    assert.equal(E.cameraFolder(m.cameras[1]), "cam_1");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("cameras: the wide is V1 even when its clips have no timecode (they're flagged, not moved off V1); closeups go in folder order", () => {
  const p = S.plan(shoot([
    lens(cam("x_5216.MP4", "A7S3-3", TELE, tc(9, 0, 1), 52000), { folder: "cam_3", serial: "B", focal: 85.8 }),
    lens(cam("x_5474.MP4", "A7S3-3", TELE, tc(9, 0, 2), 50000), { folder: "cam_1", serial: "A", focal: 99.4 }),
    lens(cam("x_5522.MP4", "A7S3_1", WIDE, null, 50000), { folder: "cam_2", serial: "W", focal: 61.6 })
  ]));
  assert.deepEqual(p.video.map((t) => t.folder), ["cam_2", "cam_1", "cam_3"]);
  assert.ok(p.video[0].clips[0].unsynced);
  assert.ok(p.warnings.some((w) => /x_5522\.MP4: no timecode/.test(w)));
});

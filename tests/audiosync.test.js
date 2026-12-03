"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const AS = require("../engine/audiosync.js"), E = require("../lib/episode.js"), S = require("../engine/sync.js");

const R = AS.RATE;
/** A repeatable random number generator, so the tests never flake. */
function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** Speech-like sound: bursts of noise ("syllables") of random length and loudness, with pauses. */
function speech(seconds, seed) {
  const r = rng(seed), out = new Float32Array(Math.round(seconds * R));
  let i = 0;
  while (i < out.length) {
    const on = Math.round((0.08 + r() * 0.3) * R), off = Math.round((r() < 0.2 ? 0.4 + r() : 0.02 + r() * 0.1) * R), amp = 2000 + r() * 6000;
    for (let k = 0; k < on && i < out.length; k++, i++) out[i] = amp * (r() * 2 - 1) * Math.sin(Math.PI * k / on);
    i += off;
  }
  return out;
}

/** What a camera across the room hears: the same sound, quieter, duller, with its own hiss. */
function heardByCamera(src, from, seconds, seed) {
  const r = rng(seed), out = new Float32Array(Math.round(seconds * R));
  let lp = 0;
  for (let i = 0; i < out.length; i++) {
    const j = from + i, x = j >= 0 && j < src.length ? src[j] : 0;
    lp = lp + 0.35 * (x - lp);
    out[i] = 0.3 * lp + 300 * (r() * 2 - 1);
  }
  return out;
}

test("audiosync: finds where a camera window sits in the recorder's take, to the millisecond", () => {
  const take = AS.prepareTake(speech(180, 1));
  [12.3456, 90, 150.0125].forEach((at, k) => {
    const m = AS.matchWindow(heardByCamera(take.pcm, Math.round(at * R), 20, 10 + k), take);
    assert.ok(m, "a match at " + at);
    assert.ok(Math.abs(m.start - at) < 0.002, "at " + at + " found " + m.start);
    assert.ok(m.score >= AS.MIN_SCORE, "clear: " + m.score);
  });
});

test("audiosync: a window hanging off the start of the take (the camera rolled first) is still placed", () => {
  const take = AS.prepareTake(speech(120, 2));
  const m = AS.matchWindow(heardByCamera(take.pcm, Math.round(-6 * R), 20, 3), take);
  assert.ok(m && Math.abs(m.start - -6) < 0.002, m && m.start);
});

test("audiosync: sound from somewhere else doesn't match clearly", () => {
  const take = AS.prepareTake(speech(120, 4));
  const other = heardByCamera(speech(30, 99), 0, 20, 5);
  const m = AS.matchWindow(other, take);
  assert.ok(!m || m.score < AS.MIN_SCORE, "score " + (m && m.score));
});

test("audiosync: a clip is placed only when its windows agree", () => {
  const w = (at, start, score, take) => ({ at, start, score, take: take || 0 });
  assert.deepEqual(AS.combine([w(100, 91.5, 30), w(500, 491.52, 25), w(900, 891.49, 33)]), { take: 0, start: -8.5, agree: 3, of: 3, score: 25 });
  const two = AS.combine([w(100, 91.5, 30), w(500, 12, 9), w(900, 891.5, 20)]);
  assert.equal(two.agree, 2); assert.equal(two.start, -8.5);
  assert.equal(AS.combine([w(100, 91.5, 30), w(500, 12, 30), w(900, 600, 30)]), null, "three different answers");
  assert.equal(AS.combine([w(100, 91.5, 30), null, w(900, 600, 5)]), null, "only one clear window of three");
  assert.equal(AS.combine([w(0, 3, 30, 1)]).take, 1, "a short clip: one very clear window is enough");
  assert.equal(AS.combine([w(0, 3, 12)]), null, "but not a so-so one");
  assert.equal(AS.combine([w(100, 91.5, 30, 0), w(500, 491.5, 30, 1)]), null, "two takes aren't agreement");
});

test("audiosync: windows spread over the clip", () => {
  assert.deepEqual(AS.windowStarts(10), [0]);
  assert.deepEqual(AS.windowStarts(45), [0]);
  assert.deepEqual(AS.windowStarts(120), [20, 80]);
  assert.deepEqual(AS.windowStarts(2400), [357, 1190, 2023]);
});

test("audiosync: the takes to match against are the recorder's, from the episode's day, parts in order", () => {
  const wav = (name, date, take, part, tc) => ({ kind: "wav", name, date, take, part, tc });
  const t = E.takes([
    wav("261130_001_0002.WAV", "261130", 1, 2, 5000), wav("261130_001_0001.WAV", "261130", 1, 1, 100), wav("261130_002.WAV", "261130", 2, 1, 9000),
    wav("261129_001.WAV", "261129", 1, 1, 50), wav("x Audio Extracted.wav", null, null, 1, null), { kind: "camera", name: "c.MP4" }
  ], "261130");
  assert.deepEqual(t.map((k) => k.wavs.map((w) => w.name)), [["261130_001_0001.WAV", "261130_001_0002.WAV"], ["261130_002.WAV"]]);
  assert.deepEqual(t.map((k) => k.tc0), [100, 9000]);
});

test("audiosync: a clip synced by sound is laid out by sync.js like one with timecode; one that wasn't is flagged", () => {
  const wav = { kind: "wav", name: "261130_001.WAV", date: "261130", take: 1, part: 1, tc: 21000, frames: 60000, channels: 2 };
  const byEar = { kind: "camera", name: "a.MP4", body: "A7S3_1", lens: "24-70mm", tc: 21000 - 208, frames: 59000, syncedBy: "sound" };
  const lost = { kind: "camera", name: "b.MP4", body: "A7S3-3", lens: "70-200mm", tc: null, frames: 1000, soundTried: true };
  const p = S.plan([wav, byEar, lost], { date: "261130" });
  assert.equal(byEar.start - wav.start, -208);
  assert.ok(lost.unsynced);
  assert.ok(p.warnings.some((w) => /b\.MP4: no timecode on its audio, and its sound doesn't clearly match/.test(w)));
});

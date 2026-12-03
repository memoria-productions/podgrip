"use strict";
// engine/lumetri.js: Lumetri Color with the show LUT, written into the assembly XML (Premiere's scripting can't set it).
const test = require("node:test");
const assert = require("node:assert/strict");
const LU = require("../engine/lumetri.js"), T = require("../engine/lumetri_template.js");
const S = require("../engine/sync.js"), A = require("../engine/assemble.js"), X = require("../engine/xml.js");
const { ep243 } = require("./ep243.js");

const LUT = String.raw`M:\show\#global\media\color\show_look_v2.cube`;
const blobOf = (lines) => Buffer.from(/<value>([^<]*)<\/value>/.exec(lines.join("\n").split("<name>Blob</name>")[1])[1], "base64").toString("utf8");
const param = (lines, id) => new RegExp("<parameterid>" + id + "</parameterid>[\\s\\S]*?<value>([^<]*)</value>").exec(lines.join("\n"))[1];

test("lumetri: the template is Premiere's own effect with only the LUT and saturation left open", () => {
  assert.equal(T.FILTER[0], "<filter>");
  assert.equal(T.FILTER[T.FILTER.length - 1], "</filter>");
  assert.ok(T.FILTER.includes("<effectid>Lumetri</effectid>"));
  assert.equal(T.BLOB.split("{{LUT}}").length - 1, 3, "the effect's data names the LUT three times");
  assert.doesNotMatch(T.BLOB + T.FILTER.join(""), /\.cube|\.3dl|memoria/i, "no LUT or workspace of ours is left in it");
});

test("lumetri: the LUT goes in the effect's data and as text, the saturation as Premiere writes numbers", () => {
  const f = LU.filter(LUT, 90);
  assert.doesNotMatch(f.join(""), /\{\{/);
  const blob = blobOf(f);
  assert.equal(blob.split(LUT).length - 1, 3);
  assert.match(blob, /^<Lumetri>/);
  assert.equal(Buffer.from(param(f, 24), "base64").toString("utf16le"), LUT + "\0");
  assert.match(param(f, 31), /^-?\d+,90\.,/);
  assert.match(param(LU.filter(LUT, 92.5), 31), /,92\.5,/);
  assert.match(param(LU.filter(LUT, null), 31), /,100\.,/, "no saturation: Lumetri's default");
  assert.throws(() => LU.filter(LUT, "lots"), /Not a saturation/);
  assert.throws(() => LU.filter("", 90), /No LUT/);
});

test("lumetri: a LUT chosen with forward slashes is written the Windows way; other characters survive", () => {
  assert.equal(LU.windowsPath("M:/a/b.cube"), String.raw`M:\a\b.cube`);
  assert.equal(LU.windowsPath("//nas/share/b.cube"), String.raw`\\nas\share\b.cube`);
  const odd = String.raw`D:\Looks\Café & co\look é.cube`;
  assert.equal(blobOf(LU.filter(odd, 90)).split(odd).length - 1, 3);
  assert.equal(Buffer.from(param(LU.filter(odd, 90), 24), "base64").toString("utf16le"), odd + "\0");
  const bytes = Array.from({ length: 50 }, (_, i) => (i * 37) & 255);
  for (let n = 0; n < 5; n++) assert.equal(LU.base64(bytes.slice(n)), Buffer.from(bytes.slice(n)).toString("base64"));
});

test("lumetri: in the assembly XML, every camera clip in the nests has it, and nothing else does", () => {
  const { episode, promos } = S.split(ep243(), { date: "261012" });
  const seqs = X.kids(X.child(X.parse(A.xml(episode, { ep: "243", promos, lut: { file: LUT, saturation: 90 } })), "xmeml"), "sequence");
  const filters = (s) => X.all(s, "clipitem").map((c) => X.kids(c, "filter").length);
  seqs.forEach((s) => {
    const name = X.textOf(s, "name"), f = filters(s);
    if (/_cam$/.test(name)) { assert.ok(f.length > 0); assert.ok(f.every((n) => n === 1), name); }
    else assert.ok(f.every((n) => n === 0), name);
  });
  const without = X.kids(X.child(X.parse(A.xml(episode, { ep: "243" })), "xmeml"), "sequence");
  assert.ok(without.every((s) => filters(s).every((n) => n === 0)), "no LUT chosen: no Lumetri");
});

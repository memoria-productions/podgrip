/*
 * PodGrip panel controller. With an episode project open (a renamed copy of the show's template, saved in
 * <episode>\project_files\premiere\), "Begin episode assembly":
 *   1. renames the template's ### sequences to the episode number (host: PG.renameTemplateSequences)
 *   2. reads the timecode on the footage and the F6 WAVs and syncs them (lib/assembly.js, in Node)
 *   3. writes <show>_<ep>_assembly.xml next to the project (the show's name is the project file's, before the number)
 *   4. imports it into a PodGrip bin with no dialog (host: PG.importXml)
 *   5. the show LUT, if that's ticked, is in that XML: Lumetri Color on every camera clip in the nests (engine/lumetri.js)
 * and then says the one step left: make <ep>_mc from the nests.
 */
(function () {
  "use strict";

  var cs = new CSInterface();
  var inPremiere = !!window.__adobe_cep__;
  var hasNode = typeof require === "function" && typeof process !== "undefined";
  var path = hasNode ? require("path") : null;
  var VERSION = "?", BIN = "PodGrip";
  var state = { busy: false, extRoot: null, LA: null, E: null, U: null, LUT: null, SC: null, S: null, update: null, project: null, dir: null, info: null, show: null };

  function $(id) { return document.getElementById(id); }
  function log(msg) { var el = $("log"); el.textContent += msg + "\n"; el.scrollTop = el.scrollHeight; }
  function status(msg, kind) { var el = $("status"); el.textContent = msg || ""; el.className = "status" + (kind ? " " + kind : ""); }
  function step(name, how) {
    var items = $("steps").querySelectorAll("li");
    for (var i = 0; i < items.length; i++) if (items[i].getAttribute("data-step") === name) items[i].className = how || "";
  }
  function resetSteps() { ["rename", "sync", "write", "import", "lut"].forEach(function (s) { step(s, ""); }); }
  /** Let the panel repaint before a step that blocks (reading timecode runs ffmpeg synchronously). */
  function paint() { return new Promise(function (r) { setTimeout(r, 40); }); }

  function callHost(fn, args) {
    var call = "PG." + fn + "(" + (args || []).map(function (a) { return JSON.stringify(a); }).join(",") + ")";
    return new Promise(function (resolve, reject) {
      if (!inPremiere) return reject(new Error("Not running inside Premiere Pro."));
      cs.evalScript(call, function (res) {
        if (!res || /^EvalScript error/.test(res)) return reject(new Error("Premiere script error in " + fn + (res ? " (" + String(res).slice(0, 200) + ")" : "") + ". If every step fails like this, host.jsx isn't loaded: close and reopen the panel."));
        var o;
        try { o = JSON.parse(res); } catch (e) { return reject(new Error("Unexpected reply from Premiere: " + String(res).slice(0, 200))); }
        if (!o.ok) return reject(new Error(o.error || "Unknown Premiere error"));
        resolve(o);
      });
    });
  }

  // ------------------------------------------------------------ the four steps
  // 1 Show setup, 2 Episode, 3 Assemble, 4 Make the multicam, as in PodCutter's Multicam tab: each one is done (a
  // tick), current (the next thing to do), or locked (dimmed, waiting on an earlier step).
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function prettyDate(d) {
    var m = /^(\d{4})(\d\d)(\d\d)$/.exec(String(d || ""));
    return m && +m[2] >= 1 && +m[2] <= 12 ? (+m[3]) + " " + MONTHS[+m[2] - 1] + " " + m[1] : String(d || "");
  }
  function plural(n, one, many) { return n + " " + (n === 1 ? one : many); }

  /** The episode checklist: one row per thing Begin needs, each with what to do when it isn't there yet. */
  function episodeChecks(rows) {
    var box = $("epChecks");
    box.textContent = "";
    rows.forEach(function (r) {
      var row = document.createElement("div"), mark = document.createElement("span"), text = document.createElement("div"), b = document.createElement("b");
      row.className = "check " + (r.ok ? "ok" : "todo");
      mark.className = "check-mark";
      text.className = "check-text";
      b.textContent = r.title;
      text.appendChild(b);
      text.appendChild(document.createTextNode(": " + r.text));
      row.appendChild(mark); row.appendChild(text);
      box.appendChild(row);
    });
  }

  function setStep(id, how, summary) {
    var el = $(id);
    el.classList.remove("done", "current", "locked");
    if (how) el.classList.add(how);
    if (summary !== undefined) $("sum" + id.replace(/^step/, "")).textContent = summary;
  }

  /** The nests' and the multicam's names: from this run of Begin, else from the PodGrip bin, else the usual ones. */
  function multicamNames() {
    var ep = state.info ? state.info.ep : "<ep>", n = mcNames();   // "<ep>" until an episode is open
    var nests = state.nests && state.nests.length ? state.nests : [ep + "_b_cam", ep + "_a_cam"];
    return { nests: nests, mc: n.mc, main: n.main };
  }

  function fillHowto() {
    var n = multicamNames(), box = $("mcHow");
    var lines = [
      ["In the " + BIN + " bin, select ", n.nests.join(" and "), ", then right-click › Create Multi-Camera Source Sequence."],
      ["Name: Custom, typed as ", n.mc, ". Synchronize Point: In Points. Camera Names: Use Clip Names."],
      ["Press Place multicam: it puts ", n.mc, " on V1 of " + n.main + " at the start. The mics on A1–A4 stay where they are."]
    ];
    box.textContent = "";
    lines.forEach(function (l) {
      var li = document.createElement("li"), b = document.createElement("b");
      b.textContent = l[1];
      li.appendChild(document.createTextNode(l[0])); li.appendChild(b); li.appendChild(document.createTextNode(l[2]));
      box.appendChild(li);
    });
  }

  /** Work out each step's state from what PodGrip knows, and open the current one. */
  function updateSteps() {
    var lut = lutChoice(), lutOff = !$("lutOnBegin").checked;
    var noShow = !state.show, setupOk = !noShow && (lutOff || !lut.error);
    var sat = lut.saturation === null || lut.saturation === undefined ? 100 : lut.saturation;
    var setupSum = noShow ? "Open an episode project first" : lutOff ? "LUT left off" : lut.error ? "Choose the show LUT" :
      path.basename(lut.file).replace(/\.\w+$/, "") + " · saturation " + sat;
    var epOk = !!(state.dir && state.media && state.media.cameras.length && state.media.wavs.length);
    var epSum = state.info ? state.info.ep + " · " + state.info.slug.replace(/_/g, " ") : state.project === undefined ? "" : "No episode folder";
    var assembled = !!state.assembled, placed = !!state.placed;

    var current = noShow ? "stepEpisode" : !setupOk ? "stepSetup" : !epOk ? "stepEpisode" : !assembled ? "stepAssemble" : !placed ? "stepMulticam" : null;
    setStep("stepSetup", setupOk ? "done" : noShow ? null : "current", setupSum);
    setStep("stepEpisode", epOk ? "done" : current === "stepEpisode" ? "current" : null, epSum);
    setStep("stepAssemble", assembled ? "done" : !epOk ? "locked" : current === "stepAssemble" ? "current" : null,
      assembled ? "In the " + BIN + " bin" : "");
    setStep("stepMulticam", placed ? "done" : !assembled ? "locked" : "current", placed ? multicamNames().mc + " placed" : "");

    // A step that's done folds to its one-line summary; the one to do next opens. Only on a change, so a step you
    // opened yourself stays open.
    if (state.lastCurrent !== current) {
      $("stepSetup").open = current === "stepSetup";
      $("stepEpisode").open = !epOk || current === "stepSetup";
      state.lastCurrent = current;
    }
    // Begin is the main button only while assembling is the next thing to do.
    var begin = $("btnBegin");
    begin.classList.toggle("primary", !assembled);
    begin.textContent = assembled ? "Assemble again" : "Begin episode assembly";
    $("steps").classList.toggle("hidden", assembled && !state.ran);
    $("btnPlace").classList.toggle("primary", assembled && !placed);
    fillHowto();
  }

  /** Look at the open project: which episode folder it's in, and what's been copied into it. */
  function refresh() {
    state.dir = state.info = state.show = state.media = null;
    state.project = undefined;
    state.assembled = state.placed = state.ran = false; state.nests = null; state.lastCurrent = "";
    resetSteps(); status("");
    $("btnBegin").disabled = true;
    $("btnPlace").disabled = true;
    var notHere = function (title, text) { episodeChecks([{ ok: false, title: title, text: text }]); };
    return callHost("ping").then(function (r) {
      state.project = r.projectPath;
      if (!state.project) { $("epLine").textContent = "Untitled project"; return notHere("Project", "save it in the episode's project_files\\premiere folder first, then press Refresh."); }
      state.dir = state.LA.episodeDir(state.project);
      if (!state.dir) {
        $("epLine").textContent = path.basename(state.project);
        return notHere("Project", path.basename(state.project) + " isn't inside an episode folder. Save it in <episode>\\project_files\\premiere\\, where the episode folder is named yyyymmdd_<number>_title (like 20261130_48_title), then press Refresh.");
      }
      state.info = state.E.folderInfo(state.dir);
      // Sequences and the XML are named after the show, read off the project file (margin_notes_015.prproj),
      // else off the folders when the project's name has none (20261130_48_title.prproj).
      state.show = state.LA.showFromProject(state.project, state.info.ep) || state.LA.showFromFolder(state.dir);
      $("btnPlace").disabled = false;
      fillLuts();
      var m = state.media = state.E.listMedia(state.dir);
      $("epLine").textContent = showName() + " · " + state.info.ep;
      $("epLine").title = state.project;
      episodeChecks([
        { ok: true, title: "Project", text: path.basename(state.project) + ", episode " + state.info.ep + " of " + showName() + ", recorded " + prettyDate(state.info.date) },
        { ok: m.cameras.length > 0, title: "Footage", text: m.cameras.length ? plural(m.cameras.length, "camera clip", "camera clips") + " in media\\captured\\footage" :
          "none yet. Copy the camera cards into media\\captured\\footage, then press Refresh." },
        { ok: m.wavs.length > 0, title: "F6 audio", text: m.wavs.length ? plural(m.wavs.length, "WAV", "WAVs") + " in media\\captured\\sync_sound" :
          "none yet. Copy the recorder's WAVs into media\\captured\\sync_sound, then press Refresh." }
      ]);
      $("btnBegin").disabled = !(m.cameras.length && m.wavs.length);
      status("");
      // Already assembled (the PodGrip bin is there): go straight to making the multicam.
      return callHost("findBin", [BIN]).then(function (b) {
        state.assembled = b.exists && b.items.length > 0;
        state.nests = b.items.filter(function (n) { return /_cam$/.test(n); });
      }, function () { /* not knowing only means step 3 isn't ticked */ });
    }).catch(function (e) { notHere("Project", e.message); }).then(updateSteps);
  }

  function begin() {
    if (state.busy || !state.dir) return;
    // Say so before the long part, not after it: no LUT means the cameras come in without the show look.
    if ($("lutOnBegin").checked && lutChoice().error &&
        !window.confirm("There's no show LUT ready for " + showName() + " (step 1, Show setup), so the cameras would come in without it.\n\n" +
                        "Press Cancel to choose it first (Choose LUT…), or OK to assemble without it.")) return;
    var ep = state.info.ep, prep = null, xml = null, had = false;
    state.busy = true; $("btnBegin").disabled = true;
    resetSteps(); status(""); state.ran = true; $("steps").classList.remove("hidden");
    log("— Begin episode assembly: " + path.basename(state.dir));

    callHost("findBin", [BIN]).then(function (r) {
      had = r.exists && r.items.length > 0;
      if (had && !window.confirm("This project already has a " + BIN + " bin from an earlier assembly. Import a fresh copy alongside it?")) throw new Error("Stopped: nothing was changed.");
      step("rename", "doing");
      return callHost("renameTemplateSequences", [ep]);
    }).then(function (r) {
      r.renamed.forEach(function (x) { log((x.done ? "renamed " : "COULDN'T rename ") + x.from + " -> " + x.to); });
      if (r.renamed.some(function (x) { return !x.done; })) throw new Error("Premiere wouldn't rename every ### sequence; see the Log.");
      if (!r.renamed.length) log("no ### sequences to rename (already renamed, or not the template)");
      step("rename", "done"); step("sync", "doing");
      status("Reading the timecode on each clip (about 5 s per camera clip). Clips with no timecode are then matched to the recorder by sound (about 10 s to read its audio, then 3 s per clip). The panel may pause.");
      return paint();
    }).then(function () {
      prep = state.LA.prepare(state.dir, state.LA.findFfmpeg(state.extRoot), { inTemplate: true, show: state.show, log: log });
      var p = prep.plan;
      p.video.forEach(function (t, i) {
        log("  " + prep.names.nests[i] + ": " + state.S.describe(t) + ", " + t.clips.map(function (c) { return c.name + (c.unsynced ? " NOT SYNCED" : c.syncedBy === "sound" ? " (synced by sound)" : ""); }).join(", "));
      });
      log("  audio: " + p.wavs.map(function (w) { return w.name; }).join(" + "));
      if (prep.promos) log("  promos, kept apart: " + prep.promos.wavs.map(function (w) { return w.name; }).join(" + "));
      prep.warnings.forEach(function (w) { log("  ! " + w); });
      step("sync", "done"); step("write", "doing");
      return paint();
    }).then(function () {
      // The show LUT goes in the XML itself, as Lumetri Color on every camera clip in the nests: Premiere's scripting
      // can't set Lumetri's Look to a file, but it reads one from an imported XML.
      var lut = null;
      if (!$("lutOnBegin").checked) log("show LUT: not ticked, so left off");
      else {
        lut = lutChoice();
        if (lut.error) { prep.warnings.push(lut.error); log(lut.error); lut = null; }
      }
      xml = state.LA.write(prep, path.dirname(state.project), { lut: lut });
      log("wrote " + xml);
      if (lut) log("show LUT: " + path.basename(lut.file) + " on every camera clip in " + prep.names.nests.join(" and ") +
        " (Lumetri Color › Creative › Look, saturation " + (lut.saturation === null ? 100 : lut.saturation) + ")");
      state.lutInXml = !!lut;
      step("write", "done"); step("import", "doing");
      return callHost("importXml", [xml, BIN]);
    }).then(function (r) {
      log("imported into the " + BIN + " bin: " + r.items.join(", "));
      step("import", "done");
      if ($("lutOnBegin").checked) step("lut", state.lutInXml ? "done" : "failed");
    }).then(function () {
      var n = prep.names, warn = prep.warnings.length ? "\n\nCheck these: " + prep.warnings.join("; ") : "";
      status("Assembled episode " + ep + ": " + [n.sync].concat(prep.promos ? [n.promos] : [], n.nests, [n.main]).join(", ") + " are in the " + BIN + " bin." + warn,
        prep.warnings.length ? "warn" : "ok");
      state.assembled = true; state.placed = false; state.nests = n.nests.slice();
    }).catch(function (e) {
      var items = $("steps").querySelectorAll("li.doing");
      for (var i = 0; i < items.length; i++) items[i].className = "failed";
      var stopped = /^Stopped:/.test(e.message || "");
      status((e.message || String(e)) + (stopped ? "" : "\nThe Log (under More) has the details. Once that's sorted out, press Begin episode assembly again: what's already done is done again safely."), "err");
      log("stopped: " + (e.stack || e.message || e));
    }).then(function () { state.busy = false; $("btnBegin").disabled = !state.dir; updateSteps(); });
  }

  /** The multicam and the program sequence, by the names engine/assemble.js gives them in the template. */
  function mcNames() { var ep = state.info ? state.info.ep : "<ep>"; return { mc: ep + "_mc", main: (state.show ? state.show + "_" : "") + ep + " (Program)" }; }

  function place() {
    if (state.busy || !state.info) return;
    var n = mcNames(), el = $("placeStatus");
    state.busy = true; $("btnPlace").disabled = true;
    el.className = "status"; el.textContent = "Placing " + n.mc + "…";
    callHost("placeMulticam", [n.mc, n.main]).then(function (r) {
      el.className = "status ok";
      el.textContent = n.mc + " is on V1 of " + n.main + " at the start" + (r.removedAudio ? ", without its empty audio" : "") +
        ". Copy V1 and A1–A4 from there into the template's main sequence.";
      state.placed = true; updateSteps();
      log("placed " + n.mc + " at " + r.placedAt + " s; removed " + r.removedAudio + " empty audio piece(s)");
    }).catch(function (e) {
      el.className = "status err"; el.textContent = e.message;
      log("place multicam: " + e.message);
    }).then(function () { state.busy = false; $("btnPlace").disabled = !state.info; });
  }

  // ------------------------------------------------------------ the show LUT
  /**
   * Choosing the show LUT is a setup step: PodGrip never goes looking for one, since a guess could be the wrong look.
   * The chosen file is remembered per show (classical_et_cetera, margin_notes… read off the project file), on this PC.
   */
  function lutKey(k) { return k + (state.show ? "." + state.show : ""); }
  function lutFile() {
    var f = load(lutKey("lutFile"), null);
    if (!f) {  // before 0.3.2 the folder and the name were kept apart
      var folder = load(lutKey("lutFolder"), null), name = load(lutKey("lutName"), null);
      if (folder && name) { f = path.join(folder, name); store(lutKey("lutFile"), f); }
    }
    return f;
  }
  function showName() { return state.show ? state.show.replace(/_/g, " ") : "this show"; }

  function fillLuts() {
    var c = state.LUT.chosen(lutFile()), sel = $("lutName"), st = $("lutStatus");
    var names = c.state === "ok" ? state.LUT.list(c.folder) : [];
    sel.textContent = "";
    names.forEach(function (n) { var o = document.createElement("option"); o.value = o.textContent = n; sel.appendChild(o); });
    if (!names.length) { var o = document.createElement("option"); o.value = ""; o.textContent = "(none chosen)"; sel.appendChild(o); }
    sel.value = c.state === "ok" ? c.name : "";
    $("lutFolder").textContent = c.state === "ok" ? "From " + c.folder : "";
    $("lutFolder").title = c.state === "ok" ? c.file : "";
    if (!state.show) {
      st.className = "status";
      st.textContent = "Open an episode project: the LUT is chosen per show, and the show is read off the project's name.";
    } else if (c.state === "none") {
      st.className = "status err";
      st.textContent = "Setup: choose the LUT for " + showName() + ". Press Choose LUT… and pick its file (.cube, .3dl, .look or .itx). " +
        "PodGrip remembers it for every " + showName() + " project on this PC.";
    } else if (c.state === "missing") {
      st.className = "status err";
      st.textContent = "The LUT chosen for " + showName() + " isn't there any more:\n  " + c.file +
        "\nIt may have moved, or the drive may be mapped differently on this PC. Press Choose LUT… and pick it again.";
    } else if (/^Setup: choose the LUT|^The LUT chosen for|^Open an episode project/.test(st.textContent)) {
      st.className = "status"; st.textContent = "";
    }
  }

  /** { file, saturation } for the host, or { error } in plain words. */
  function lutChoice() {
    var c = state.LUT.chosen(lutFile()), sat = state.LUT.saturation($("lutSat").value);
    if (c.state === "none") return { error: "Show LUT: none chosen for " + showName() + " yet. Press Choose LUT… under Show LUT." };
    if (c.state === "missing") return { error: "Show LUT: " + c.file + " isn't there any more. Press Choose LUT… and pick it again." };
    if (sat !== null && isNaN(sat)) return { error: "Show LUT: the Creative saturation should be a number from 0 to 200 (or empty)." };
    return { file: c.file, saturation: sat };
  }

  function chooseLut() {
    var c = state.LUT.chosen(lutFile());
    var r = window.cep && window.cep.fs.showOpenDialogEx(false, false, "Choose the LUT for " + showName(), c.state === "ok" ? c.folder : null, ["cube", "3dl", "look", "itx"]);
    if (!r || r.err || !r.data || !r.data.length) return;
    if (!state.LUT.isLut(r.data[0])) { $("lutStatus").className = "status err"; $("lutStatus").textContent = "That isn't a LUT file (.cube, .3dl, .look or .itx)."; return; }
    store(lutKey("lutFile"), r.data[0]);
    log("show LUT for " + showName() + ": " + r.data[0]);
    fillLuts(); updateSteps();
  }

  function wireLuts() {
    $("lutSat").value = load("lutSat", String(state.LUT.SATURATION));
    $("lutOnBegin").checked = load("lutOnBegin", true) !== false;
    // another LUT from the same folder as the chosen one
    $("lutName").addEventListener("change", function () {
      var c = state.LUT.chosen(lutFile());
      if (c.state === "ok" && this.value) { store(lutKey("lutFile"), path.join(c.folder, this.value)); fillLuts(); updateSteps(); }
    });
    $("lutSat").addEventListener("change", function () { store("lutSat", this.value.trim()); updateSteps(); });
    $("lutOnBegin").addEventListener("change", function () { store("lutOnBegin", this.checked); updateSteps(); });
    $("btnLutChoose").addEventListener("click", chooseLut);
    fillLuts();
  }

  // ------------------------------------------------------------ set up a show (lib/scaffold.js)
  /**
   * Makes a new show's folders the way PodGrip expects them. It always shows the plan and asks first; a show folder
   * that's already there, or a network location, gets its own question. It never picks a LUT.
   */
  function setupPlan() {
    return state.SC.plan({
      parent: $("setupParent").value.trim(), show: $("setupShow").value.trim(), season: $("setupSeason").value.trim(),
      template: $("setupTemplate").value.trim() || null, digits: $("setupDigits").value,
      episode: $("setupEpisode").checked ? { ep: $("setupEp").value.trim(), slug: $("setupSlug").value.trim(), date: $("setupDate").value.trim() } : false
    });
  }
  function setupStatus(msg, kind) { var el = $("setupStatus"); el.textContent = msg || ""; el.className = "status" + (kind ? " " + kind : ""); }
  function showSetupPlan(p) {
    var box = $("setupPlan");
    box.textContent = p.problems.length ? "" : ["In " + path.dirname(p.root) + ":"].concat(state.SC.describe(p), [""], p.notes).join("\n");
    box.classList.toggle("hidden", !!p.problems.length);
  }

  function previewSetup() {
    var p = setupPlan();
    showSetupPlan(p);
    setupStatus(p.problems.join("\n"), p.problems.length ? "err" : "");
    return p;
  }

  function makeSetup() {
    if (state.busy) return;
    var p = previewSetup();
    if (p.problems.length) return;
    var todo = p.items.filter(function (it) { return !it.exists; }).length;
    if (!todo) return setupStatus("Everything is already there. Nothing to make.", "ok");
    if (p.showExists && !window.confirm(p.root + " is already there.\n\nAdd only what's missing (" + todo + " folder(s) and file(s))? Nothing in it is changed, moved or deleted.")) return setupStatus("Stopped: nothing was made.");
    if (p.network && !window.confirm(p.root + " is on a network location" + (p.notes.some(function (n) { return /couldn't check/.test(n); }) ? " (or PodGrip couldn't tell)" : "") +
        ".\n\nWrite the new folders there?")) return setupStatus("Stopped: nothing was made.");
    if (!window.confirm("Make " + todo + " folder(s) and file(s) for " + p.root + "?\n\nThe list is under the buttons.")) return setupStatus("Stopped: nothing was made.");
    try {
      var r = state.SC.apply(p, { existing: p.showExists, network: p.network });
      r.made.forEach(function (f) { log("made " + f); });
      store("setupParent", $("setupParent").value.trim());
      showSetupPlan(setupPlan());                    // now everything reads "(already there)"
      setupStatus("Made " + r.made.length + " folder(s) and file(s)." +
        (p.project ? " Open " + p.project + " in Premiere, then press Refresh and Choose LUT…." :
         " Save your template as " + path.join(p.root, "#global", "project_files", "premiere", $("setupShow").value.trim() + "_###.prproj") + ".") , "ok");
    } catch (e) { setupStatus(e.message, "err"); log("set up a show: " + e.message); }
  }

  function chooseInto(id, folder, title, types) {
    var cur = $(id).value.trim();
    var r = window.cep && window.cep.fs.showOpenDialogEx(false, folder, title, cur ? (folder ? cur : path.dirname(cur)) : null, types || []);
    if (r && !r.err && r.data && r.data.length) $(id).value = r.data[0];
  }

  function wireSetup() {
    $("setupParent").value = load("setupParent", "");
    $("btnSetupParent").addEventListener("click", function () { chooseInto("setupParent", true, "Where the show's folder goes"); });
    $("btnSetupTemplate").addEventListener("click", function () { chooseInto("setupTemplate", false, "The Premiere project to copy as the show's template", ["prproj"]); });
    $("setupShow").addEventListener("change", function () {
      var s = state.SC.snake(this.value);
      if (s && s !== this.value.trim()) { this.value = s; setupStatus("Show names are lower case, words joined by _: " + s); }
    });
    $("setupEpisode").addEventListener("change", function () {
      ["setupDigits", "setupEp", "setupSlug", "setupDate"].forEach(function (id) { $(id).disabled = !$("setupEpisode").checked; });
    });
    $("btnSetupPreview").addEventListener("click", previewSetup);
    $("btnSetupMake").addEventListener("click", makeSetup);
  }

  // ------------------------------------------------------------ updates (as in PodCutter)
  function store(key, val) { try { localStorage.setItem("pg." + key, JSON.stringify(val)); } catch (e) { /* ignore */ } }
  function load(key, def) { try { var v = localStorage.getItem("pg." + key); return v ? JSON.parse(v) : def; } catch (e) { return def; } }
  function updateOpts() { return { current: VERSION, folder: $("updateFolder").value.trim(), github: $("updateGithub").checked }; }

  /**
   * Look for a newer PodGrip: GitHub releases of memoria-productions/podgrip and/or a shared update folder.
   * On open it's quiet (a banner only if there's something new and it wasn't put off with Later).
   */
  function checkUpdates(quiet) {
    $("updateStatus").textContent = "Checking…";
    return state.U.check(updateOpts()).then(function (r) {
      state.update = r.newer ? r.latest : null;
      $("verLatest").textContent = r.latest ? r.latest.version + " (" + r.latest.source + ")" : "none found";
      $("btnInstallUpdate").disabled = !state.update;
      $("updateStatus").textContent = state.update ? "Version " + state.update.version + " is available." :
        (r.latest ? "You're up to date." : "No release found.") + (r.errors.length ? " " + r.errors.join(" ") : "");
      if (state.update && (!quiet || load("skipVersion", null) !== state.update.version)) {
        $("updateText").textContent = "PodGrip " + state.update.version + " is available (you have " + VERSION + ").";
        $("btnUpdateNow").classList.remove("hidden"); $("btnReloadBanner").classList.add("hidden");
        $("updateBanner").classList.remove("hidden");
      }
      if (r.errors.length) log("update check: " + r.errors.join(" | "));
    });
  }

  function installUpdate() {
    if (state.busy || !state.update) return;
    state.busy = true; $("btnUpdateNow").disabled = $("btnInstallUpdate").disabled = true;
    $("updateBanner").classList.remove("hidden");
    var labels = { copy: "Copying the update", download: "Downloading the update", unpack: "Unpacking", install: "Installing", done: "Installed" };
    state.U.install(state.update, function (stage, f) {
      $("updateText").textContent = labels[stage] + (f && f < 1 ? " " + Math.round(f * 100) + "%" : "") + "…";
    }, { extensionRoot: state.extRoot }).then(function (r) {
      log(r.log || ("installed " + r.version));
      $("btnUpdateNow").classList.add("hidden");
      if (r.needsRestart) {
        // The manifest changed (more than its version): Premiere only reads it at startup.
        $("updateText").textContent = "PodGrip " + r.version + " is installed. Save your project and restart Premiere Pro to use it.";
        $("updateStatus").textContent = "Installed " + r.version + ": restart Premiere Pro to finish.";
        $("btnUpdateLater").textContent = "OK";
      } else {
        $("updateText").textContent = "PodGrip " + r.version + " is installed.";
        $("updateStatus").textContent = "Installed " + r.version + ". Click Reload PodGrip to start using it; no need to restart Premiere.";
        $("btnReloadBanner").classList.remove("hidden");
        $("btnUpdateLater").textContent = "Later";
      }
      state.update = null;
    }).catch(function (e) {
      $("updateText").textContent = "The update didn't install: " + e.message;
      $("btnInstallUpdate").disabled = $("btnUpdateNow").disabled = false;
      log("update failed: " + (e.stack || e.message));
    }).then(function () { state.busy = false; $("btnUpdateNow").disabled = false; });
  }

  /**
   * Load the installed files again without restarting Premiere: re-run the host script (it redefines PG), forget
   * the Node modules loaded from the panel's folder, and reload the page. Settings are in localStorage, so they stay.
   */
  function reloadPanel() {
    if (state.busy) { status("Wait for the current job to finish, then reload.", "err"); return; }
    Object.keys(require.cache || {}).forEach(function (k) { if (k.indexOf(state.extRoot) === 0) delete require.cache[k]; });
    if (!inPremiere) { location.reload(); return; }
    var jsx = path.join(state.extRoot, "host", "host.jsx").replace(/\\/g, "/");
    cs.evalScript("$.evalFile(new File(" + JSON.stringify(jsx) + "))", function () { location.reload(); });
  }

  function wireUpdates() {
    $("verInstalled").textContent = VERSION;
    $("updateFolder").value = load("updateFolder", "");
    $("updateGithub").checked = load("updateGithub", true) !== false;
    $("updateFolder").addEventListener("change", function () { store("updateFolder", this.value.trim()); });
    $("updateGithub").addEventListener("change", function () { store("updateGithub", this.checked); });
    $("btnCheckUpdates").addEventListener("click", function () { if (!state.busy) checkUpdates(false); });
    $("btnInstallUpdate").addEventListener("click", installUpdate);
    $("btnUpdateNow").addEventListener("click", installUpdate);
    $("btnReload").addEventListener("click", reloadPanel);
    $("btnReloadBanner").addEventListener("click", reloadPanel);
    $("btnUpdateLater").addEventListener("click", function () {
      if (state.update) store("skipVersion", state.update.version);   // asked again for the next version, or from Check for updates
      $("updateBanner").classList.add("hidden");
    });
  }

  function init() {
    if (!hasNode) { showEpisode("This panel needs Node.js (enabled in its manifest)."); return; }
    state.extRoot = (inPremiere && cs.getExtensionPath()) || path.resolve(__dirname || ".", "..");
    VERSION = require(path.join(state.extRoot, "lib", "version.js")).VERSION;
    $("ver").textContent = "v" + VERSION;
    state.LA = require(path.join(state.extRoot, "lib", "assembly.js"));
    state.E = require(path.join(state.extRoot, "lib", "episode.js"));
    state.U = require(path.join(state.extRoot, "lib", "updater.js"));
    state.LUT = require(path.join(state.extRoot, "lib", "luts.js"));
    state.SC = require(path.join(state.extRoot, "lib", "scaffold.js"));
    state.S = require(path.join(state.extRoot, "engine", "sync.js"));
    $("btnRefresh").addEventListener("click", function () { if (!state.busy) refresh(); });
    $("btnBegin").addEventListener("click", begin);
    $("btnPlace").addEventListener("click", place);
    wireLuts();
    wireSetup();
    wireUpdates();
    refresh();
    checkUpdates(true);
  }

  init();
})();

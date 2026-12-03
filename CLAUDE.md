# PodGrip: notes for Claude Code

PodGrip is a Premiere Pro plugin (planned) that assembles a whole Classical et cetera episode from raw shoot files. The user is David Ward (Memoria Press), who edits the show himself. **Read PROJECT.md first**: it holds the design, the measured anatomy of 38 finished episodes, David's cutting rules, the recording setup, the milestones and the open questions.

## Layout
- PodGrip's own code:
  - `engine/ltc.js`, `bwf.js`, `rtmd.js`, `audiosync.js`, `sync.js`, `xmeml.js`, `xml.js` and `assemble.js` (pure, UMD);
  - `lib/` (Node-only helpers: `episode.js`, and `assembly.js`, which runs "Begin episode assembly" for both the panel and the CLI);
  - `cli/podgrip.js` (`timecode`, `sync`, `assemble`);
  - the Premiere panel: `CSXS/manifest.xml`, `client/` (page and `panel.js`, with Node enabled), `host/host.jsx` (ExtendScript, ES3, tested against a fake Premiere in `tests/host.test.js`), `install/install.ps1`.
- The plugin's steps stay distinct, each with its own module and command:
  - `sync`: the timecode layout, written by `xmeml.js`;
  - `assemble`: the nested multicam chain built on it, `assemble.js`.
- The other `engine/*.js` files, plus `tools/prproj.js` and `tools/analyze_past.js`, are **copied from PodDirector** (`../#poddirector`, https://github.com/memoria-productions/poddirector).
  - Don't edit the copies here. Change them in PodDirector, then run `npm run sync-poddirector`.
  - `engine/PODDIRECTOR.txt` records the source commit.
- Engine files use the UMD wrapper and ES5 style (`var`, `function`), so they also load in a CEP panel. Tools and tests are plain Node.
- `tools/paths.js` holds the default paths on David's PC, each overridable by an environment variable.

## Facts that are easy to get wrong
- **Timecode:**
  - The F6 TC out feeds every camera's mic input, so camera timecode is **LTC on audio channel 1**.
  - Channel 2 is noise: the cameras record **no room sound**, so audio cross-correlation can't sync them.
  - Other shows (The Homeschool Journal) do the opposite: no timecode, but the cameras record the room. Clips with no timecode are matched to the recorder by sound (`engine/audiosync.js`). Against David's own sync that's within 20 ms, and it finds nothing on Classical et cetera's cameras.
  - The camera's own timecode (MP4 tmcd and the M01.XML sidecar) is a free-running clock per body. Never use it.
  - `ltc.CALIBRATE_FRAMES = -1` matches Resolve's stamp.
- **F6 WAVs:**
  - BWF `time_reference` is samples since midnight. Frames = samples / rate × 24000/1001.
  - Splits (`_0001`, `_0002`) are seamless: chain them by length.
  - Takes are `_001`, `_002`…
  - Channel 5 (and 6) is empty on purpose.
- **Episode folders:**
  - They get renamed after projects and XMLs were made. Find files by name within the episode folder, not by stored path.
  - Typos are real in past episodes: `peoject_files`, `classical_et_ceterea_<ep>_25.2.prproj` (eps 230–246).
  - The template is now spelled right: `#global\project_files\premiere_pro\classical_et_cetera_###_25.2.prproj` (David renamed it 2026-11-06). PodGrip names everything after the project file (`lib/assembly.js` `showFromProject`), so new episodes come out `classical_et_cetera_<ep>…`.
  - The show's name leaves out `yyyymmdd` dates: The Homeschool Journal's projects (`20261012_hsj_42_…`, `hsj_20261130_48_…`) give `hsj`. The command line reads it off the episode's own project too (`showFromEpisode`), so old Classical et cetera eps (230–246) come out `classical_et_ceterea_…` there as in the panel.
  - Since ep 247 the folder is `project files` (with a space), not `project_files`.
- **The M: drive** is a network share. Read footage in place and never write to it. The one exception, agreed with David: the panel writes `classical_et_cetera_<ep>_assembly.xml` next to the episode project in `<episode>\project_files\premiere\`. Never write to the template project or to `media\`.
- **The show LUT is chosen, never discovered** (David, 2026-11-30: others will use PodGrip with their own folders, and a guess could be the wrong look). The panel remembers the chosen file per show, per PC. For reference, Classical et cetera keeps its LUTs in `#global\media\generated\color`, Margin Notes in `#global\media\color`.
- **The wide camera** is the 24-70 at its widest (David, 2026-12-02).
  - The lens comes from the Sony sidecar `<Lens modelName>`. The focal length comes from the clip's own per-frame metadata (`engine/rtmd.js`), because the sidecar doesn't have it.
  - A second 24-70 zoomed in is a closeup. A 70-200 is always a closeup.
  - Which body or angle is the wide changes from episode to episode.
- **A camera is its body serial** (from the same metadata). Two bodies can share a name: both `A7S3-3`s are on 70-200s. The sidecar's serial is always 4294967295, so don't use it.
- **Footage can be in camera subfolders** (`footage\cam_1\`…); the folders don't say which camera is the wide.

## Releases (like PodCutter's)
- GitHub: `memoria-productions/podgrip`, public, so the in-panel updater (`lib/updater.js`) can read releases without a login.
- **To release:**
  1. Bump the version in `lib/version.js`, `CSXS/manifest.xml` (both numbers) and `package.json`. `tests/release.test.js` checks they match.
  2. Push to `main`.
  3. `git tag vX.Y.Z` and `git push origin vX.Y.Z`.
- **What CI does** (`.github/workflows/build.yml`):
  - tests every push;
  - on a tag:
    - downloads ffmpeg (`scripts/fetch-vendor.sh`);
    - builds `PodGrip-X.Y.Z-Windows.zip` (`scripts/package-windows.sh`);
    - installs it on Windows and reads LTC with the bundled ffmpeg (`scripts/smoke-test.js`);
    - lets the updater install it (`scripts/update-test.js`);
    - publishes the GitHub release.
- Only tag the commit whose version matches the tag (CI checks). If a tag lands on the wrong commit, delete the GitHub release, then the tag (local and remote), then re-tag.
- `gh` isn't installed on David's PC. Watch CI on GitHub (Actions tab) or through the GitHub API with curl.

## Conventions
- Run `npm test` before committing. Tests use synthetic signals and headers, so no footage is needed.
- Check changes against real episodes with the tools in `tools/`. `compare_edits.js` headline today: 79% agreement with David's camera choice (`PRESET=handoff MOTION=1 MOTION_ONLY=1 QUIET=1`).
- Keep David's source sequences and footage untouched. Build on new sequences, and suggest edits rather than making them.
- Write user-facing text in plain language: David reads the logs and the reports.

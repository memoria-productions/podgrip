# PodGrip

PodGrip assembles a complete **Classical et cetera** episode in Premiere Pro from the shoot day's files:

- timecode sync (no Resolve round trip);
- the camera nests and multicam;
- the camera cut;
- the cold open, intro sting and name cards;
- the channel cards and the outro.

It builds on [PodDirector](https://github.com/memoria-productions/poddirector), which does the camera cutting today.

The design, everything measured from the 38 finished 2026 episodes, the milestones and the open questions are all in **[PROJECT.md](PROJECT.md)**.

## Status

Early. What works today:

- **The PodGrip panel in Premiere** (Window › Extensions › PodGrip).
  - To set up an episode:
    - Copy the media into `media\captured\footage` and `sync_sound`.
    - Copy your template into `<episode>\project_files\premiere\`, rename it (for example `classical_et_cetera_245.prproj`) and open it.
  - **Any show:** everything is named after the show, read off the project file's name: what comes before the episode number. `margin_notes_015_25.2.prproj` gives `margin_notes_015 (Sync)`, `margin_notes_015 (Program)` and `margin_notes_015_assembly.xml`. The panel's top line shows the show it found.
    - **Dates don't count:** `20261012_my_show_42_title.prproj` and `my_show_20261130_48_title.prproj` both give `my_show`. The number may have more or fewer zeros than the folder's (folder `048`, project `my_show_48`).
    - **No show in the project's name** (`20261130_48_title.prproj`): the show's folder is used, the one holding `#global`, with or without a season folder between it and the episode.
    - **The command line** reads the show off the episode's own project in `project_files` (or `project files`), else off the folders, or takes `--show`.
  - **The panel is four numbered steps**, as in PodCutter: **1 Show setup** (the show LUT), **2 Episode** (a checklist: the project in an episode folder, the footage, the F6 audio, each saying what to do when it isn't there yet), **3 Assemble** and **4 Make the multicam**. A step that's done gets a tick and folds to one line; the next one to do is outlined in blue; steps that can't run yet are dimmed. Opening an episode that's already assembled (its PodGrip bin is there) goes straight to step 4. Set up a show, Updates and the Log are under **More** at the bottom.
  - Then press **Begin episode assembly** (step 3). The panel:
    1. renames the template's `###` sequences to the episode number;
    2. reads the timecode and syncs;
    3. writes `classical_et_cetera_<ep>_assembly.xml` next to the project;
    4. imports it, with no dialog, into a **PodGrip** bin: `(Sync)`, `promos (Sync)`, the nests `<ep>_b_cam` / `<ep>_a_cam`, and `classical_et_cetera_<ep> (Program)` with the mics on A1–A4;
    5. the show LUT comes in with it (if ticked in **Show setup**): Lumetri Color on each camera clip in the nests.
  - It then tells you the one step left: make `<ep>_mc` from the nests (Create Multi-Camera Source Sequence, name menu Custom, In Points).
  - **Place multicam** then puts `<ep>_mc` on V1 of the `(Program)` sequence at the start, video only. It locks the audio tracks while placing, removes the multicam's empty audio, and checks the mics on A1–A4 didn't move. From there, copy it into the template's main sequence.
  - **Show LUT:**
    - Choosing the show's LUT is part of setup ([Setting up a new PC](#setting-up-a-new-pc)). PodGrip never goes looking for one, since a guess could be the wrong look. **Choose LUT…** picks the file, wherever it's stored; the panel remembers it for every project of that show, on that PC.
    - Until a LUT is chosen, or if the chosen file has moved, Show setup stays open and says so in red as soon as the project opens. **Begin episode assembly** asks before going on without one.
    - Each camera clip in the nests gets Lumetri Color with Creative › Look set to the LUT and Creative › Saturation to the number given (90 to start; empty gives Lumetri's default, 100).
    - It's written into the assembly XML. Premiere's scripting can't set Lumetri's Look to a LUT file, so there's no button for clips already in a sequence: for those (a promo's adjustment layer, say), copy Lumetri from a camera clip in a nest and paste its attributes.
  - **Install:**
    1. Download `PodGrip-x.y.z-Windows.zip` from the [latest release](https://github.com/memoria-productions/podgrip/releases/latest).
    2. Unzip it and double-click **Install PodGrip.bat**.
    3. Restart Premiere.

    After that, the panel offers new releases itself. To install from the source code instead:
    ```
    powershell -ExecutionPolicy Bypass -File install\install.ps1
    ```
    That copy uses PodCutter's ffmpeg unless you run `scripts/fetch-vendor.sh` first.

- **`podgrip timecode <file|episode folder>`** prints the timecode of every camera clip and F6 WAV. Cameras are read from the LTC the F6 feeds into their audio; WAVs from their BWF header. It matches Resolve's timecode on 120 of 125 camera clips and all 112 WAVs from 2026.
- **`podgrip sync <episode folder> [--out file.xml] [--gap seconds]`** does what the Resolve round trip does today:
  - It lays the cameras and the F6 audio out by timecode and writes an FCP7 XML sequence, `classical_et_cetera_<ep> (Sync)`, to import into Premiere.
  - The default output is `Documents\PodGrip\sync\`.
  - Layout:
    - the wide on V1, then the other cameras (the dolly, or the closeups);
    - F6 channels 1–5 on A1–A5, all linked;
    - F6 splits joined end to end, and later takes after the first with a 2 s gap.
  - **Clips with no timecode** are matched to the recorder by their sound. This is for shows whose cameras record the room instead of timecode.
    - It needs about 10 s to read the recorder's audio, then about 3 s per clip.
    - On The Homeschool Journal it lands within 20 ms of David's own sync.
    - `--no-sound` skips it.
  - Anything it still couldn't sync goes at the end with a "Not synced" marker.
  - **Which camera is the wide:** the 24-70 at its widest focal length.
    - PodGrip reads the lens from the Sony sidecar, and the focal length and the body's serial number from the clip itself.
    - A second camera on a 24-70 but zoomed in is a closeup, and a 70-200 is always a closeup.
    - Two bodies with the same name (two `A7S3-3`s) stay apart by serial number.
    - Footage can sit in `footage\` or in one folder per camera (`footage\cam_1\`, `cam_2\`…).
    - `podgrip timecode` prints each clip's lens, focal length and body.
  - It prints what went where and anything odd.
  - Over the 37 episodes with a Resolve export, it puts 145 clips exactly where Resolve did. The 7 that differ are the hand nudges and snapping slips described in PROJECT.md.
  - Checked in Premiere 2025 on ep 243: in sync, and each mic on its own track.
- **`podgrip assemble <episode folder>`**: the same assembly XML as the panel's, for the command line (in `Documents\PodGrip\assemble\`).
- **Research tools** that check the engine against David's finished edits (see below).

Next: the panel making `<ep>_mc` too, then placing the program, graphics and outro in the template's main sequence (PROJECT.md milestones 3–5).

## Layout

| Path | What's there |
|---|---|
| `engine/ltc.js` | LTC decoder: camera timecode from its audio channel. |
| `engine/bwf.js` | Zoom F6 broadcast WAV header: timecode, length, split files. |
| `engine/sync.js` | Timecode sync planner: takes, splits, camera tracks, the wide first. |
| `engine/xmeml.js` | FCP7 XML writer for the synced sequence. |
| `engine/audiosync.js` | Sync by sound: places a camera clip with no timecode by matching its sound to the recorder's. |
| `engine/rtmd.js` | Sony per-frame metadata from the clip itself: focal length, focus, f-number, body serial. |
| `engine/xml.js` | A small XML reader (FCP7 XML, Sony sidecars). |
| `engine/assemble.js` | The assembly XML: synced sequences, camera nests, the program sequence. |
| `lib/episode.js` | Reads an episode folder: clips, sidecars, timecode (Node). |
| `lib/assembly.js` | "Begin episode assembly": finds the episode, syncs, writes the XML. Shared by the panel and the CLI. |
| `CSXS/`, `client/`, `host/host.jsx` | The Premiere panel: manifest, page and controller, and the ExtendScript that renames, imports, places the multicam and applies the LUT. |
| `lib/scaffold.js` | Set up a show: makes a new show's folders the way PodGrip expects them. Shared by the panel and `podgrip init`. |
| `lib/luts.js` | The show LUT: whether the chosen file is there, the LUTs beside it, the saturation. |
| `install/` | The installer (`install.ps1`, plus `Install PodGrip.bat` / `Uninstall PodGrip.bat`), into `%APPDATA%\Adobe\CEP\extensions\PodGrip`. |
| `lib/version.js`, `lib/updater.js` | The version, and the in-panel updater (GitHub releases of `memoria-productions/podgrip`, or an update folder). |
| `scripts/`, `.github/workflows/build.yml` | Packaging and CI: `fetch-vendor.sh` (ffmpeg), `package-windows.sh`, Windows smoke and update tests, releases on `v*` tags. |
| `engine/analyzer.js`, `director.js`, `motion.js`, `framing.js`, `transcript.js`, `transcriber.js`, `keys.js` | **Copied from PodDirector.** Don't edit them here; change them in PodDirector, then run `npm run sync-poddirector`. `engine/PODDIRECTOR.txt` records which version they came from. |
| `cli/podgrip.js` | The command line. |
| `tools/` | Research and checking tools. |
| `tests/` | `npm test`. |

### Research tools

Paths default to David's machine (`tools/paths.js`). Override any of them with an environment variable.

| Command | What it does |
|---|---|
| `node tools/sync_check.js [--ep 243]` | Our timecode readings against every Resolve export in the season folder. |
| `node tools/sync_compare.js [--ep 243]` | `podgrip sync`'s layout against every Resolve export: clip positions within each take. |
| `node tools/prproj.js <folder> --out <dir>` | Reads finished Premiere projects: sequences, multicam angles per piece, graphics. (PodDirector) |
| `node tools/analyze_past.js --projects <folder> --out <dir> --ffmpeg <exe>` | Batch dolly-motion analysis of past episodes. Resumable. (PodDirector) |
| `node tools/compare_edits.js [ep …]` | Replays the cutting engine on past episodes and compares it with David's cut. Set `PRESET=handoff MOTION=1 QUIET=1` for the headline numbers. |
| `node tools/survey_assets.js` | What goes into a finished episode besides the multicam, and where each asset sits. |

## Setting up a new show

If your show doesn't have folders yet, PodGrip can make them, so everything is where it looks. In the panel, open **More › Set up a show**; on the command line, use `podgrip init`. Both make the same thing:

```
<parent>\<show>\
  #global\
    project_files\premiere\<show>_###.prproj      a copy of your template project, if you give one
    media\color\                                  an empty folder for your LUTs
  <season>\
    <yyyymmdd>_<ep>_<slug>\                       the first episode, if you want one
      media\captured\footage\                     camera clips go here
      media\captured\sync_sound\                  audio recorder WAVs go here
      project_files\premiere\<show>_<ep>.prproj   a copy of the template, to start the episode
```

- **Show name:** lower case letters and digits joined by `_`, like `my_show`. PodGrip names every sequence and file after it.
- **Season:** any folder name; empty means this year.
- **Episode:** a number, the recording date as `yyyymmdd` (empty means today) and an optional title.
  - **How many digits** (`01`, `001` or `0001`): by default PodGrip counts them in the show's own episode folders, so a show that writes `20261130_48_balance` gets `49` next. A new show gets 3 digits. Choose 2, 3 or 4 under **Episode numbers** (`--digits` on the command line) to set it yourself.
  - **The number:** empty means the next one after the show's episodes (`1` for a new show). A number that's already used is refused.
  - Opening an episode, PodGrip reads 2, 3 or 4 digits in its folder's name, as written.
- **Template project:** optional. Without one, only folders are made. Save your show's Premiere project as `#global\project_files\premiere\<show>_###.prproj` yourself. Put `###` where the episode number goes in its sequence names (`<show>_###`); Begin episode assembly renames them for each episode.

**What it never does:**
- **It never makes anything before you've seen the list and said yes.** In the panel, Show what it makes lists it, and Make it asks. On the command line it only prints the list until you add `--yes`.
- **It never changes a show folder that's already there.** It stops and asks. With your OK (`--existing-ok`) it adds only what's missing and never overwrites, moves or deletes anything.
- **It never writes onto a network location** (a `\\server\share` path or a mapped network drive) without your OK (`--network-ok`).
- **It never changes your template.** It only copies it.
- **It never chooses a LUT.** Put yours in `#global\media\color` (or anywhere every editing PC reaches), then press **Choose LUT…** (see below).

For example, first to see the list, then to make it:

```
podgrip init D:\shows --show my_show --template D:\starter.prproj --slug pilot
podgrip init D:\shows --show my_show --template D:\starter.prproj --slug pilot --yes
```

Then open the episode's project in Premiere, copy the footage and audio into `media\captured\`, and set up the PC as below.

## Setting up a new PC

Do this once per PC, and once per show, before the first episode. PodGrip never goes looking for a LUT on its own: you choose it, so the cameras always get the look you meant.

1. **Install PodGrip** (see Install above) and restart Premiere.
2. **Know where your show's LUT is.** Any folder works, as long as every PC that edits the show reaches it at the same path. Premiere saves the LUT's full path in the project, so a LUT on a drive another editor has mapped to a different letter goes missing for them.
3. **Open one episode project of the show** (any episode). The panel's top line shows the show PodGrip read off the project file's name, for example `margin notes · 015`.
4. **Choose the show LUT.** Until you do, step 1, Show setup, says in red "Setup: choose the LUT for …".
   1. Press **Choose LUT…**.
   2. Pick the LUT file (`.cube`, `.3dl`, `.look` or `.itx`).

   Show setup then shows its name and "From" its folder. PodGrip remembers it for every project of that show on this PC. Another show (another project file name) gets its own choice.
5. **Check the Creative saturation.** It starts at 90. Empty gives Lumetri's default, 100.
6. **Then press Begin episode assembly.**
   - If the show still has no LUT, or the chosen file has moved, Begin asks before going on without one.
   - The menu next to the LUT switches to another LUT in the same folder.

**At Memoria Press:** M: is `\Diskstation-3\Marketing` on every editing PC. The show LUT is `2024_slog3_set_custom.cube`:

| Show | Where its LUT is |
|---|---|
| Classical et cetera | `M:\@PRODUCTION\memoria_press\video\#serial\classical_et_cetera\#global\media\generated\color\` |
| Margin Notes | `M:\@PRODUCTION\memoria_press\video\#serial\margin_notes\#global\media\color\` |

## Requirements

- Node 18 or later.
- ffmpeg: PodCutter's bundled copy (PodDirector's, before the rename) is used by default.
- exiftool, only for identifying cameras by aperture.

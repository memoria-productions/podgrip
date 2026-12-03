# The Homeschool Journal: what PodGrip needs to work there

Read-only survey of `M:\@PRODUCTION\memoria_press\video\#serial\the_homeschool_journal` (2026-12-02), eps 41–48. Nothing on M: was changed: the projects were read from copies, and the footage only through ffmpeg.

## How the show is laid out

```
the_homeschool_journal\
  #global\media\{captured\sound, generated\mograph, generated\plate, project files\..., sourced\music}
  <yyyymmdd>_<ep>_<slug>\            no season folder; <ep> is 2 digits (41–48)
    media\captured\footage\cam_1\     Sony A7S III, <yyyymmdd>_A7S3-3_<nnnn>.MP4 + M01.XML   70-200 (a single)
    media\captured\footage\cam_2\     <yyyymmdd>_A7S3_1_<nnnn>.MP4                           24-70 (the wide)
    media\captured\footage\cam_3\     <yyyymmdd>_A7S3-3_<nnnn>.MP4                           70-200 (the other single)
    media\captured\sync_sound\        Zoom F6, <yymmdd>_<take>.WAV, 2 channels (Tr1, Tr2: the two hosts)
    media\captured\stills\            (ep 47) .ARW photos
    media\generated\plate\            reel and screenshot stills
    project_files\premiere\           the episode project (ep 41: project_files\ directly)
    drafts\ (ep 46: draft\)           exports
```

Project file names have changed over time:
- eps 41–46: `<yyyymmdd>_hsj_<ep>_<slug>.prproj`;
- eps 47–48: `hsj_<yyyymmdd>_<ep>_<slug>.prproj`.

There is **no template project** with `###`. Each episode starts from a copy of the one before: ep 48's project still lists ep 47's graphics.

## How an episode is built (read from the eps 46 and 48 projects)

| Sequence | Contents |
|---|---|
| `hsj_<date>_<ep>_<slug>` | The sync: V1 cam_1, V2 cam_2, V3 cam_3, one clip each; A1 and A2 the episode WAV (one host per track). |
| `…_mc_edit Nested Sequence` | The three cameras only, at the same offsets. It is the multicam source: angle 1 cam_1, 2 cam_2 (wide), 3 cam_3. |
| `…_mc_edit` | The edit. V1 the multicam; V2 black video; V3 title and lower thirds; A1–A2 mics; A3 title audio; A4 music bed; outro graphic at the end. |
| `…_promo_<host>`, `… Reel 1–3` | Promos and reels (later). |

Compared with Classical et cetera:
- **Multicam:** one multicam, made straight from the cameras. There's no pair of `a_cam`/`b_cam` nests.
- **Track order:** cameras go in folder order, not wide first.
- **Audio:** two mics instead of four.
- **Style:** the cut stays on the wide far more: 54–84% of the time (eps 42–48), at 0.8–3.4 cuts a minute.
- **Lumetri:** used on the cameras, but **no LUT file is referenced** in any episode.

## The finding that matters most: there's no timecode, but the cameras have room sound

- **Camera audio:** no LTC on any camera, in eps 41, 46 and 48. Their audio is room sound: speech-like, about −27 to −40 dB RMS.
- **F6 timecode:** not time of day. It reads 00:10–00:16 at the start of afternoon shoots, so it can't be matched to anything else.
- **What works:** audio cross-correlation, which can't be used on Classical et cetera, works here. A scratch test matched each camera's audio against the F6 WAV and was compared with the offsets in the finished projects:

| Episode | Camera | Editor's offset | Found by audio | Difference |
|---|---|---|---|---|
| 48 | cam_1 | 1.543 s | 1.536 s | 7 ms |
| 48 | cam_2 | 8.675 s | 8.654 s | 21 ms |
| 48 | cam_3 | 4.129 s | 4.103 s | 26 ms |
| 46 | cam_1 | 6.214 s | 6.176 s | 38 ms |
| 46 | cam_2 | 4.379 s | 4.358 s | 21 ms |
| 46 | cam_3 | 1.000 s | 0.968 s | 32 ms |

- **Accuracy:** every result is within one frame (42 ms), and each took 1–5 s, reading only a minute of each camera from the network.
- **One false match:** ep 48 cam_1, using its first minute, landed at 51 s. Using a later minute gave the right answer. So the real version should test several windows and only accept an offset they agree on.

## What blocks PodGrip today, and what to change

1. ~~**Episode numbers have 2 digits.**~~ **Done (2026-12-02).** folderInfo now reads 2–4 digits as written, and all eight episodes (41–48) are found, including ep 41's project in `project_files\` directly. David (2026-12-02): this show should use 3 digits like the rest of the serialized shows; he'll take it up with its editor.
2. ~~**Footage is in `cam_1`, `cam_2`, `cam_3`.**~~ **Done (2026-12-02).** listMedia reads one level of subfolders of `footage\`.
3. ~~**Two cameras share a body name and lens.**~~ **Done (2026-12-02).**
   - **Telling the bodies apart:** the clip's own per-frame metadata (`engine/rtmd.js`) has the real body serial. The two `A7S3-3`s are 3412910 and 3429263, and the `A7S3_1` is 3418267. They swap folders between episodes: in ep 41, cam_1 is 3429263; in eps 46 and 48 it's 3412910. So the serial is the camera, then the folder.
   - **The wide:** the 24-70 at its widest (David, 2026-12-02), using the focal length from the same metadata. If two cameras are on a 24-70, the one zoomed in is a closeup. A 70-200 is always a closeup. The wide goes on V1 even when it couldn't be synced.
   - **What it reads:**

     | Episode | 24-70 (the wide) | 70-200s (closeups) |
     |---|---|---|
     | 48 | 52.7 mm | 78–79 mm |
     | 46 | 53.1 mm | 79–89 mm |
     | 41 | 61.6 mm | 86–113 mm |

     Classical et cetera eps 243 and 246 keep the same wide as before: the 24-70 at 49.9 mm, with the 70-200 at 100–153 mm.
   - **Ep 41 has LTC on cam_1 and cam_3** (00:10:21–00:10:22, matching the F6's 00:10:23), but not on cam_2. The later episodes have none.
4. ~~**No LTC.**~~ **Done (2026-12-02): sync by sound** (`engine/audiosync.js`). It runs for every camera clip with no timecode, in Begin episode assembly and in `podgrip sync`/`assemble`.
   - **How it matches:**
     - It reads the recorder's takes once, at 4 kHz.
     - For each clip it takes 3 windows of 20 s (2 for a medium clip, 1 for a short one).
     - Each window is matched in two steps: first by loudness against each whole take, then the sound itself around the best 5 places.
     - A clip is placed when 2 windows agree within 50 ms. A clip with a single window needs a very clear match.
   - **Against David's sync** (take seconds at the clip's first frame):

     | Episode | Camera | David | By sound | Difference |
     |---|---|---|---|---|
     | 48 | cam_1 | −1.543 | −1.536 | 7 ms |
     | 48 | cam_2 | −8.675 | −8.656 | 19 ms |
     | 48 | cam_3 | −4.129 | −4.111 | 18 ms |
     | 46 | cam_1 | −6.214 | −6.207 | 7 ms |
     | 46 | cam_2 | −4.379 | −4.372 | 7 ms |
     | 46 | cam_3 | −1.000 | −0.994 | 6 ms |

     Rounded to frames, the sync XML puts them 0–8 ms from David.
   - **Promo clips:** every short clip in eps 46 and 48 also matched a promo take.
   - **Time:** ep 48 takes 24 s and ep 46 41 s, reading from M:.
   - **Scores:** true matches score 12–44. Sound that doesn't match scores 4–7.5, below the cutoff of 8.
   - **No false matches:** Classical et cetera ep 246's cameras (timecode, no room sound) found none, and they keep their timecode.
   - **Ep 41 is mixed:**
     - cam_2 (the wide) is placed by sound.
     - cam_1 and cam_3 are placed by their timecode. Their audio is timecode plus a silent channel, with no room sound.
     - In David's ep 41 multicam, those two sit 3 frames apart from where their timecode puts them, and the wide sits between them. Worth a look if mixed shoots come back.
5. ~~**Show name.**~~ **Done (2026-12-02).**
   - **Before:** the project names gave `hsj_20261130` (eps 47–48) or `20261012_hsj` (eps 42–46), and the command line read `#serial` from the folders.
   - **Now:**
     - `yyyymmdd` dates are left out of the show's name, so every episode (41–48) gives `hsj`, matching David's own sequence names. `podgrip sync` on ep 48 names it `hsj_48 (Sync)`.
     - The episode number may have more or fewer zeros than the folder's, so a folder renamed to `048` still finds `hsj_…_48_…`.
     - The command line reads the show off the episode's own project, like the panel.
     - With no project, the show's folder is the one holding `#global`: `the_homeschool_journal` here, with no season level.
6. **No template.** Begin episode assembly already handles "no ### sequences". What doesn't fit:
   - the XML is built for the template ("<show>_<ep> (Program)");
   - Place multicam looks for that sequence.

   This show needs its own recipe:
   - a sync sequence with every camera and the mics;
   - one nest of the cameras, which becomes the multicam;
   - the multicam placed in a new `…_mc_edit` sequence.
7. **The assembly recipe should be per show**, remembered like the LUT. Two recipes cover both shows:
   - **"two nests"**: Classical et cetera, the wide on V1;
   - **"one multicam"**: this show, cameras in folder order, mics on A1–A2.
8. **LUT.** None is used, so "no LUT for this show" should be a choice that stops the red Setup message and doesn't ask at Begin.
9. **Promo takes.** Several WAVs per shoot; the long one is the episode. sync.split already separates the promo takes, and ignores another day's WAVs (ep 41 has `261001_*`).
10. **Set up a show** (lib/scaffold.js):
    - **Digits: done (2026-12-02).** It counts the digits in the show's own episode folders, or you choose 2, 3 or 4. On this show it reads 2 digits and offers ep 49.
    - **Season folder: still to do.** It assumes one; it should be optional for this layout.

## Questions for David

- Should PodGrip name things `hsj_<date>_<ep>_<slug>` like the current projects, or `hsj_<ep>`?
- Is there a show LUT, or is the Lumetri on the cameras set by hand each time?
- Is the ep 48 layout (V1 cam_1, V2 cam_2, V3 cam_3; A1–A2 mics) the one to copy?
- Should PodGrip also put the graphics on: title, lower thirds, music bed, outro? They change by season (e.g. the holiday versions).
- Is it OK to make a template (`hsj_###.prproj`) for this show, or should it keep copying the previous episode?

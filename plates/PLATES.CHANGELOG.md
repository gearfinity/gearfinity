# Gearfinity print plates: changelog

## 1.6 · 1 Dec 2026
- stage-grey-2st_v2 (Justin, 1 Dec 22:41: test small round rafts under each sleeve bearing with the pin raft settings). Each of the 9 PGSB62 is lifted 0.8 mm onto a 0.6 mm round raft 11.4 mm across (2 mm margin), 0.20 mm gap, 0.1 mm layers 0.5 to 1.2 mm; every raft clears the other parts by at least 2.18 mm. Sliced with positions kept: 8 h 5 min, 87.2 g (v1 7 h 55 min, 86.5 g), fits the bed. Built by tools/sleeve_bearing_rafts.py. Takes over from v1 in the app once the v1 print running now finishes.

## 1.5 · 1 Dec 2026
- stage-blue-2st_v4 replaces v3. Both cores on the v3 print (1 Dec) came out with a plain round hole instead of the triangle drive hole (Justin, 1 Dec 10:25, photo). Cause: the PGC5MT mesh held a stray old sun gear (23.0 mm, round bore) on top of the tight sun (23.23 mm, triangle) plus a stray partial planet; the slicer merged them and filled the triangle. v4 removes both stray bodies; layout, settings, time and grams otherwise unchanged (11 h 36 min, 113.8 g).
- The same clean PGC5MT replaces the copy in _all_parts and in all 7 dist module folders and their print zips. PGC5OT checked: one sun, triangle present.

## 1.4 · 30 Nov 2026
- Raft test results in (Justin, 30 Nov 22:17 and 22:26) and the standard approved (22:29, "yes"): 0.6 mm raft, 0.20 mm gap, 0.1 mm layers from 0.5 to 1.2 mm, for pins and roller bearings. Settings record rows now proven; bearings without fine layers (B4) recorded as one good print to repeat.
- New versions: stage-blue-2st_v3, crank-blue-kit_v3, fan-blue-kit_v3 (pin gap 0.175 to 0.20 mm; fan bearing raft band 0.4–0.9 to 0.5–1.2 mm) and stage-blue-3st_v4 (its 20 short and 10 long pins now on two raft blocks, as the standard covers every pin). Re-sliced; G-code on OctoPrint, app plates renamed with new times and grams.

## 1.3 · 29 Nov 2026
- Four draft Omnibox plates added (Justin, 29 Nov 16:50: make the omnibox product ready): omnibox-grey-frame_v1, omnibox-grey-caps_v1, omnibox-blue-gears_v1, omnibox-blue-shafts_v1, with a table in "The plates".

## 1.2 · 29 Nov 2026
- Justin set the standard print profile: 0.28 mm SUPERDRAFT at 5% infill, shafts and load-bearing parts excepted (29 Nov, 11:18). Five plates moved to it as new versions: crank-grey-1st_v3, fan-grey-1st_v2, fan-grey-3st_v2, bracket-grey-hpb3-gc3_v2, stage-blue-3st_v3. Per-object 100% shaft infill kept. Re-sliced; times and grams in the settings record.
- "Print profiles" section now states the one profile instead of the mix found on the plates.

## 1.1 · 29 Nov 2026
- Naming pattern approved by Justin ("names ok", 29 Nov 10:01). All 14 production plates renamed and copied into this folder; every object inside a plate is named by its catalogue ID, merged objects and raft blocks by their contents. Geometry and settings unchanged.
- Plate table uses the new names. "What I need from you" no longer asks for the naming approval and points to this folder.
- Inventory app section describes what is built: the Print next page and Start print.

## 1.0 · 29 Nov 2026
- First version. Plate list, changes made in this round (tight cores, 0.175 mm pin raft gap, 0.5–1.0 mm fine band on every rafted pin block, spindle and output-shaft swaps, 100% shaft infill), slice comparison, settings record, proposed naming pattern, standards, upkeep plan and inventory-app plan.
- Raft gap set to 0.175 mm from the pin-1-1 raft test and recorded as untested: Justin wasn't sure which gap printed best (29 Nov, 23:46).

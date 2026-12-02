# Gearfinity print plates

Version 1.6 · 1 Dec 2026 · changes are logged in PLATES.CHANGELOG.md

This covers Justin's PrusaSlicer plates for the Elegoo Neptune 3 Pro: what each plate prints, what changed in this round, the naming pattern, standards for new plates, and how plates connect to the inventory app.

## What I need from you

1. **Print-test stage-blue-2st_v4.** It replaces v3, whose two cores printed without the triangle drive hole. Check both sun gears have the triangle, or tell me what printed wrong.
2. **Nothing to decide on rafts.** The raft test settled them (results in RAFT_TEST.md): 0.6 mm raft, 0.20 mm gap, fine 0.1 mm layers. Every blue plate now uses that.
3. **Judge the sleeve-bearing rafts on stage-grey-2st_v2.** Each PGSB62 sits on an 11.4 mm round raft with the pin settings. After the first print, say whether they came off clean and kept a good bottom.

## The plates

Production plates. All use the Neptune 3 Pro printer profile; the print settings differ by plate (see the settings record).

| Plate | Colour | Prints (catalogue IDs) | This round |
|---|---|---|---|
| stage-blue-2st_v4 | blue | 2× PGC5MT, 4× DS5O, 2× PT, raft block of 35× PS56 + 10× PL71 | clean PGC5MT cores (triangle drive hole) |
| stage-blue-3st_v4 | blue | 1× PGC5OT, 2× DS5O, 1× PT, raft block of 20× PS54, raft block of 10× PL71 | pins on rafts |
| stage-grey-2st_v2 | grey | 2× PCB5, 2× PCT5, 4× PSC, 9× PGSB62, each sleeve bearing on its own round raft | test: sleeve bearings rafted with the pin settings |
| crank-blue-kit_v3 | blue | PT, 2× H, 2× CSP, CA2, 2× crank handle grip, 2× CS5, 2× DS5OL, DS5ILT, raft block of 65× PS54 + 6× PL71 | raft gap 0.20 mm |
| crank-grey-1st_v3 | grey | CA2, 2× CSP, 2× crank handle grip, 2× CP, GC1, HP1, 2× CSS | updated |
| crank-grey-2st_v2 | grey | CA2, 2× CSP, 2× crank handle grip, 2× CP, GC2, HP2, 2× CSS | updated |
| crank-grey-3st_v2 | grey | CA2, 2× CSP, 2× crank handle grip, 2× CP, 2× GC3, HP3, 2× CSS | updated |
| fan-blue-kit_v3 | blue | PT, 2× H, crank handle grip, CSP, CS5, DS5OL, CA1, FP5CC, DS5I, raft block of 65× PS54 + 6× PL71, 3 rafted roller bearings | raft gap 0.20 mm, bearing fine layers 0.5–1.2 mm |
| fan-grey-1st_v2 | grey | CP, GC1, HP1, FC, FF, CSS | no change needed |
| fan-grey-2st_v1 | grey | CP, GC2, HP2, FC, FF, CSS | no change needed |
| fan-grey-3st_v2 | grey | CP, 1× GC3, HP3, FC, FF, CSS | no change needed |
| bracket-grey-hpb3-gc3_v2 | grey | GC3 (the second half), HPB3 | no change needed |
| bracket-grey-hpb2_v1 | grey | 2× HPB2 | no change needed |
| bracket-grey-hpb1_v1 | grey | 2× HPB1 | no change needed |

Test and older files are left as they are: pin-1-1_raft_test, the roller_bearing_raft_test files, test-tolerances-1, the _testing_core_sizes plate, the davincibomb core, and the no_pins / pins_only variants.

### Omnibox (draft plates)

| Plate | Colour | Prints | Settings | Time · filament |
|---|---|---|---|---|
| omnibox-grey-frame_v1 | grey | BCF, 4× BGS15, 2× BGS20, 4× BSP15, 2× BSP20, CSSB | 0.28 mm, 5%, supports on | 19 h 8 min · 152 g |
| omnibox-grey-caps_v1 | grey | 2× BCC (edge to edge on the bed) | 0.28 mm, 5% | 5 h 14 min · 63 g |
| omnibox-blue-gears_v1 | blue | 2× BG20D, 4× BG15D, 2× HG | 0.2 mm, 3 walls, 5% | 13 h 14 min · 100 g |
| omnibox-blue-shafts_v1 | blue | 4× BDS15, BDS20, DS5B, CS5B | 0.2 mm, 100% | 3 h 2 min · 29 g |

Sliced from fresh SolidWorks part exports. The crank handles, crank plates, CS5, CSS and the planetary stage come from the existing crank and stage plates.

## What changed in this round

- **Cores:** both planetary blue plates now use the tight cores: PGC5MT on the 2-stage plate and PGC5OT on the 3-stage plate. Each core sits in the same spot and the same orientation as your original.
- **Pin raft blocks:** every pin on a blue plate now sits on a raft at the raft-test standard: 0.6 mm raft, 0.20 mm air gap, and 0.1 mm layers from 0.5 to 1.2 mm. That includes the 3-stage blue plate, whose pins used to print loose, and the fan blue plate's roller bearing rafts.
- **Changed parts swapped for current files:** the crank spindle (CSP) on every crank and fan plate, and the output drive shafts (DS5O, DS5OL). Each one differed from the catalogue file by a fraction of a percent in volume.
- **100% infill** added to every shaft that was missing it: the crank shafts (CS5), DS5OL and DS5I on the crank and fan blue plates. The DS5ILT on the crank blue plate was set to 5% and is now 100%.
- **Everything else** on the plates already matched the catalogue exactly, so I left it alone. The one exception is the crank handle grips: I couldn't compare them because the catalogue grip file is broken (see the last section), so they stay as they were.

Slice comparison, original vs updated:

| Plate | Original | Updated |
|---|---|---|
| 2-stage blue (planetary_stabe_assembly_blues_2_rafted) | 11h 16m, 111.9 g | 11h 36m, 113.7 g |
| 3-stage blue (planetary_stabe_assembly_blues_3) | 7h 22m, 54.4 g | 6h 9m, 58.9 g (0.28 mm profile, pins on rafts) |
| crank blue (crank_assembly_blues_rafted) | 9h 27m, 85.2 g | 10h 28m, 94.3 g |
| fan blue (fan_assembly_blues) | 9h 57m, 88.7 g | 10h 39m, 95.4 g |
| crank grey 1 | 15h 45m, 132.8 g | 15h 44m, 132.8 g |
| crank grey 2 | 11h 57m, 128.9 g | 11h 57m, 128.8 g |
| crank grey 3 | 14h 54m, 158.0 g | 14h 53m, 158.0 g |

The crank and fan blue plates take longer because their shafts are now solid. On the 2-stage plate, the extra time comes from the thin 0.1 mm layers on the pin raft.

PrusaSlicer shows an "empty layer" warning on each rafted pin block. The air gap between raft and pins causes it, and the original plates show it too. It doesn't stop the print.

## Settings record

Every choice the plates depend on, where it came from, and what to change if a print goes wrong. **Status** says how sure we are: *proven* means it has printed well on your printer, *carried over* means it was already on your plates and I kept it, *untested* means nobody has printed it yet.

### Pin raft block

| Setting | Value | Where it came from | Status | If a print goes wrong |
|---|---|---|---|---|
| Raft thickness | 0.6 mm (a solid box under the pins) | raft test 30 Nov: 0.6 and 0.8 mm printed the same (P5, P6) | **proven** | Raft curls or breaks when you remove it: make it 0.8 mm |
| Raft-to-part air gap | **0.20 mm**, pins and roller bearings | raft test 30 Nov: 0.15–0.20 mm good (P1–P3, B1, B2), 0.20 mm came off most gently (B2); 0.25 mm rough or stringy (P4, B3) | **proven** | Parts weld to the raft: 0.20 mm is the top of the good range, so check the fine layers first. Rough bottoms: 0.175 mm |
| Fine layer band | 0.5–1.2 mm printed at 0.1 mm layers | raft test 30 Nov: every pin raft without it failed (P7, P8) | **proven** for pins | Bottoms of pins rough: widen the band to 0.4–1.3 mm |
| Bearings without fine layers | 0.20 mm gap, no fine band | raft test 30 Nov: B4 was the cleanest bearing, one sample | **untested** (one good print) | Try it on the next plate with bearings; make it the bearing standard if it prints clean twice |
| Earlier gaps | 0.15 mm on the original production plates; 0.175 mm on the 29 Nov versions; 0.275 mm in the July PS54/PS56 rafted-pin files | the files themselves | history | — |
| Pins on the block | modern PS54 / PS56 / PL71 shapes, unchanged | checked against the catalogue: exact match | proven | — |
| "Empty layer" warning in PrusaSlicer | expected, caused by the air gap | the original plates show it too | carried over | Ignore it |

### Shafts and cores

| Setting | Value | Where it came from | Status | If a print goes wrong |
|---|---|---|---|---|
| Shaft infill (DS5O, DS5OL, DS5IL(T), DS5I, CS5) | 100% | parts catalogue printing notes, your request | carried over on most plates; **new** on crank blue and fan blue | A shaft cracks or twists: already at the maximum, so look at layer height or orientation. Plate takes too long: try 50% on one test plate first |
| Gear cores | tight: PGC5MT (2-stage), PGC5OT (3-stage) | your decision 28 Nov, "tight cores by default" | **untested** on these plates | Gears bind: switch the plate back to PGC5M / PGC5O |
| Core orientation | the same as your original plates (3-stage core small face down) | your original plates | carried over | — |

### Print profile

Every plate uses **0.28 mm SUPERDRAFT at 5% infill**. Shafts and other load-bearing parts get 100% infill per object in the plate file (see the shaft row above). This is your standard: "for most prints I will be going with the 0.28mm SUPERDRAFT setting and 5% infill (exceptions for drive/crank shafts or other load bearing parts)", 29 Nov 2026.

All plates: Neptune 3 Pro, 0.4 mm nozzle, Generic PLA @ELEGOO at 205 °C, bed 60 °C, 0.2 mm first layer, 2 perimeters, grid infill, no supports, no brim, 1 skirt.

Five plates moved to this profile from 0.20 mm and/or 20% infill, sliced before and after:

| Plate | Was | Now |
|---|---|---|
| crank-grey-1st_v3 | 0.20 mm, 20%: 15h 44m, 132.8 g | 10h 06m, 112.0 g |
| fan-grey-1st_v2 | 0.20 mm, 20%: 24h 13m, 200.1 g | 15h 27m, 164.9 g |
| fan-grey-3st_v2 | 0.28 mm, 20%: 20h 27m, 221.9 g | 17h 10m, 183.4 g |
| bracket-grey-hpb3-gc3_v2 | 0.20 mm, 20%: 7h 33m, 52.4 g | 4h 52m, 44.4 g |
| stage-blue-3st_v3 | 0.20 mm, 5%: 7h 22m, 54.5 g | 5h 30m, 54.0 g |

Status: **untested** at 0.28 mm for these five. If a part on them prints weak or rough (the PGC5OT core on stage-blue-3st is the one to watch), move that plate back to 0.20 mm.

### How to change a setting

Tell me the new value and why. I update the plates, re-slice them, bump their version, and add a line here and in the changelog with the date and the print result that prompted it. That way every value in this record can be traced back to a print.

## Naming pattern

`<module>-<colour>-<set>_v<version>.3mf`

- **module:** `stage`, `crank`, `fan` or `bracket`
- **colour:** `blue` or `grey`, the filament the plate is printed in
- **set:** what makes this plate different from its siblings, for example `2st`, `3st`, `pins`, `hpb1`
- **version:** goes up by one every time the plate changes

| Old name | Name |
|---|---|
| planetary_stabe_assembly_blues_2_rafted | stage-blue-2st_v2 |
| planetary_stabe_assembly_blues_3 | stage-blue-3st_v2 |
| planetary_stabe_assembly_grays_2 | stage-grey-2st_v1 |
| crank_assembly_blues_rafted | crank-blue-kit_v2 |
| crank_assembly_grays_1 / 2 / 3 | crank-grey-1st_v2 / 2st_v2 / 3st_v2 |
| fan_assembly_blues | fan-blue-kit_v2 |
| fan_assembly_grays_1 / 2 / 3 | fan-grey-1st_v1 / 2st_v1 / 3st_v1 |
| fan_module_bracket+gear_cover | bracket-grey-hpb3-gc3_v1 |
| handle_plate_bracket-1 / -2 | bracket-grey-hpb2_v1 / hpb1_v1 |

Inside each plate, every object is named by its catalogue ID (`PGC5MT`, `CSP`, `DS5O`) rather than the old file name, so the plate itself shows what it prints. Merged objects and pin raft blocks are named by their contents, for example `pin raft block - 35x PS56 + 10x PL71`.

## Standards for new plates

1. **Current catalogue files only.** Every part comes from `_all_parts` at its current revision. No copies of old exports.
2. **One colour per plate.** Plates are planned around a filament swap, never a mid-print change.
3. **Tight cores by default.** Use PGC5MT and PGC5OT. Standard cores only on a plate made for that purpose.
4. **Shafts at 100% infill.** Set it per object on every DS and CS5 part. Everything else uses the profile default.
5. **Pins and bearings go on the standard raft.** 0.6 mm raft, 0.20 mm gap, 0.5–1.2 mm at 0.1 mm layers. Make blocks with the plate tools, never by hand.
6. **Settings come from the settings record.** A new plate uses the profile, layer height and infill the record lists for its kind of part. A plate for another printer gets its own file with the printer in the set name.
7. **Slice before saving.** A plate is saved only after it slices cleanly, and its print time and grams are written in the plate list.
8. **Every plate is in the plate list.** The list gives each plate's parts and quantities by catalogue ID, its colour, time, grams and version. The inventory app reads it.

## Keeping plates current

- **Plates live in the gearfinity repo** in a `plates` folder next to `_all_parts`, so every change is versioned with the parts it uses.
- **When a part file changes**, a check compares every plate against the catalogue and lists each plate that still carries the old shape. I rebuild those plates with the same tool used in this round, slice them, bump their version and update the plate list. The check found this round's spindle and shaft differences.
- **A changelog line** goes with every version bump: what changed and why.

## Inventory app

The app holds every plate in this folder: its parts and quantities by catalogue ID, its colour, print time and grams.

- **Print next** (https://gearfinity-inventory.vercel.app/print-next): compares stock with what the modules need, colour included, shows what can be built now and what each module is missing, then lists the plates to print in order, each one filling the biggest remaining gap. Pick how many of each module to build and it re-plans. It also says whether the spools hold enough filament of each colour.
- **Start print**: each plate in the plan has a Start print button. Finishing that print job adds the plate's parts to stock in its colour and takes the grams off the spool.

## Also found

- Four catalogue files are broken. PS58, PL67 and PL69 were exported in inches, so they open 25 times too small. CHG (crank handle grip) is empty, with no thickness. None of them is in a download bundle today; they're listed only as alternatives. They need a re-export from SolidWorks on ULTRA, which I can do.

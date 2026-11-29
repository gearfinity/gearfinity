# Raft test: short pins and roller bearing

Version 1.0 · 29 Nov 2026 · plate file `raft-test-blue_v1.3mf` (blue, 0.28 mm SUPERDRAFT, 5% infill, about 2 h 42 min, 18 g)

Twelve small rafts, each testing one combination of the raft settings that have been on hold. Every raft has its code raised on its front edge. After printing, snap each part off its raft and note how it went.

## Key

| Code | On the raft | Air gap | Raft thickness | Fine 0.1 mm layers |
|---|---|---|---|---|
| P1 | 2× PS54 + 2× PS56 | 0.15 mm | 0.6 mm | yes, 0.5–1.15 mm |
| P2 | 2× PS54 + 2× PS56 | 0.175 mm | 0.6 mm | yes, 0.5–1.175 mm |
| P3 | 2× PS54 + 2× PS56 | 0.20 mm | 0.6 mm | yes, 0.5–1.2 mm |
| P4 | 2× PS54 + 2× PS56 | 0.25 mm | 0.6 mm | yes, 0.5–1.25 mm |
| P5 | 2× PS54 + 2× PS56 | 0.175 mm | 0.8 mm | yes, 0.7–1.375 mm |
| P6 | 2× PS54 + 2× PS56 | 0.20 mm | 0.8 mm | yes, 0.7–1.4 mm |
| P7 | 2× PS54 + 2× PS56 | 0.175 mm | 0.6 mm | no |
| P8 | 2× PS54 + 2× PS56 | 0.20 mm | 0.6 mm | no |
| B1 | 1× RB-2 | 0.15 mm | 0.6 mm | yes, 0.5–1.15 mm |
| B2 | 1× RB-2 | 0.20 mm | 0.6 mm | yes, 0.5–1.2 mm |
| B3 | 1× RB-2 | 0.25 mm | 0.6 mm | yes, 0.5–1.25 mm |
| B4 | 1× RB-2 | 0.20 mm | 0.6 mm | no |

Without the fine layers (P7, P8, B4) the slicer steps in 0.28 mm layers, so the real gap rounds to a whole layer (about 0.28 mm) whatever the model says. That is part of what this tests.

## What to note for each raft

1. Did the parts come off: cleanly, with effort, or welded?
2. Underside of the parts: smooth, rough, or stringy?
3. Did the raft stay flat (no curling or lifting)?
4. Do the pins fit and the bearing turn as well as usual?

Send a photo of the rafts after separation with a word or two per code. The winning settings become the standard for every rafted pin and bearing on every plate (including the 20 short and 10 long pins on stage-blue-3st, which have no raft today), and the settings record in PLATES.md is updated with the result.

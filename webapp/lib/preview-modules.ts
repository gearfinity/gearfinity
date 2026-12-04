// Preview modules: reachable at /build/<id> for review, but not linked from the
// navigation or the landing page and marked noindex. They are kept out of
// modules.config.json (the repo-root source of truth for bundles and platform
// listings) until they are signed off; move them there to publish.
//
// Their scenes and any part models the pipeline has not published yet live in
// public/preview/{scenes,parts} (committed), not in the pipeline-synced
// public/{scenes,parts}.
import type { ModuleDef } from "./config";

export const PREVIEW_MODULES: Record<string, ModuleDef> = {
  omnibox: {
    name: "Omnibox v2 (preview)",
    shared_slots: {
      bevel_cube_frame: { recommended: "BCF" },
      bevel_gear_20: { recommended: "BG20D", qty: 2 },
      bevel_gear_15: { recommended: "BG15D", qty: 4 },
      bevel_gear_sleeve: { recommended: "BGS15", qty: 4 },
      bevel_spacer: { recommended: "BSP15", qty: 4 },
      bevel_drive_shaft: { recommended: "BDS15", qty: 4 },
      "bevel-to-stage_spacer_(new_part)": { recommended: "NEW-BPS", qty: 2 },
      drive_shaft_output: { recommended: "DS5OL", qty: 2 },
      drive_shaft_input: { recommended: "DS5IL", qty: 2 },
      crank_handle: {
        recommended: "CH2",
        qty: 2,
        color_split: [
          { color: "grey", qty: 1, note: "slow end", role: "carrier" },
          { color: "blue", qty: 1, note: "fast end", role: "sun" },
        ],
      },
      crank_plate: { recommended: "CP", qty: 2 },
      crank_shaft: { recommended: "CS5", qty: 2 },
      crank_shaft_sleeve: { recommended: "CSS", qty: 2 },
      handle: { recommended: "H", qty: 2 },
      handle_plate: { recommended: "HP3" },
      handle_plate_bracket: { recommended: "HPB3" },
      pins_short: { recommended: "PS54", qty: 16 },
      pins_long: { recommended: "PL71", qty: 12 },
      pin_tool: { recommended: "PT", role: "assembly tool" },
    },
    variants: {
      v2: { stages: ["middle", "middle"], cover: "GC1", cover_qty: 2 },
      "v2-cranks": {
        stages: ["middle", "middle"],
        cover: "GC1",
        cover_qty: 2,
        slots: {
          bevel_drive_shaft: { recommended: "BDS15", qty: 1 },
          "long_bevel_drive_shaft_(new_part)": { recommended: "NEW-BDSL", qty: 3 },
          "port_crank_plate,_top_(new_part)": { recommended: "NEW-PCP", qty: 1 },
          "port_crank_plate,_side_(new_part)": { recommended: "NEW-PCPS", qty: 2 },
          crank_handle: {
            recommended: "CH2",
            qty: 5,
            color_split: [
              { color: "grey", qty: 1, note: "slow end", role: "carrier" },
              { color: "blue", qty: 4, note: "fast end and the three port cranks", role: "sun" },
            ],
          },
          crank_shaft: { recommended: "CS5", qty: 5 },
          crank_shaft_sleeve: { recommended: "CSS", qty: 5 },
          pins_short: { recommended: "PS54", qty: 36 },
        },
      },
    },
  },
};

/** print colours for parts the catalogue config does not list yet */
export const PREVIEW_PART_COLORS: Record<string, string> = {
  BCF: "grey", BGS15: "grey", BSP15: "grey", HPB3: "grey",
  BG15D: "blue", BG20D: "blue", BDS15: "blue",
  "NEW-BPS": "grey", "NEW-PCP": "grey", "NEW-PCPS": "grey", "NEW-BDSL": "blue",
};

/** names for provisional parts that have no catalogue row yet */
export const PREVIEW_PART_NAMES: Record<string, string> = {
  "NEW-BPS": "Bevel-to-stage spacer (new part, provisional ID)",
  "NEW-BDSL": "Long bevel drive shaft, 15-tooth, crank end (new part, provisional ID)",
  "NEW-PCP": "Port crank plate, top port (new part, provisional ID)",
  "NEW-PCPS": "Port crank plate, side port (new part, provisional ID)",
};

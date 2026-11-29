# Handle pins in the configurator scenes

`add_handle_pins.py` adds a long pin (PL71) to each crank/fan scene in
webapp/public/scenes: one through the main handle hole (H, 6 mm hole along
the half's Y at z=7.26 mm, centred on the seam) and one through each crank
handle hub (CS5 cross hole along X at z=5 mm, kept only where a CH1/CH2 hub
surrounds it). Each pin takes the kinematics of the part it sits in, so the
crank pins turn with their shaft. Added parts carry `_pin_added`, so a rerun
replaces them instead of doubling up.

Usage (needs numpy, DracoPy, trimesh): put the GLBs and `<variant>.json`
scene copies in one folder, run
`python add_handle_pins.py <dir with pins_load.py> <data dir>`, and copy the
`out_*.json` files back as `cfg_*.json`.

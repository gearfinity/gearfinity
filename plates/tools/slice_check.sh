#!/bin/bash
# Slice plates exactly as laid out (never re-arranged) and check every printing move fits the 220 x 220 bed.
# Usage in WSL on ULTRA: bash plates/tools/slice_check.sh stage-blue-2st_v3 crank-blue-kit_v3
# G-code goes to C:\Users\headl\sl-<plate>.gcode
PS="/mnt/c/Program Files/Prusa3D/PrusaSlicer/prusa-slicer-console.exe"
cd /mnt/c/Users/headl/Documents/GitHub/gearfinity/plates
for n in "$@"; do
  o=/mnt/c/Users/headl/sl-$n.gcode; rm -f $o
  "$PS" -g --dont-arrange "$(wslpath -w $n.3mf)" --output "$(wslpath -w $o)" >/tmp/sl-$n.log 2>&1
  echo "$n rc=$? $(grep -a 'estimated printing time (normal mode)' $o | head -1 | sed 's/.*= //') $(grep -a 'filament used \[g\]' $o | head -1 | sed 's/.*= //')g"
  python3 - "$o" <<'P'
import re,sys
xs=[];ys=[]
for l in open(sys.argv[1],errors='ignore'):
    if l.startswith('G1') and ' E' in l:
        m=re.search(r'X([-\d.]+)',l); n=re.search(r'Y([-\d.]+)',l)
        if m: xs.append(float(m.group(1)))
        if n: ys.append(float(n.group(1)))
print('   extrusion X',min(xs),max(xs),'Y',min(ys),max(ys), 'FITS' if min(xs)>=0 and max(xs)<=220 and min(ys)>=0 and max(ys)<=220 else 'OFF BED')
P
done

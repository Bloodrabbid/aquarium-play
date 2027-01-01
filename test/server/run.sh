#!/bin/bash
# сравнить кадры: ./run.sh [список|d] [old] ; old — снять и старую версию
cd /home/claude/ab; export NODE_PATH=$(npm root -g); D0=tank,surface,zoom3,zoom6b,shrimp,moss,wood,stemW,stemF,leaf,floats
L=${1:-d}; [ "$L" = d ] && L=$D0
if [ "$2" = old ]; then node ab.cjs old "$L" 640 480 1 2>&1 | grep -v "GL Driver" | cut -c1-600 > old.txt & fi
node ab.cjs new "$L" 640 480 1 2>&1 | grep -v "GL Driver" | cut -c1-600 > new.txt; wait
[ "$2" = old ] && cat old.txt; cat new.txt; python3 cmp.py ${W:-colony}

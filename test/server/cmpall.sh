#!/bin/bash
# cmpall.sh new|base : все кадры одним списком, оба мира
export NODE_PATH=$(npm root -g); cd /home/claude/ab/tmp
for v in $*; do D=all timeout 290 node ../ab.cjs $v tank,shrimp,moss,wood4,stemW,cat 560 420 1 | grep -v "GL_CLOSE\|ERR_FAILED"; D=all W=world timeout 290 node ../ab.cjs $v tank,zoom3 560 420 1 | grep -v "GL_CLOSE\|ERR_FAILED"; done
[ -n "$CMP" ] && for k in tank shrimp moss wood4 stemW cat; do echo -n "$k "; python3 ../d.py all/base_colony_$k.png all/new_colony_$k.png o_$k.png; done; [ -n "$CMP" ] && for k in tank zoom3; do echo -n "w_$k "; python3 ../d.py all/base_world_$k.png all/new_world_$k.png ow_$k.png; done

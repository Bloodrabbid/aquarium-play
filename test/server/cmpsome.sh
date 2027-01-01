#!/bin/bash
# cmpsome.sh "tank,shrimp,moss" ["tank,zoom3"] : начало общего списка кадров, сравнение с исходной картинкой
export NODE_PATH=$(npm root -g); cd /home/claude/ab/tmp; export D=all
[ -n "$1" ] && timeout 290 node ../ab.cjs new $1 560 420 1 | grep -v "GL_CLOSE\|ERR_FAILED\|^new"; [ -n "$2" ] && W=world timeout 290 node ../ab.cjs new $2 560 420 1 | grep -v "GL_CLOSE\|ERR_FAILED\|^new"
for k in ${1//,/ }; do echo -n "$k "; python3 ../d.py all/base_colony_$k.png all/new_colony_$k.png o_$k.png; done; for k in ${2//,/ }; do echo -n "w_$k "; python3 ../d.py all/base_world_$k.png all/new_world_$k.png ow_$k.png; done; true

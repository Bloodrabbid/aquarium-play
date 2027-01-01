#!/bin/bash
# быстрый кадр: ./var.sh shot w h  → tmp/new_colony_<shot>.png
export NODE_PATH=$(npm root -g); cd /home/claude/ab; D=tmp node ab.cjs new tank,$1 ${2:-400} ${3:-300} 1 2>&1 | grep -v "GL Driver\|ERR_FAILED"

#!/bin/bash
for x in "8801 /home/claude/bloodrabbid/theirs2" "8802 /home/claude/work" "8803 /home/claude/cmpsite" "8804 /home/claude/base"; do set -- $x; curl -sI --noproxy localhost localhost:$1/ >/dev/null || (cd $2 && setsid nohup python3 -m http.server $1 >/dev/null 2>&1 &); done; sleep 1

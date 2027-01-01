#!/bin/bash
# выложить рабочую версию в ветку speed: pushspeed.sh "сообщение"
set -e; W=/home/claude/work; cd /home/claude/bloodrabbid/aquarium-play; git fetch -q origin; git checkout -q -B speed origin/main; [ -n "$(git ls-remote origin refs/heads/speed)" ] && { git fetch -q origin speed; git checkout -q -B speed FETCH_HEAD; }
for f in closeup near creatures land landlife decor scene; do cp $W/$f.js .; done; cp $W/img/barkh_n.webp img/; git add -A; git diff --cached --quiet || git -c user.name=Claude -c user.email=noreply@anthropic.com commit -q -m "$1"; git push -q origin speed:speed 2>&1 | grep -v "^$" | tail -2; git log --format='%H' -1

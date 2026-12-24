#!/bin/sh
# 討伐確率の試算（Mac標準の jsc。Node不要）。例：tests/sim.sh 200000
cd "$(dirname "$0")/.." || exit 1
/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc tests/sim.js -- "${1:-200000}"

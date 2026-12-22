#!/bin/sh
# battle.js のテスト（Mac標準の jsc。Node不要）
cd "$(dirname "$0")/.." || exit 1
/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc tests/battle-test.js

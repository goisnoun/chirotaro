#!/bin/sh
# 引数に数字を渡すと乱数の種が変わる（例: tests/run_all.sh 1）
# 2番目に hold を渡すと、手の揺れありで安定昇格 0.5秒／0.3秒 を比べる（例: tests/run_all.sh 0 hold。時間は約3倍）
# SET=3 tests/run_all.sh で3個のグループだけ、SET=2 で2個の旧グループだけ（FROM=/TO= で番号の範囲も指定できる）
# 全グループを並列で実行（Mac標準の jsc を使用。Node不要）
cd "$(dirname "$0")/.." || exit 1
J=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc
OUT=$(mktemp -d)
G=$($J tests/run.js -- -1); [ "$SET" = 3 ] && FROM=$($J tests/run.js -- -2); [ "$SET" = 2 ] && TO=$(($($J tests/run.js -- -2) - 1)); FROM=${FROM:-0}; TO=${TO:-$((G - 1))}
seq $FROM $TO | xargs -P 8 -I{} sh -c "$J tests/run.js -- {} ${1:-0} ${2:-} > $OUT/{}.txt 2>&1"
for i in $(seq $FROM $TO); do grep -v 合計 "$OUT/$i.txt"; done
[ "$2" = hold ] && cat "$OUT"/*.txt | awk '/^揺れ合計/{a+=$2;b+=$3;c+=$4;d+=$5;e+=$6;f+=$7} END{printf "揺れあり 安定昇格 0.5秒: 期待どおり %d / 読めず %d / 誤読 %d  ｜0.3秒: 期待どおり %d / 読めず %d / 誤読 %d\n",a,b,c,d,e,f}'
cat "$OUT"/*.txt | awk '/^合計/{gsub(/[^0-9. ]/," "); n+=$1; ok+=$2; s+=$3; w+=$4; pok+=$5; ps+=$6; pw+=$7} END{printf "総計 %d枚: 期待どおり %d / 読めず(安全) %d / 誤読 %d  ｜安定昇格あり: 期待どおり %d / 読めず %d / 誤読 %d\n",n,ok,s,w,pok,ps,pw}'

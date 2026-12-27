#!/usr/bin/env bash
# 提交前防回退守卫：防止用旧本地副本覆盖文件，把最近提交的功能/文案悄悄改回去。
# 原理：统计暂存改动里被删除的行，其中有多少行来自最近 N 天的提交（git blame HEAD）。
# 若超过阈值则拒绝提交，列出涉及文件与示例；确认是有意删除/重构时用：
#   ALLOW_RECENT_REVERT=1 git commit ...
# 安装（NAS 源仓库）：ln -sf ../../scripts/commit-revert-guard.sh .git/hooks/pre-commit
# 调参：REVERT_GUARD_DAYS（默认 30）、REVERT_GUARD_MIN_LINES（默认 20）
set -uo pipefail

[ "${ALLOW_RECENT_REVERT:-0}" = "1" ] && exit 0
git rev-parse --verify -q HEAD >/dev/null 2>&1 || exit 0

DAYS="${REVERT_GUARD_DAYS:-30}"
MIN_LINES="${REVERT_GUARD_MIN_LINES:-20}"
THRESHOLD=$(( $(date +%s) - DAYS * 86400 ))

mapfile -t FILES < <(git diff --cached --diff-filter=M --name-only)
[ "${#FILES[@]}" -eq 0 ] && exit 0

total=0
report=""
for f in "${FILES[@]}"; do
  ranges=$(git diff --cached --unified=0 --no-color -- "$f" | awk '
    /^@@ / {
      s = $2
      sub(/^-/, "", s)
      n = split(s, a, ",")
      start = a[1] + 0
      count = (n > 1 ? a[2] + 0 : 1)
      if (count > 0) printf "%d %d\n", start, start + count - 1
    }')
  [ -z "$ranges" ] && continue

  out=$(git blame --line-porcelain HEAD -- "$f" 2>/dev/null | awk -v ranges="$ranges" -v threshold="$THRESHOLD" '
    BEGIN {
      nr = split(ranges, R, "\n")
      for (i = 1; i <= nr; i++) {
        split(R[i], b, " ")
        lo[i] = b[1] + 0
        hi[i] = b[2] + 0
      }
      count = 0
      printed = 0
    }
    function in_range(line,   i) {
      for (i = 1; i <= nr; i++) if (line >= lo[i] && line <= hi[i]) return 1
      return 0
    }
    /^\^?[0-9a-f]{40} [0-9]+ [0-9]+( [0-9]+)?$/ {
      line = $3 + 0
      pending = 1
      time = ""
      next
    }
    /^committer-time / { time = $2 + 0; next }
    /^\t/ {
      if (pending && line > 0 && time >= threshold && in_range(line)) {
        txt = substr($0, 2)
        gsub(/^[ \t]+|[ \t]+$/, "", txt)
        if (length(txt) >= 4) {
          count++
          if (printed < 3) {
            sample[++printed] = txt
          }
        }
      }
      pending = 0
      next
    }
    END {
      print count
      for (i = 1; i <= printed; i++) print "S\t" sample[i]
    }')
  cnt=$(printf '%s\n' "$out" | head -n 1)
  cnt=${cnt:-0}
  [ "$cnt" -le 0 ] && continue
  total=$((total + cnt))
  samples=$(printf '%s\n' "$out" | sed -n '2,4p' | cut -f2- | sed 's/^/      /')
  report+="  - $f：删除了 ${cnt} 行最近 ${DAYS} 天内提交的代码"$'\n'"${samples}"$'\n'
done

if [ "$total" -ge "$MIN_LINES" ]; then
  echo "✖ 提交被防回退守卫拦截：暂存改动共删除了 ${total} 行最近 ${DAYS} 天内提交的代码（阈值 ${MIN_LINES}）。" >&2
  echo "  这通常是从旧的本地副本整文件覆盖 NAS，把别人最近的修改/文案改回去了。" >&2
  echo "${report}" >&2
  echo "  请核对 git diff --cached；若确认是有意删除/重构，请执行：" >&2
  echo "    ALLOW_RECENT_REVERT=1 git commit ..." >&2
  exit 1
fi
exit 0

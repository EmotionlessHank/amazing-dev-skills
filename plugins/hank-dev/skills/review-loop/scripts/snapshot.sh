#!/usr/bin/env bash
# 给 review-loop 的一轮拍快照、出 diff、扫外发包。在被审仓库里跑：
#   snapshot.sh <review 目录> <轮次 N> <对比基准>
#   snapshot.sh --scan-files <review 目录> <轮次 N> <文件>...
# 第二种用法在写完 brief 之后跑：把 brief 和 brief 里额外点名的文件全文拼成 rN-extra.patch 再扫一遍，
# 外发给评审方的每个字节都要过扫描。
# 第 1 轮的对比基准是主分支（如 origin/master）；第 2 轮起传上一轮的快照 sha，
# 也就是 <review 目录>/r<N-1>.sha 里的值，得到的就是增量。
#
# 产物（都在 <review 目录> 下）：
#   rN.sha            本轮快照 commit；同时写成 ref（路径见 rN.ref），防止被 gc 回收
#   rN.ref            上面那个 ref 的全名，收尾用 git update-ref -d "$(cat rN.ref)" 删
#   rN.diff           <对比基准>..快照 的 diff，含未跟踪且未被 .gitignore 忽略的新文件
#   rN-files.txt      本轮 diff 涉及、快照里仍存在的文件（给人看的清单，每行一个）
#   rN-outbound.patch 外发包：rN.diff 加上这些文件的全文（以新增文件的形式）
# 然后用插件的 check-review-patch.sh 扫外发包。
# 退出码：0 扫描通过；1 参数错误（对比基准不存在时先 git fetch）；2 扫描脚本缺失、报错，或 git 环境错误；
#         3 扫描有命中（不得外发）；4 本轮没有任何改动可审（增量为空），循环应结束。
# 非 0 退出时删掉本轮的 ref、rN.sha、rN.ref 和外发包（rN-outbound.patch / rN-extra.patch），
# 命中行号已打印，人工核实用 git show 或直接看原文件，rN.diff 留着对照。
# 不改工作区，也不改真实 index：快照用临时 index 生成。
set -euo pipefail

scan() {
  local rc=0
  bash "$scanner" "$1" || rc=$?
  case "$rc" in
    0) echo "scan pass" ;;
    1) echo "scan hits: verify each by hand; real credentials must not go out" >&2; exit 3 ;;
    *) echo "scanner error ($rc); do not send anything out" >&2; exit 2 ;;
  esac
}
here="$(cd "$(dirname "$0")" && pwd -P)"
scanner="$here/../../../scripts/check-review-patch.sh"

if [ "${1:-}" = "--scan-files" ]; then
  [ $# -ge 4 ] || { echo "usage: snapshot.sh --scan-files <review dir> <round N> <file>..." >&2; exit 1; }
  [ -f "$scanner" ] || { echo "scanner missing: $scanner; do not send anything out" >&2; exit 2; }
  dir="$2"; n="$3"; shift 3
  out="$dir/r$n-extra.patch"
  trap 'rc=$?; [ "$rc" -eq 0 ] || rm -f "$out"' EXIT
  : > "$out"
  for f in "$@"; do
    [ -f "$f" ] || { echo "not a file: $f" >&2; exit 1; }
    git diff --no-index -- /dev/null "$f" >> "$out" || [ $? -eq 1 ] || { echo "diff failed for $f" >&2; exit 2; }
  done
  scan "$out"
  exit 0
fi

[ $# -eq 3 ] || { echo "usage: snapshot.sh <review dir> <round N> <compare-to commit>" >&2; exit 1; }
dir="$1"; n="$2"; base="$3"
case "$n" in ''|*[!0-9]*) echo "round must be a number: $n" >&2; exit 1;; esac
git rev-parse --verify --quiet "$base^{commit}" >/dev/null || { echo "unknown commit: $base (run git fetch if it is a remote branch)" >&2; exit 1; }

# 中途任何 git 失败都按环境错误报 2，不和参数错误混在一起。
work="$(mktemp -d)"
made=0
trap 'rc=$?; rm -rf "$work"; if [ "$rc" -ne 0 ] && [ "$made" -eq 1 ]; then git update-ref -d "$ref" 2>/dev/null || true; rm -f "$dir/r$n.sha" "$dir/r$n.ref" "$dir/r$n-outbound.patch"; fi; [ "$rc" -eq 0 ] || [ "$rc" -eq 1 ] || [ "$rc" -eq 3 ] || [ "$rc" -eq 4 ] || { echo "environment error (exit $rc); do not send anything out" >&2; exit 2; }' EXIT

[ -f "$scanner" ] || { echo "scanner missing: $scanner; do not send anything out" >&2; exit 2; }

mkdir -p -- "$dir"
dir="$(cd -- "$dir" && pwd -P)"
top="$(cd -- "$(git rev-parse --show-toplevel)" && pwd -P)"
label="$(basename -- "$dir")"
[ "$label" = review ] && label="$(basename -- "$(dirname -- "$dir")")"
label="$(printf '%s' "$label" | LC_ALL=C tr -c 'A-Za-z0-9._-' '_')"
key="$(printf '%s' "$dir" | shasum | cut -c1-8)"
ref="refs/review-loop/$label-$key/r$n"

idx="$work/index"
cp "$(git rev-parse --git-path index)" "$idx" 2>/dev/null || GIT_INDEX_FILE="$idx" git read-tree HEAD
case "$dir/" in
  "$top"/*) GIT_INDEX_FILE="$idx" git -C "$top" add -A -- . ":(exclude,literal)${dir#"$top"/}" ;;
  *) GIT_INDEX_FILE="$idx" git -C "$top" add -A ;;
esac
tree="$(GIT_INDEX_FILE="$idx" git write-tree)"
# 用仓库自己配置的身份：写死的 review-loop@local 会被按仓库强制工作邮箱的 reference-transaction hook 拦下。
who=()
git config user.email >/dev/null || who=(-c user.name=review-loop -c user.email=review-loop@local)
sha="$(git ${who[@]+"${who[@]}"} commit-tree "$tree" -p HEAD -m "review-loop $label r$n")"
made=1
git update-ref "$ref" "$sha"
printf '%s\n' "$sha" > "$dir/r$n.sha"
printf '%s\n' "$ref" > "$dir/r$n.ref"

git -c core.quotePath=false diff --no-renames "$base" "$sha" > "$dir/r$n.diff"
git -c core.quotePath=false diff --no-renames --name-only --diff-filter=d "$base" "$sha" > "$dir/r$n-files.txt"

# 全文用「空树 → 快照」的 diff 生成：git 自己处理文件名转义，不经 sed，也不逐个拷文件。
empty="$(git hash-object -t tree /dev/null)"
out="$dir/r$n-outbound.patch"
cp "$dir/r$n.diff" "$out"
git diff -z --no-renames --name-only --diff-filter=d "$base" "$sha" > "$work/files0"
while IFS= read -r -d '' f; do
  git diff --no-renames "$empty" "$sha" -- ":(literal)$f" >> "$out"
done < "$work/files0"

echo "snapshot $sha ($ref)"
echo "diff $(wc -l < "$dir/r$n.diff" | tr -d ' ') lines, $(wc -l < "$dir/r$n-files.txt" | tr -d ' ') files"
[ -s "$dir/r$n.diff" ] || { echo "nothing to review: the diff is empty" >&2; exit 4; }
scan "$out"

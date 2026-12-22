#!/usr/bin/env bash
# 把目前分支最新的 commit 發佈到公開的 GitHub repo。
#   scripts/publish.sh "這次改了什麼"         推到 dev，GitHub Actions 會跑全部測試
#   scripts/publish.sh --release              dev 測試全過後，把同一個版本推到 main
# 只送出程式碼：.scratch（內部計畫）與本機的 commit 歷史不會公開，作者信箱用 GitHub 的 noreply 地址。
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
remote=public
ref=refs/heads/public

if [ "${1:-}" = "--release" ]; then
  repo=$(git remote get-url "$remote" | sed -E 's#.*github.com[:/]##; s#\.git$##')
  sha=$(git rev-parse "$ref")
  result=$(gh run list --repo "$repo" --workflow ci.yml --commit "$sha" --limit 1 --json conclusion --jq '.[0].conclusion')
  [ "$result" = "success" ] || { echo "這個版本的測試還沒通過（${result:-沒有紀錄}），不發佈。" >&2; exit 1; }
  git push "$remote" "$ref:refs/heads/main"
  exit
fi

message=${1:?請寫這次改了什麼}
[ -z "$(git status --porcelain)" ] || { echo "還有沒 commit 的變更，先 commit 再發佈。" >&2; exit 1; }

index=$(mktemp -u)
trap '[ ! -e "$index" ] || unlink "$index"' EXIT
export GIT_INDEX_FILE=$index
git read-tree HEAD
git rm -r -q --cached --ignore-unmatch .scratch
tree=$(git write-tree)

if git grep -nIE 'sk-ant-[A-Za-z0-9_-]{20}|sb_secret_[A-Za-z0-9_-]{10}|EAA[A-Za-z0-9]{40}|gh[pousr]_[A-Za-z0-9]{30}|postgres(ql)?://[^ :/]+:[^ @]{12,}@|BEGIN [A-Z ]*PRIVATE KEY|/Users/[a-z]+/' "$tree" -- ':!scripts/publish.sh'; then
  echo "上面這些內容看起來像金鑰或本機路徑，不發佈。" >&2
  exit 1
fi

login=$(gh api user --jq .login)
email="$(gh api user --jq .id)+$login@users.noreply.github.com"
parent=$(git rev-parse -q --verify "$ref" || true)
commit=$(GIT_AUTHOR_NAME=$login GIT_AUTHOR_EMAIL=$email GIT_COMMITTER_NAME=$login GIT_COMMITTER_EMAIL=$email \
  git commit-tree "$tree" ${parent:+-p "$parent"} -m "$message" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>")
git update-ref "$ref" "$commit"
git push "$remote" "$ref:refs/heads/dev"
echo "已推到 dev：$commit"

#!/usr/bin/env bash
# 把目前分支最新的 commit 發佈到公開的 GitHub repo。
#   scripts/publish.sh "這次改了什麼"         推到 dev，GitHub Actions 會跑全部測試
#   scripts/publish.sh --release              dev 測試全過後，把同一個版本推到 main
# 只送出程式碼：.scratch（內部計畫）與本機的 commit 歷史不會公開，作者信箱用 GitHub 的 noreply 地址。
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
remote=public
ref=refs/heads/public
# 只公開這些路徑。新增頂層檔案時要自己加進來，不會不小心送出去。
allowed='^(\.claude/launch\.json|\.env\.example|\.github/|\.gitignore|\.dockerignore|AGENTS\.md|LICENSE|README\.md|THIRD_PARTY_NOTICES\.md|compose\.yaml|db/|docs/|e2e/|eslint\.config\.mjs|next\.config\.ts|open-next\.config\.ts|package(-lock)?\.json|playwright\.config\.ts|public/|scripts/|src/|tests/|tsconfig\.json|vitest\.config\.mts|worker\.mjs|wrangler\.jsonc)'
secrets='sk-ant-[A-Za-z0-9_-]{20}|sb_secret_[A-Za-z0-9_-]{10}|EAA[A-Za-z0-9]{40}|gh[pousr]_[A-Za-z0-9]{30}|npg_[A-Za-z0-9]{10}|AGE-SECRET-KEY-[A-Z0-9-]{20}|postgres(ql)?://[^ :/]+:[^ @]{12,}@|BEGIN [A-Z ]*PRIVATE KEY|"d": ?"[A-Za-z0-9_-]{40,}"|/Users/[a-z]+/'

stop() { echo "$1" >&2; exit 1; }

# 公開 repo 目前的版本就是唯一可以接下去的版本，本機的 public 分支不一致就停下來。
git fetch -q "$remote"
published=$(git rev-parse -q --verify "refs/remotes/$remote/dev" || true)
[ "$(git rev-parse -q --verify "$ref" || true)" = "$published" ] || stop "本機的 public 分支和 GitHub 上的 dev 不一致，先弄清楚原因再發佈。"

if [ "${1:-}" = "--release" ]; then
  repo=$(git remote get-url "$remote" | sed -E 's#.*github.com[:/]##; s#\.git$##')
  result=$(gh run list --repo "$repo" --workflow ci.yml --branch dev --commit "$published" --limit 1 --json conclusion --jq '.[0].conclusion')
  [ "$result" = "success" ] || stop "這個版本的測試還沒通過（${result:-沒有紀錄}），不發佈。"
  git push "$remote" "$published:refs/heads/main"
  exit
fi

message=${1:?請寫這次改了什麼}
[ -z "$(git status --porcelain)" ] || stop "還有沒 commit 的變更，先 commit 再發佈。"

index=$(mktemp -u)
trap '[ ! -e "$index" ] || unlink "$index"' EXIT
export GIT_INDEX_FILE=$index
git ls-tree -r HEAD | while IFS=$'\t' read -r meta path; do
  if [[ $path =~ $allowed ]]; then printf '%s\t%s\n' "$meta" "$path"; else echo "不公開：$path" >&2; fi
done | git update-index --index-info
tree=$(git write-tree)

# 找到像金鑰的內容，或掃描本身出錯，都停止。只印檔名，不印內容。
status=0
git grep -lIE "$secrets" "$tree" -- ':!scripts/publish.sh' >&2 || status=$?
[ "$status" = 1 ] || stop "上面的檔案有像金鑰或本機路徑的內容（或掃描失敗），不發佈。"

login=$(gh api user --jq .login)
email="$(gh api user --jq .id)+$login@users.noreply.github.com"
commit=$(GIT_AUTHOR_NAME=$login GIT_AUTHOR_EMAIL=$email GIT_COMMITTER_NAME=$login GIT_COMMITTER_EMAIL=$email \
  git commit-tree "$tree" ${published:+-p "$published"} -m "$message" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>")
git push "$remote" "$commit:refs/heads/dev"
git update-ref "$ref" "$commit"
echo "已推到 dev：$commit"

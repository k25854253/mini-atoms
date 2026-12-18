#!/bin/bash
# macOS Bash 3.2. Only staged, explicitly listed files can leave this folder.
set -euo pipefail
umask 077
cd "$(dirname "$0")"
die() { printf '%s\n' "$*" >&2; exit 1; }
case "${1:-}" in
  '') mode=deploy ;;
  --github-only) mode=github ;;
  *) die '用法：bash deploy.sh [--github-only]' ;;
esac
if ! command -v npm >/dev/null || ! node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22||(a===22&&b>=19)?0:1)' 2>/dev/null; then
  die '请先安装 Node.js 24 LTS（含 npm）：https://nodejs.org/ 或 brew install node，再重新运行脚本。'
fi

tmp=$(mktemp -d "${TMPDIR:-/tmp}/mini-atoms.XXXXXXXX")
trap 'rm -rf -- "$tmp"' EXIT
name="mini-atoms-$(node -p 'require("node:crypto").randomBytes(6).toString("hex")')"
files=(.gitignore package.json package-lock.json wrangler.jsonc deploy.sh
       public/index.html public/ui.css public/atom.svg public/preview.js public/studio.js public/_headers
       src/worker.js src/checks.js src/puzzle.js src/tiles.js test/tiles.test.js src/project.js src/compiler.js scripts/build.mjs test/worker.test.js test/preview.test.js scripts/smoke.mjs)
files+=(README.md)
mkdir -p "$tmp/source"/{public,src,test,scripts}
for path in "${files[@]}"; do
  [[ -f "$path" && ! -L "$path" && ! -L "$(dirname "$path")" ]] || die "文件缺失或是符号链接：$path"
  cp "$path" "$tmp/source/$path"
done

if [[ "$mode" == deploy ]]; then
  # The clean build directory excludes .env, .dev.vars, Git history and local Wrangler state.
  cp -R "$tmp/source" "$tmp/build"
  cd "$tmp/build"
  unset CLOUDFLARE_API_TOKEN CLOUDFLARE_API_KEY CLOUDFLARE_EMAIL CLOUDFLARE_ACCOUNT_ID
  unset CF_API_TOKEN CF_API_KEY CF_EMAIL CF_ACCOUNT_ID CLOUDFLARE_API_BASE_URL CF_API_BASE_URL
  export WRANGLER_SEND_METRICS=false
  wrangler=./node_modules/.bin/wrangler
  printf '正在准备临时构建目录并检查项目…\n'
  npm ci --include=dev --no-audit --no-fund
  npm test
  # Each new Worker gets separate rate-limit counters. Keep the source config unchanged.
  node --input-type=module - "$name" <<'JS'
import {readFileSync,writeFileSync} from 'node:fs'
import {randomInt} from 'node:crypto'
const file='wrangler.jsonc'
const config=JSON.parse(readFileSync(file,'utf8'))
if (config.account_id || config.routes || config.route || config.assets?.directory !== './public' || config.workers_dev !== true)
  throw new Error('请使用原版 workers.dev 配置。')
config.name=process.argv[2]
const n=randomInt(100000000,900000000)
config.ratelimits.forEach((limit,i)=>{limit.namespace_id=String(n+i)})
writeFileSync(file,JSON.stringify(config))
JS
  "$wrangler" deploy --dry-run
  printf '\n请使用个人 Cloudflare 账号登录，勿选择公司或团队。\n'
  if ! "$wrangler" whoami --json > "$tmp/account" 2>/dev/null; then
    "$wrangler" login
    "$wrangler" whoami --json > "$tmp/account"
  fi
  count=$(node - "$tmp/account" <<'JS'
const auth = JSON.parse(require('fs').readFileSync(process.argv[2],'utf8'))
if (auth.authType !== 'OAuth Token' || !auth.accounts?.length) {
  console.error('未找到可用的 OAuth 个人账号，请运行 npx wrangler login 后重试。')
  process.exit(1)
}
auth.accounts.forEach((a,i)=>console.error(i+1,JSON.stringify(a.name),'…'+a.id.slice(-6)))
console.log(auth.accounts.length)
JS
)
  choice=1
  if [[ "$count" -gt 1 ]]; then
    read -r -p '输入个人账号的序号，其他输入取消：' choice
  fi
  account=$(node - "$tmp/account" "$choice" <<'JS'
const a=JSON.parse(require('fs').readFileSync(process.argv[2],'utf8')).accounts[Number(process.argv[3])-1]
if (!a || !/^[a-f0-9]{32}$/i.test(a.id)) process.exit(1)
console.error('将使用账号',JSON.stringify(a.name),'…'+a.id.slice(-6))
console.log(a.id)
JS
) || die '序号无效，未部署。'
  export CLOUDFLARE_ACCOUNT_ID="$account"
  printf '\n请在 https://dash.cloudflare.com/ 核对所选个人账号的 Workers 方案为 Free。\n'
  printf '新服务 %s 的 workers.dev 地址及生成接口将公开，访客会使用你的 Workers AI 额度。\n' "$name"
  printf '脚本无法核实账单，不会开通付费服务。若不是 Free 或无法确认，请按回车取消。\n'
  read -r -p '确认个人 Free 方案并公开部署，请输入 FREE：' answer
  [[ "$answer" == FREE ]] || { echo '已取消部署。'; exit 0; }

  WRANGLER_OUTPUT_FILE_PATH="$tmp/deploy.jsonl" "$wrangler" deploy
  url=$(node - "$tmp/deploy.jsonl" "$name" <<'JS'
const [file,name]=process.argv.slice(2)
const entries=require('fs').readFileSync(file,'utf8').trim().split('\n').map(x=>JSON.parse(x))
const url=entries.findLast(x=>x.type==='deploy' && x.worker_name===name)?.targets
  ?.find(x=>x.startsWith('https://'+name+'.') && /^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev\/?$/i.test(x))
if (!url) process.exit(1)
console.log(new URL(url).origin)
JS
) || die '部署命令已结束，但未识别新网址。请检查上方输出或 Cloudflare 控制台，无需重复部署。'
  printf '\n公开网址 %s\n' "$url"
  if ! node scripts/smoke.mjs --health "$url"; then
    printf '网址可能仍在生效。稍后运行 node scripts/smoke.mjs --health %s 复查。\n' "$url"
  fi
  printf '真实模型尚待验证。可直接打开网页生成，或运行 node scripts/smoke.mjs %s（消耗额度）。\n' "$url"
  read -r -p '另建 GitHub 公开源码库？输入 y 继续，直接回车结束：' answer || exit 0
  [[ "$answer" == y || "$answer" == Y ]] || exit 0
fi

# No original repository, author profile, OAuth cache or build outputs enter this commit.
cd "$tmp/source"
name=mini-atoms
command -v git >/dev/null && command -v gh >/dev/null ||
  die '请运行 brew install git gh，随后运行 bash deploy.sh --github-only，无需再次部署。'
unset GH_TOKEN GITHUB_TOKEN GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_OBJECT_DIRECTORY
unset GIT_AUTHOR_NAME GIT_AUTHOR_EMAIL GIT_COMMITTER_NAME GIT_COMMITTER_EMAIL
export GH_HOST=github.com GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL="$tmp/gitconfig"
if ! gh auth status --hostname github.com >/dev/null 2>&1; then
  gh auth login --hostname github.com --git-protocol https --web
fi
owner=$(gh api user --jq .login)
[[ "$owner" =~ ^[a-zA-Z0-9-]+$ ]] || die '请核对 GitHub 个人账号。'
git init -q --template=
git symbolic-ref HEAD refs/heads/main
git add -- "${files[@]}"
git diff --cached --name-only
printf '即将创建 https://github.com/%s/%s ，任何人都能看到以上文件的内容。\n' "$owner" "$name"
read -r -p '确认账号和文件无误，且无个人资料或密钥，输入 GITHUB 发布，回车跳过：' answer
[[ "$answer" == GITHUB ]] || { echo '已跳过 GitHub。'; exit 0; }
git -c user.name='Mini Atoms' -c user.email='mini-atoms@example.invalid' commit -q -m 'Initial Mini Atoms release'
gh repo create "$owner/$name" --public
repo="https://github.com/$owner/$name"
git -c credential.helper= -c 'credential.https://github.com.helper=!gh auth git-credential' push "$repo.git" HEAD:refs/heads/main
printf '公开源码 %s\n' "$repo"

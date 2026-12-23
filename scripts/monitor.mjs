// 從 GitHub 檢查網站（.github/workflows/monitor.yml 每 15 分鐘執行一次）。
// 有問題就在這個 repo 開一個 issue 並指派給擁有者，GitHub 會寄信通知；檢查完會向網站回報，太久沒回報時網站反過來寄信；同一件事只開一個，恢復時留言並關閉。
// 檢查從 Cloudflare 以外的地方發起，Cloudflare 自己出事時才發現得了。
//   MONITOR_URL=<網站網址> MONITOR_SECRET=… GITHUB_REPOSITORY=<擁有者/名稱> GITHUB_TOKEN=… node scripts/monitor.mjs
//   加上 --test 會開一個測試用的 issue 再關掉，確認收得到通知
import { fileURLToPath } from "node:url";

const PROBLEMS = {
  site: { title: "網站打不開", body: "連續 3 次打不開首頁。先看 Cloudflare 的狀態與 Workers 的 Logs；剛部署過的話，可以用 `npx wrangler rollback` 退回上一版。" },
  cron: { title: "排程停了", body: "排程超過 40 分鐘沒有執行，或連續兩輪都失敗，訊息重試、電子報與資料刪除可能都卡住了。請看 Workers 的 Logs；資料庫連不上時，先確認 Neon 的運算時數是不是用完了。" },
  errors: { title: "錯誤突然變多", body: "最近 30 分鐘網站出錯 20 次以上。請看 Workers 的 Logs。" },
  status: { title: "看不到排程與錯誤的狀態", body: "網站打得開，但讀不到狀態。請確認 Worker 的 `CLOUDFLARE_ACCOUNT_ID` 與 `CLOUDFLARE_ANALYTICS_TOKEN` 有設定而且沒有過期，兩邊的 `MONITOR_SECRET` 也要一樣。" },
  test: { title: "測試通知", body: "收到這封信，代表網站出事時你也收得到。" },
};
const PREFIX = "[監控] ";
const BOT = "github-actions[bot]";

const bearer = (secret) => ({ Authorization: `Bearer ${secret}` });

/** 目前有哪些問題。連不上時隔一段時間重試，避免一時的網路問題就通知。 */
export async function check(url, secret, { fetch = globalThis.fetch, tries = 3, wait = 20_000 } = {}) {
  const read = async (path, headers, ok) => {
    for (let i = 0; i < tries; i += 1) {
      if (i > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      try {
        const response = await fetch(new URL(path, url), { headers, signal: AbortSignal.timeout(20_000) });
        const result = response.ok ? await ok(response) : null;
        if (result) return result;
      } catch {
        // 重試
      }
    }
    return null;
  };
  // 首頁要真的有內容，不能只是主機的錯誤頁
  if (!(await read("/", {}, async (response) => (await response.text()).includes("聊熟")))) return ["site"];
  const status = await read("/api/status", bearer(secret), async (response) => {
    const body = await response.json();
    return body.cron !== "unknown" && body.errors !== "unknown" ? body : null;
  });
  if (!status) return ["status"];
  return [...(status.cron === "ok" ? [] : ["cron"]), ...(status.errors === "ok" ? [] : ["errors"])];
}

/** 讓 issue 和目前的問題一致：新問題開一個，已經在通知的不重複，恢復的關閉並留言 */
export async function sync(problems, { repo, token, fetch = globalThis.fetch }) {
  const api = async (method, path, body) => {
    const response = await fetch(`https://api.github.com/repos/${repo}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "User-Agent": "liaoshu-monitor" },
      body: body && JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`GitHub 回應 ${response.status}（${method} ${path}）`);
    return response.json();
  };
  // repo 是公開的，誰都能開標題一樣的 issue；只認自己開的
  const open = (await api("GET", `/issues?state=open&creator=${encodeURIComponent(BOT)}&per_page=100`)).filter((issue) => issue.user.login === BOT && issue.title.startsWith(PREFIX));
  // 網站打不開時看不到其他項目的狀態，不能當成恢復了
  const blind = problems.includes("site") ? ["cron", "errors", "status"] : problems.includes("status") ? ["cron", "errors"] : [];
  for (const [name, { title, body }] of Object.entries(PROBLEMS)) {
    const issue = open.find((item) => item.title === PREFIX + title);
    if (problems.includes(name)) {
      if (!issue) await api("POST", "/issues", { title: PREFIX + title, body, assignees: [repo.split("/")[0]] });
    } else if (issue && !blind.includes(name)) {
      // 先關閉：反過來的話，關閉失敗時每一輪都會再留言一次
      await api("PATCH", `/issues/${issue.number}`, { state: "closed" });
      await api("POST", `/issues/${issue.number}/comments`, { body: "已經恢復正常。" });
    }
  }
}

/** 告訴網站這次順利檢查完了。網站打不開時回報不了，不算監控的錯。 */
export async function report(url, secret, problems, { fetch = globalThis.fetch } = {}) {
  if (problems.includes("site")) return;
  const response = await fetch(new URL("/api/status", url), { method: "POST", headers: bearer(secret), signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`網站沒有收下回報：${response.status}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { MONITOR_URL, MONITOR_SECRET, GITHUB_REPOSITORY: repo, GITHUB_TOKEN: token } = process.env;
  const problems = await check(MONITOR_URL, MONITOR_SECRET);
  if (process.argv.includes("--test")) await sync([...problems, "test"], { repo, token });
  await sync(problems, { repo, token });
  await report(MONITOR_URL, MONITOR_SECRET, problems);
  console.log(problems.length > 0 ? `有問題：${problems.map((name) => PROBLEMS[name].title).join("、")}` : "一切正常");
}

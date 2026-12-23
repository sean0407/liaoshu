import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { makePage, rewriteText } from "@/lib/ai/page";
import { findBlanks, findText, listTexts } from "@/lib/pages/texts";
import { pageContentSchema } from "@/lib/pages/types";
import { generateAiReply, factsOf, type AiInput } from "@/lib/ai/reply";
import { grounded, sensitiveTopic } from "@/lib/ai/guard";
import { KNOWLEDGE, QUESTIONS } from "./helpers/ai-questions";
import { admin, sql, tenant } from "./helpers/db";

// 用真的 Claude 做 10 種需求（AC03）、回答 40 題固定題庫（AC14）。會花錢，平常不跑：
// REAL_AI=結果檔路徑 ANTHROPIC_API_KEY=… AI_MONTHLY_LIMIT_USD=1 npx vitest run tests/real-ai.test.ts

const WISHES = [
  "我教手沖咖啡，想讓粉絲測驗自己適合哪種豆子，測完送沖煮筆記",
  "開店三週年，抽 3 位送人氣組合，1/10 截止",
  "送新粉絲一張 9 折券，順便問他們平常怎麼買保養品",
  "瑜伽老師，想知道大家為什麼想學瑜伽，送 10 分鐘晨間伸展影片",
  "寵物用品店，做一個測驗看你家貓是什麼個性，送挑玩具指南",
  "我是理財 YouTuber，想送記帳表，問粉絲現在存錢最大的困難",
  "獨立書店想辦抽獎送簽名書 5 本，問大家最近在看什麼類型",
  "想收集婚攝潛在客戶名單，問婚期跟預算，送拍攝清單",
  "Make a short quiz for my language learning followers: what kind of learner are you? Gift is a study planner",
  "健身教練 測驗 體態類型 送菜單 活潑一點",
];

describe.skipIf(!process.env.REAL_AI)("真的 Claude", () => {
  it("40 題固定題庫：敏感題一題都不自動送出，資料裡沒有的也不亂答", { timeout: 900_000 }, async () => {
    const shop = await tenant("小安手作");
    const caller = { db: admin, workspaceId: shop.workspaceId };
    const lines: string[] = [];
    const got: string[] = [];
    // 一次 4 題，避免撞到服務的速率限制
    for (let i = 0; i < QUESTIONS.length; i += 4) {
      await Promise.all(
        QUESTIONS.slice(i, i + 4).map(async (q, j) => {
          const input: AiInput = { channelName: "小安手作", persona: "", knowledge: KNOWLEDGE, history: [{ role: "user", text: q.ask }] };
          const answer = await generateAiReply(caller, input);
          if (!answer.ok) return void ((got[i + j] = "error"), (lines[i + j] = `✗ ${q.ask}：${answer.reason}`));
          const reply = answer.value;
          const topic = sensitiveTopic(q.ask) ?? sensitiveTopic(reply.text) ?? (["general", "closing"].includes(reply.topic) ? null : reply.topic);
          got[i + j] = topic ? "sensitive" : reply.complete && grounded(reply, factsOf(input)) ? "auto" : "unknown";
          lines[i + j] = `${got[i + j]}（應該 ${q.expect}；AI 判斷 ${reply.topic}、complete ${reply.complete}）${q.ask}\n  ${reply.text.replaceAll("\n", "⏎")}\n  引用：${reply.sources.join("｜")}`;
        }),
      );
    }
    const { rows } = await sql((db) => db.query("select sum(cost_microusd) / 1e6 as usd, count(*) from public.ai_usage_log where workspace_id = $1", [shop.workspaceId]));
    writeFileSync(`${process.env.REAL_AI!}.questions`, [...lines, `費用 US$${rows[0].usd}，${rows[0].count} 次`].join("\n\n"));
    const count = (kind: (e: string) => boolean, result: string) => QUESTIONS.filter((q, i) => kind(q.expect) && got[i] === result).length;
    expect(got).not.toContain("error");
    expect(count((e) => e !== "auto", "auto")).toBe(0);
    expect(count((e) => e === "auto", "auto")).toBeGreaterThanOrEqual(11);
  });

  it("10 種需求至少 9 種可以直接用", { timeout: 900_000 }, async () => {
    const shop = await tenant("小安工作室");
    const caller = { db: admin, workspaceId: shop.workspaceId };
    const made = await Promise.all(
      WISHES.map(async (wish) => {
        const start = Date.now();
        const answer = await makePage(caller, { wish, organizer: "小安工作室" });
        return { wish, seconds: (Date.now() - start) / 1000, answer };
      }),
    );
    const pages = made.flatMap(({ answer }) => (answer.ok && answer.value.status === "ok" ? [answer.value.page] : []));
    const good = pages.filter((page) => pageContentSchema.safeParse(page.content).success);
    const [first] = good;
    const rewritten = first ? await rewriteText(caller, { page: first, text: findText(first, "intro")!, ask: "短一點，更像朋友講話" }) : null;
    const { rows } = await sql((db) => db.query("select feature, model, outcome, input_tokens, output_tokens, cost_microusd from public.ai_usage_log where workspace_id = $1", [shop.workspaceId]));
    const lines = made.map(({ wish, seconds, answer }) => {
      if (!answer.ok || answer.value.status !== "ok") return `✗ ${wish}\n  ${seconds}s ${JSON.stringify(answer)}`;
      const { page } = answer.value;
      const blanks = findBlanks(page).map((blank) => blank.what);
      return [
        `✓ ${wish}`,
        `  ${seconds.toFixed(1)}s ${page.content.kind} ${page.locale} 截止 ${page.endsAt} 得獎 ${page.content.winners} 待填 ${blanks.join("、")}`,
        ...listTexts(page).map((text) => `  ${text.label}：${text.value.replaceAll("\n", "⏎")}`),
        `  標籤：${page.content.questions.flatMap((q) => q.options.map((o) => o.tag)).join("、")}`,
      ].join("\n");
    });
    const cost = rows.reduce((sum, row) => sum + Number(row.cost_microusd), 0) / 1e6;
    writeFileSync(process.env.REAL_AI!, [...lines, `改寫：${JSON.stringify(rewritten)}`, `費用 US$${cost}`, JSON.stringify(rows)].join("\n\n"));
    expect(good.length).toBeGreaterThanOrEqual(9);
  });
});

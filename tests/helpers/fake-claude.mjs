// 假的 Claude API，給測試用：照要求的格式回一份固定內容，不連外網、不花錢。
// 整合測試直接 import；瀏覽器測試用 node 執行這個檔案，聽 FAKE_CLAUDE_PORT。
import { createServer } from "node:http";

export const PAGE = {
  status: "ok",
  kind: "quiz",
  locale: "zh-TW",
  theme: "persimmon",
  title: "測測你適合哪種豆子",
  intro: "三個問題，幫你找到最合口味的豆子。",
  questions: [
    { prompt: "早上第一口想喝到什麼？", options: [{ label: "酸酸甜甜", tag: "", result: 0 }, { label: "厚厚的可可味", tag: "", result: 1 }] },
    { prompt: "你平常怎麼喝咖啡？", options: [{ label: "什麼都不加", tag: "", result: 0 }, { label: "加牛奶", tag: "", result: 1 }] },
  ],
  results: [
    { title: "淺焙派", body: "你喜歡明亮的果香，從衣索比亞的豆子開始。", tag: "淺焙" },
    { title: "深焙派", body: "你喜歡厚實的口感，拿鐵也撐得住。", tag: "深焙" },
  ],
  giftName: "沖煮筆記",
  thanks: "點下面的按鈕就能打開筆記，結帳輸入【填：折扣碼】還有優惠。",
  rules: "",
  winners: 1,
  endsOn: "",
};

/** 依要求的輸出格式決定回什麼 */
function defaultAnswer(body) {
  const fields = body.output_config?.format?.schema?.properties ?? {};
  const said = JSON.stringify(body.messages);
  if (said.includes("測試故障")) return { status: 500 };
  if (fields.questions) return { json: said.includes("測試看不懂") ? { ...PAGE, status: "unclear" } : PAGE };
  if (fields.text) return { json: { text: "三題就知道你的豆子。" } };
  const last = JSON.stringify(body.messages.at(-1));
  const known = JSON.stringify(body.system).includes("每天 10:00 開門");
  return { json: { topic: "general", sources: known ? ["每天 10:00 開門"] : [], complete: known && last.includes("幾點"), wants_human: false, reply: known && last.includes("幾點") ? "我們每天 10 點開門。" : "這題我確認一下，再回覆你。" } };
}

/** answer 回傳 { json }、{ text }、{ status }；另外可以帶 usage、stop_reason、delay（毫秒） */
export async function startFakeClaude({ port = 0, answer = defaultAnswer } = {}) {
  const requests = [];
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    if (req.method !== "POST") return void res.end("ok");
    const body = JSON.parse(raw);
    requests.push({ url: req.url, headers: req.headers, body });
    const reply = await answer(body, requests.length);
    if (reply.delay) await new Promise((resolve) => setTimeout(resolve, reply.delay));
    res.setHeader("content-type", "application/json");
    if (reply.status) {
      res.statusCode = reply.status;
      return void res.end(JSON.stringify({ type: "error", error: { type: "api_error", message: "fake" } }));
    }
    res.end(
      JSON.stringify({
        id: "msg_test",
        type: "message",
        role: "assistant",
        model: body.model,
        content: [{ type: "text", text: reply.text ?? JSON.stringify(reply.json) }],
        stop_reason: reply.stop_reason ?? "end_turn",
        stop_sequence: null,
        usage: { input_tokens: 1000, output_tokens: 500, cache_creation_input_tokens: null, cache_read_input_tokens: null, ...reply.usage },
      }),
    );
  });
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, requests, close: () => new Promise((resolve) => server.close(resolve)) };
}

if (process.env.FAKE_CLAUDE_PORT) await startFakeClaude({ port: Number(process.env.FAKE_CLAUDE_PORT) });

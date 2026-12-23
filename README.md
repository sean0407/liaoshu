# 聊熟

讓創作者與品牌用互動活動、留言與私訊認識粉絲，並能再聯絡他們的多租戶 SaaS。產品名稱集中在 `src/lib/brand.ts`，方案與價格在 `src/lib/plans.ts`（都是暫定值）。

## 現在做到哪裡

| 項目 | 狀態 |
| --- | --- |
| 註冊、登入、建立工作區（多租戶，資料以 RLS 隔離） | 完成 |
| 活動頁（`/p/<代碼>`）：粉絲在手機上回答問題、留 Email、點驗證信後進粉絲名單；商家填空編輯並即時試玩 | 完成，本機的信寄到 Mailpit；正式環境填 `SMTP_URL` 與 `MAIL_FROM` 後走 SMTP，寄信服務與網域還沒申請 |
| 粉絲名單、首頁本週新增與來源 | 完成 |
| 留言回覆：指定／全部貼文、關鍵字比對、排除字、標註人數、每人一次、多則公開回覆隨機 | 完成 |
| 留言後私訊活動頁：一次性連結把留言的帳號和粉絲留下的 Email 接成同一位；留言紀錄看得到每則結果，失敗可以重試 | 完成，真實帳號待驗證 |
| 私訊流程：訊息、按鈕、快速回覆、收集 Email／電話、條件判斷、貼標籤、轉真人 | 完成 |
| 私訊關鍵字規則、AI 私訊回覆（依商家知識回答，答不了轉真人） | 完成 |
| 顧客名單、標籤、CSV 匯出、收件匣（真人接手） | 完成 |
| 模擬測試：不連真實帳號，以相同格式的事件跑完整流程 | 完成，已實測 |
| 連結真實 Instagram／Facebook 帳號（OAuth、Webhook、發訊） | 程式已依 Meta 文件寫好，**尚未用真實帳號驗證**，見 `docs/meta-app-setup.md` |
| 連結 LINE 官方帳號、收發訊息、加好友與封鎖狀態 | 程式已依 LINE 文件寫好，**尚未用真實帳號驗證**，見 `docs/line-setup.md` |
| 連結 Threads，粉絲的回覆進收件匣、由真人公開回覆 | 程式已依 Threads 文件寫好，**尚未用真實帳號驗證** |
| 電子報與 LINE 消息、退訂、退信與檢舉時自動暫停 | 完成，正式的寄信服務還沒申請 |
| 抽獎、公開抽獎證明頁；粉絲自己查看、更正、刪除資料（`/me`） | 完成 |
| 免費額度、檢舉與停用、平台後台（`/admin`：每個客戶的進度、用量與 AI 費用） | 完成 |
| 線上付款 | 未做（由平台管理員在 `/admin` 手動調整方案） |
| 隱私權政策、服務條款、資料刪除說明頁，Meta 資料刪除回呼（`/api/meta/data-deletion`） | 完成，營運者資訊待填（`src/lib/brand.ts` 的 `LEGAL`），內容需法律審閱 |
| 商家在後台刪除單一顧客（處理顧客的資料刪除要求） | 完成 |
| 註冊信箱驗證、重寄驗證信、忘記密碼與重設密碼 | 完成 |
| 成員邀請、切換工作區 | 未做 |

## 本機啟動

需要 Node.js 22 以上與 Docker。

```bash
npm install
```

```bash
npm run setup
```

`setup` 會產生 `.env.local`（裡面的密鑰都是亂數，只給本機用）、啟動資料庫與測試信箱，並套用 `db/migrations`。資料庫 55622、資料介面 55621、測試信箱 55624，只開在本機。`META_*` 與 `ANTHROPIC_API_KEY` 可以不填：這時只能用模擬帳號，AI 回示範文字。

```bash
npm run dev
```

打開 http://localhost:3000 註冊帳號，驗證信會寄到測試信箱 http://127.0.0.1:55624 。

### 設定平台管理員

`/admin` 只有列在 `platform_admins` 的使用者能進。先註冊帳號，再在資料庫執行（本機可用 `psql postgres://postgres:postgres@127.0.0.1:55622/liaoshu`）：

```sql
insert into public.platform_admins (user_id)
select id from accounts.users where email = '你的登入 Email';
```

第一次進 `/admin` 前，要先到後台「設定 → 一般」開啟兩步驟驗證。

使用者的手機和備用碼都不見時，先確認是本人（請他用註冊的 Email 來信，並核對帳號裡的資料），再執行下面這行，他就能只用密碼登入：

```sql
delete from accounts.second_factors where user_id = (select id from accounts.users where email = '他的登入 Email');
```

## 常用指令

| 指令 | 用途 |
| --- | --- |
| `npm test` | 單元與整合測試（要先 `npm run setup`）。每次推上 GitHub，Actions 會自動跑全部檢查 |
| `npm run e2e` | 真瀏覽器測試：主要流程，以及每一頁塞大量假資料後在 320、375 寬度的版面（要先 `npm run build`；加 `E2E_TARGET=cloudflare` 改在 Workers 的執行環境跑，要先 `npm run cf:build`）。截圖在 `e2e-results/screens` |
| `SPEED=1 E2E_TARGET=cloudflare npx playwright test speed` | 對外頁面的速度與 SEO（Lighthouse 手機模式，每頁 3 次取中位數；要先 `npm run cf:build`）。加 `SPEED_RUNS=1` 只跑一次 |
| `npm run launch:check` | 列出正式公開前還缺什麼，做法見 `docs/deploy.md`「開放搜尋收錄」 |
| `npm run typecheck` | 型別檢查 |
| `npm run lint` | ESLint |
| `npm run build` | 正式版建置 |
| `npm run db:types` | 改了 migration 後重新產生 `src/lib/database.types.ts` |
| `npx next typegen` | 新增路由後重新產生 `PageProps`／`LayoutProps` 型別 |
| `npm run db:migrate` | 套用新增的 migration。已套用的檔案不能再改，要改就新增一個 |
| `npm run db:deploy` | 把 migration 套用到 `DATABASE_URL` 指定的正式資料庫；其他指令都只會動本機 |
| `npm run db:reset` | 清空本機資料庫重來 |

## 架構

```
Meta Webhook ─┐
              ├─ parseWebhook ─ webhook_events（去重）─ 引擎 ─ messages（佇列）─ 送出
模擬測試 ─────┘                                              └ 模擬帳號：直接標記為已模擬
```

- `src/lib/pages/`：活動頁。`types.ts` 內容格式、`entries.ts` 送出與驗證（驗證過才建立粉絲）。
- `src/i18n/`：`fan.ts` 粉絲看到的文字（中、英），`app.ts` 後台文字，`site.ts` 產品首頁，`privacy.ts` 隱私權政策。新增的畫面文字放這裡。
- `worker.mjs`：Cloudflare Workers 的進入點，網頁與排程都從這裡進來。
- `src/lib/email/send.ts`：寄信的唯一出口（正式用 Cloudflare 寄信或 SMTP、本機用 Mailpit）。沒設定好時活動不能上線。
- `src/lib/meta/`：Webhook 驗簽與解析、訊息格式轉換、Graph API 呼叫、OAuth。
- `src/lib/engine/`：`match.ts` 關鍵字比對、`process.ts` 事件處理（留言回覆、私訊規則、流程、AI）、`deliver.ts` 送出佇列。
- `src/lib/flow/`：流程資料格式（`types.ts`）、執行器（`runner.ts`）、內建範本（`templates.ts`）。
- `src/lib/ai/claude.ts`：呼叫 Claude 的唯一入口。先在資料庫預留最壞情況的費用，超過全平台每月上限（`AI_MONTHLY_LIMIT_USD`，預設 50 美元）就不呼叫；完成後改記實際費用。
- `src/lib/ai/page.ts`：一句話做活動、請 AI 改一段字（`claude-sonnet-5-5`）。`tests/real-ai.test.ts` 會用真的 Claude 做 10 種需求，要花錢，平常不跑。
- `src/lib/ai/reply.ts`：AI 回覆，預設模型 `claude-haiku-5-5`，可用 `AI_MODEL` 環境變數改。每次呼叫的 token 用量記在 `ai_usage_log`，平台後台 `/admin` 顯示本月加總與估算成本（定價在 `src/lib/ai/pricing.ts`）。
- `src/app/actions/`：所有伺服器動作。`src/app/api/`：Webhook（Meta、LINE）、排程、Meta 授權。
- `src/lib/accounts.ts`、`db/migrations/*_accounts.sql`：帳號、登入與重設密碼。密碼比對在資料庫裡做，表格不對外。
- `src/lib/db/`：資料庫連線。走 HTTP（Neon Data API，本機用 PostgREST），每次帶伺服器簽的短效憑證。`userDb` 受 RLS 限制，`adminDb` 不受限制。
- `db/migrations/`：資料表、RLS、欄位權限。登入者只能經由 RLS 讀寫自己工作區的資料；存取權杖、Webhook 事件、平台管理員表只有伺服器能碰。
- 活動的啟用狀態不開放客戶端直接寫入，一律經過伺服器檢查方案上限後才更新。
- 方案用量（留言觸發、AI 回覆）記在 `usage_counters`，只有伺服器能累加；刪除活動、帳號或對話紀錄不會讓用量歸零。額度只計真實帳號，模擬帳號的 AI 另有每月試用上限（`SIMULATED_AI_MONTHLY`）。

這個專案用的 Next.js 16 與舊版差異不小，寫程式前先看 `AGENTS.md` 與 `node_modules/next/dist/docs/`。

## 部署（Cloudflare＋Neon）

步驟見 `docs/deploy.md`。還沒有實際部署過。

- Meta App 設定與審查：照 `docs/meta-app-setup.md`；送審的英文說明、影片腳本與問卷回答在 `docs/meta-review.md`。

## 已知限制

- 真實帳號的收發尚未驗證。要逐一確認的地方列在 `docs/meta-app-setup.md` 第六節與 Threads 一節、`docs/line-setup.md`。
- 平台規則：留言觸發的私訊只能送一則，顧客回應後 24 小時內才能繼續對話；不能主動傳訊給沒互動的人。
- Instagram 要顧客傳過訊息後才查得到是否已追蹤；Facebook 粉專沒有追蹤狀態，流程裡的「是否已追蹤」一律視為是。
- 每個帳號目前只能有一個工作區（還沒有切換工作區與邀請成員的功能；成員角色的權限檢查要在加入邀請功能時一併補上）。
- 一個 Instagram 帳號或粉專只能連結在一個工作區。已被別的工作區連結時新工作區連不上，目前要由平台管理員人工處理，沒有轉移流程。
- 防機器人用自己寫的運算題（`src/lib/proof-of-work.ts`）加上次數限制，不靠外部服務。擋得住一般的大量灌水，擋不住願意花運算成本的人；真的被盯上時再加 Cloudflare Turnstile。
- CSV 匯出一次最多 5,000 筆，超過的部分不會匯出。
- 事件重試與訊息補送完全靠 `/api/cron/process`，部署時一定要設定排程。

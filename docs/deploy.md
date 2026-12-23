# 部署：Cloudflare Workers＋Neon

第一次照順序做；之後每次更新只要做最後一段。網站和資料庫都放在免費方案內。

## 第一次

1. **Cloudflare**：登入 `npx wrangler login`，再部署一次空的版本，取得網址（`https://liaoshu.<帳號>.workers.dev`）：

   ```bash
   npm ci && node scripts/no-env-files.mjs && npm run cf:build && npx wrangler deploy
   ```

   請在乾淨的 clone 裡執行。建置會把 `.env.local` 這類檔案的值一起打包，第二個指令看到就會停下來。

2. **密鑰**（只做一次，不會顯示在畫面上）：

   ```bash
   node scripts/new-secrets.mjs | npx wrangler secret bulk
   ```

   裡面也包含手機通知要用的 `VAPID_PRIVATE_KEY`；之後不要換，換了大家要重新開啟通知。

   Meta 的 `META_*` 與 `ANTHROPIC_API_KEY`（全平台每月上限預設 50 美元，用 `AI_MONTHLY_LIMIT_USD` 改）之後用 `npx wrangler secret put <名稱>` 個別加入，沒加時相關功能不開放。

3. **Neon**：建立專案（新加坡、Postgres 17），啟用 Data API：
   - 驗證方式選自己的 JWKS，網址填 `https://<網站>/api/auth/jwks`，Audience 填 `liaoshu-db`。
   - 「Grant public schema access」要關掉，權限由 migration 決定。
4. **GitHub**：在 repo 的 Settings → Environments 建立 `production`，加入：
   - Secrets：`CLOUDFLARE_API_TOKEN`（範本選 Edit Cloudflare Workers）、`CLOUDFLARE_ACCOUNT_ID`、`DATABASE_URL`（Neon 的直連網址，主機名稱不能有 `-pooler`）。
   - Variables：`APP_URL`、`DATA_API_URL`（結尾是 `/rest/v1`）、`MAIL_FROM`。
   - **Deployment branches 選「Selected branches」，只允許 `main`**，並替 `main` 加上保護規則。少了這一步，任何有寫入權限的人都能在自己的分支改寫部署流程、拿到這些密鑰。有其他協作者時，再加上 Required reviewers。
5. **寄信**：用 [Resend](https://resend.com)。Cloudflare 的 Email Service 規定只能寄交易信，不能寄電子報。
   - 在 Resend 驗證寄件網域，建立只能寄信（Sending access）的 API key，用 `npx wrangler secret put RESEND_API_KEY` 加入。`MAIL_FROM` 要用這個網域的地址。
   - 電子報的寄件地址設在 `NEWSLETTER_FROM`，沒設就不開放電子報。用另一個子網域（例如 `news.` 開頭），有人檢舉時才不會拖累驗證信；Resend 免費方案只能驗證一個網域，升級後再分開。
   - Webhooks 加入 `https://<網站>/api/webhooks/resend`，勾選 `email.bounced`、`email.complained`、`email.suppressed`，把簽章密鑰用 `npx wrangler secret put RESEND_WEBHOOK_SECRET` 加入。沒設這個就收不到退信與檢舉，網站不會開放電子報。
   - 免費方案每天 100 封、每月 3,000 封，全部客戶共用；所以電子報一天最多寄 `NEWSLETTER_DAILY_LIMIT` 封（沒設是 50），其他的留給驗證信，沒寄完的隔天接著寄。升級方案後調高。開放給客戶用之前要評估升級。
   - **還沒有能寄給任何人的寄信服務之前，不要對外開放註冊**，別人會收不到驗證信。
6. 執行下面的「更新」，再把自己的帳號設成平台管理員（README「設定平台管理員」，在 Neon 的 SQL Editor 執行）。

## 更新

`scripts/publish.sh "說明"` 推到 `dev`，CI 全過後用 `scripts/publish.sh --release` 把同一版推到 `main`，再到 Actions 頁對 `main` 執行「部署」。它會先檢查設定、套用 migration、部署，再確認網站正常而且就是這一版；不正常就自動退回上一版。

## 出問題時

- 手動退回上一版：`npx wrangler rollback`。migration 不會退回，所以每個 migration 都要讓前一版程式也能跑。
- `/api/health` 回 503：資料庫連不上，或有設定沒填。原因寫在 Logs。Neon 免費方案每月的運算時數用完會停到下個月。
- 被大量亂點、耗用額度時：在 Cloudflare 的 Security → WAF 加一條 Rate limiting rule（免費方案有一條）。
- 錯誤紀錄：Cloudflare 後台 → Workers → liaoshu → Logs。排程失敗也在那裡。
- 換簽章金鑰：`AUTH_SIGNING_KEY` 換掉的瞬間，Neon 可能還留著舊的公鑰，網站會有幾分鐘連不上資料庫，挑離峰時間做。

## 免費方案的限制

| 項目 | 免費上限 |
| --- | --- |
| Workers | 每天 10 萬次請求；每次請求 10 毫秒運算、50 次對外連線。排程與 Webhook 會自己分段；升級付費版後把 `SUBREQUEST_LIMIT` 設成 900 |
| 排程 | 每 30 分鐘一次（再密會用掉 Neon 的時數） |
| Neon | 每月 100 CU 小時、每個專案 1 GB |

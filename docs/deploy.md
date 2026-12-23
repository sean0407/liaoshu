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
   - Variables：`APP_URL`、`DATA_API_URL`（結尾是 `/rest/v1`）、`MAIL_FROM`。正式公開時再加 `OFFICIAL_URL`，見「開放搜尋收錄」。
   - **Deployment branches 選「Selected branches」，只允許 `main`**，並替 `main` 加上保護規則。少了這一步，任何有寫入權限的人都能在自己的分支改寫部署流程、拿到這些密鑰。有其他協作者時，再加上 Required reviewers。
5. **寄信**：用 [Resend](https://resend.com)。Cloudflare 的 Email Service 規定只能寄交易信，不能寄電子報。
   - 在 Resend 驗證寄件網域，建立只能寄信（Sending access）的 API key，用 `npx wrangler secret put RESEND_API_KEY` 加入。`MAIL_FROM` 要用這個網域的地址。
   - 電子報的寄件地址設在 `NEWSLETTER_FROM`，沒設就不開放電子報。用另一個子網域（例如 `news.` 開頭），有人檢舉時才不會拖累驗證信；Resend 免費方案只能驗證一個網域，升級後再分開。
   - Webhooks 加入 `https://<網站>/api/webhooks/resend`，勾選 `email.bounced`、`email.complained`、`email.suppressed`，把簽章密鑰用 `npx wrangler secret put RESEND_WEBHOOK_SECRET` 加入。沒設這個就收不到退信與檢舉，網站不會開放電子報。
   - 免費方案每天 100 封、每月 3,000 封，全部客戶共用；所以電子報一天最多寄 `NEWSLETTER_DAILY_LIMIT` 封（沒設是 50），其他的留給驗證信，沒寄完的隔天接著寄。升級方案後調高。開放給客戶用之前要評估升級。
   - **還沒有能寄給任何人的寄信服務之前，不要對外開放註冊**，別人會收不到驗證信。
6. 執行下面的「更新」，再把自己的帳號設成平台管理員（README「設定平台管理員」，在 Neon 的 SQL Editor 執行）。

## 開放搜尋收錄

測試網址整站不收錄。先看還缺什麼（`MONITOR_SECRET` 是「來訪數與監控」第 2 步那一個）：

```bash
APP_URL=<目前的網址> MONITOR_SECRET=<密鑰> OFFICIAL_URL=https://<正式網域> npm run launch:check
```

必要的項目沒有全部做到時，部署流程會停下來，不會開放收錄。都做到之後：

1. 在 Cloudflare 把網域接到這個 Worker；`src/lib/brand.ts` 的營運者資訊填齊，並已經部署過一次。
2. 到 Cloudflare 的「AI Crawl Control」確認沒有打開「封鎖 AI 爬蟲」或「代管 robots.txt」。打開的話會蓋過網站自己的規則，AI 搜尋就讀不到了。
3. 到 GitHub 的 Variables 把 `APP_URL` 和 `OFFICIAL_URL` 都設成 `https://<正式網域>`，重新部署（建置時就會決定，只改設定不重新建置沒有用）。
4. 到 [Google Search Console](https://search.google.com/search-console) 驗證網域，送出 `https://<正式網域>/sitemap.xml` 和 `https://<正式網域>/p/sitemap.xml`。

規則寫在 `src/lib/site.ts`：允許搜尋與 AI 搜尋引用，拒絕拿去訓練模型。分享預覽圖用 `node scripts/og-images.mjs <網址>` 產生。

## 更新

`scripts/publish.sh "說明"` 推到 `dev`，CI 全過後用 `scripts/publish.sh --release` 把同一版推到 `main`，再到 Actions 頁對 `main` 執行「部署」。它會先檢查設定、套用 migration、部署，再確認網站正常而且就是這一版；不正常就自動退回上一版。

## 來訪數與監控

平台管理的來訪數、排程與錯誤的狀態都記在 Cloudflare 的 Workers Analytics Engine（免費版每天可寫 10 萬筆、保留 3 個月），不經過資料庫。部署時如果說還沒啟用，先到 Cloudflare 後台的 Workers → Analytics Engine 按啟用。

1. 到 Cloudflare 的 [API Tokens](https://dash.cloudflare.com/profile/api-tokens) 建立一個只有「Account → Account Analytics → Read」的 token，加入 Worker：`npx wrangler secret put CLOUDFLARE_ANALYTICS_TOKEN`、`npx wrangler secret put CLOUDFLARE_ACCOUNT_ID`。
2. 產生監控用的密鑰（`openssl rand -hex 32`），兩邊放同一個：`npx wrangler secret put MONITOR_SECRET`，以及 GitHub repo 的 Settings → Secrets and variables → Actions → Secrets 的 `MONITOR_SECRET`。
3. 在同一頁的 Variables 加入 `MONITOR_URL`（網站網址）。之後每 15 分鐘檢查一次；網站打不開、排程停了、錯誤突然變多時，會開一個 issue 指派給你，恢復時自動關閉。repo 的擁有者要是個人帳號，組織不能被指派。
4. 等排程跑過一次（最多半小時），到 Actions 的「監控」按 Run workflow，紀錄最後要顯示「一切正常」，也要收到「測試通知」的信。收不到的話，到 GitHub 的 Settings → Notifications 打開 Email。做到這一步之前，網站可能會先寄一封「監控停了」，跑完就會收到恢復的信。

監控每次檢查完會向網站回報。超過 3 小時沒收到，網站會寄信給平台管理員：可能是執行失敗，或公開的 repo 60 天沒有活動，GitHub 把排程停用了。

GitHub 的排程是盡力而為，忙的時候會延遲。一般情況下，出事後一小時內會通知；上線後第一週看一下「監控」的實際間隔，常常超過 30 分鐘的話，再考慮換成專門的監控服務。監控看不到超過運算時間而被 Cloudflare 中止的請求，這要到 Workers 的 Metrics 看。

排程只會執行預設分支（main）上的版本。

## 備份

每天備份整個資料庫，先加密才離開執行的機器，保留 14 天。放在另一個**不公開**的 GitHub repo：不用綁信用卡、不會因為 60 天沒活動被停用、到期自動刪除。

1. 在自己的電腦執行 `node scripts/backup-key.mjs`。解密金鑰存進 Bitwarden，不要放在 GitHub、雲端硬碟或對話裡；弄丟就打不開任何備份。
2. 建立一個不公開的 repo（例如 `liaoshu-backup`），把 `docs/backup-workflow.yml` 放成它的 `.github/workflows/backup.yml`。
3. 在那個 repo 加入 Secret `DATABASE_URL`（Neon 的直連網址），以及 Variables `BACKUP_RECIPIENT`（公鑰）、`SOURCE_REPO`（這個程式碼 repo，`<擁有者>/<repo>`）、`SOURCE_COMMIT`（目前 main 的完整 commit 編號；之後改過 `scripts/backup.mjs` 或 `scripts/lib/backup.mjs` 才需要更新）。
4. 手動執行一次，確認 Artifacts 裡有檔案。不公開的 repo 免費有 500 MB 空間，單份超過 35 MB 時要縮短保留天數或加購。之後超過 26 小時沒有新的備份，網站會寄信給平台管理員。

**還原**（建議每季演練一次，還原到新的空資料庫，不要動正式的）：

1. 電腦上要有 Docker，並在程式碼資料夾執行過 `npm ci`。從 Actions 下載備份檔，把解密金鑰暫存成一個只有自己讀得到的檔案。
2. 建立新的 Neon 專案，照「第一次」的第 3 步啟用 Data API，再執行：

   ```bash
   DATABASE_URL=<新資料庫的直連網址> BACKUP_IDENTITY_FILE=<金鑰檔> node scripts/restore.mjs <備份檔>
   ```

   它會逐表核對筆數，資料庫裡已經有表格時會停止。備份當時還沒送出的訊息與電子報會停掉，不會重送；所有人都會登出，要重新登入。
3. 對新資料庫執行 `npm run db:deploy`，補上之後的 migration。
4. 備份之後才刪除的帳號與粉絲會跟著回來。執行下面的指令，照網站留下的紀錄再刪一次；備份之後換過密碼，或開啟、關閉過兩步驟驗證的帳號，舊密碼會失效，要用「忘記密碼？」重新設定（後者的兩步驟驗證也要重新開啟，包括平台管理員，請盡快自己先做）（token 用「來訪數與監控」第 1 步那一個）：

   ```bash
   DATABASE_URL=<新資料庫的直連網址> CLOUDFLARE_ACCOUNT_ID=<帳號 ID> CLOUDFLARE_ANALYTICS_TOKEN=<token> node scripts/erase-again.mjs <備份檔>
   ```

   舊的資料庫還連得上的話，改用 `OLD_DATABASE_URL=<舊資料庫的直連網址>` 代替兩個 `CLOUDFLARE_` 設定：紀錄和刪除是同一筆交易寫下的，最完整。只能用 Cloudflare 的紀錄時，中間少了任何一批，指令會停下來；但最後一批看不出有沒有少，資料庫壞掉前半小時內的刪除也可能還沒送到，要核對那段時間的客服信。

   備份之後才退訂的人也會恢復成可以聯絡，發電子報前先在 Resend 的 Suppressions 核對。
5. 換掉三個地方的資料庫網址：GitHub `production` 的 `DATA_API_URL` 和 `DATABASE_URL`，以及備份 repo 的 `DATABASE_URL`。部署後，手動執行一次備份，確認備份的是新的資料庫。
6. 刪掉電腦上的備份檔與金鑰檔。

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

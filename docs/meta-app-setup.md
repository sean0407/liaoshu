# Meta App 申請與審查步驟

要讓客戶連結真實的 Instagram、Facebook 帳號，平台要有一個通過審查的 Meta 開發者 App。照順序做。Meta 後台的畫面與名稱常改，找不到同名選項時以官方文件為準：https://developers.facebook.com/docs/

這些步驟都要用你自己的 Meta 帳號操作（建立帳號、同意條款、送審），對應的網址與程式已經準備好。程式依 2026 年 12 月的官方文件寫成，還沒有用真實帳號驗證過。

## 一、事前準備

- [ ] 正式網址（HTTPS）。授權導回與 Webhook 都不接受 localhost。
- [ ] 一個 Facebook 個人帳號（開啟雙重驗證），到 https://developers.facebook.com 註冊成開發者。
- [ ] 一個 Meta 商業資產管理組合（Business portfolio），並完成**商家驗證**（要公司或商業登記文件）。要開放給其他商家使用，這是必要條件，審核要數天到數週，最先送。
- [ ] 測試用資產：一個 Facebook 粉專；一個**公開**的 Instagram 專業帳號（商業或創作者），不必綁定粉專。另外準備一個一般帳號來留言。
- [ ] 在 `src/lib/brand.ts` 的 `LEGAL` 填入營運者名稱、聯絡 Email、資料存放地區，並請法律專業人士審閱 `/privacy`、`/terms`、`/data-deletion`。沒填時頁面會顯示「草稿」提醒。

## 二、建立 App

- [ ] 建立 App，類型選商業（Business），掛在上面的商業資產管理組合底下。Instagram 的登入方式要求 App 屬於一個商業資產管理組合。
- [ ] 加入產品：Facebook Login for Business、Webhooks、Messenger、Instagram。
- [ ] 基本設定填 App 網域、圖示、類別，以及：
  - 隱私權政策：`https://<你的網域>/privacy`
  - 服務條款：`https://<你的網域>/terms`
  - 資料刪除回呼網址：`https://<你的網域>/api/meta/data-deletion`
- [ ] Facebook Login for Business 的「有效的 OAuth 重新導向 URI」：`https://<你的網域>/api/meta/callback`

## 三、建立兩個登入設定（Configuration）

Instagram 和 Facebook 分開授權，商家只看得到自己要連的平台。權限寫在設定裡，不在網址上。在 Facebook Login for Business 的「設定」（Configurations）各建一個：

| | Instagram | Facebook 粉專 |
| --- | --- | --- |
| 登入類型 | Instagram（Unified Login） | 一般 |
| 權杖類型 | 商家整合系統使用者權杖 | 使用者權杖 |
| 權杖期限 | 永久；只有 60 天可選也可以用，到期前 14 天後台會提醒商家重新連結 | 由平台決定 |
| 資產 | Instagram 帳號 | 粉絲專頁 |
| 權限 | `instagram_basic`、`instagram_manage_comments`、`instagram_manage_messages`、`business_management` | `pages_show_list`、`pages_manage_metadata`、`pages_read_engagement`、`pages_read_user_content`、`pages_manage_engagement`、`pages_messaging`、`business_management` |

- [ ] 兩個設定的編號（Configuration ID）填進環境變數 `META_IG_CONFIG_ID`、`META_FB_CONFIG_ID`。只填一個時，只開放那個平台。

## 四、設定 Webhook

- [ ] 回呼網址：`https://<你的網域>/api/webhooks/meta`
- [ ] 驗證權杖：自己產生一段隨機字串，同時填進 Meta 後台與 `META_WEBHOOK_VERIFY_TOKEN`。
- [ ] 訂閱欄位：
  - Page：`feed`、`messages`、`messaging_postbacks`
  - Instagram：`comments`、`live_comments`、`messages`、`messaging_postbacks`

商家連結帳號時，程式會自動替那個帳號訂閱；上面這一步是 App 層級，要手動設定一次。

## 五、填環境變數

用 `npx wrangler secret put <名稱>` 加到 Cloudflare，不要寫進程式碼或聊天：

| 變數 | 來源 |
| --- | --- |
| `META_APP_ID`、`META_APP_SECRET` | App 基本設定（密鑰同時用來驗證 Webhook 簽章） |
| `META_WEBHOOK_VERIFY_TOKEN` | 第四步自己產生的字串 |
| `META_IG_CONFIG_ID`、`META_FB_CONFIG_ID` | 第三步 |

填好後，後台「社群帳號」頁才會出現「連結 Instagram」「連結 Facebook 粉專」。

## 六、送審前先自己驗證

**留言通知有限制：App 要切換成上線（Live）、取得進階存取權（Advanced Access）、而且 Instagram 帳號是公開的，Meta 才會送留言事件。** 開發中的 App 能驗證的，只有連結帳號和私訊，而且只限在 App 裡有角色的人（管理員、開發人員、測試人員）。

審查前可以驗證：

- [ ] 連結 Instagram：不需要粉專，選的帳號出現在清單裡。取消授權、一個都沒選時，後台的說明要對。
- [ ] 連結 Facebook 粉專。
- [ ] 建立留言回覆時，「指定貼文」列得出最近的貼文。
- [ ] 私訊關鍵字、按鈕、收集 Email 的流程走得完；「追蹤後領取」追蹤前後結果不同。
- [ ] 在「社群帳號」移除帳號後，不再收到它的事件。
- [ ] 到 Facebook 的設定移除 App 授權，再傳一則私訊：帳號狀態變成「授權已失效，請重新連結」。
- [ ] 移除 App 並要求刪除資料：回呼有收到、帳號從後台消失，確認碼在 `/data-deletion` 查得到。Instagram 這種登入拿到的是系統使用者編號，**要特別核對**回呼送來的 `user_id` 和 `channel_grants` 記下的是不是同一個；不是的話要改程式。

取得進階存取權後驗證：

- [ ] 用沒有角色的帳號在 Instagram 貼文留言：有公開回覆，也收到私訊。
- [ ] 私訊裡的活動連結打得開，留下信箱並驗證後，「粉絲名單」那位粉絲底下看得到 Instagram 帳號。
- [ ] Instagram 若拒絕帶按鈕的留言私訊，程式會改送純文字加網址，確認兩種都看得懂。
- [ ] Facebook 粉專貼文留言同樣測一輪；粉絲再回一則訊息，後台仍是同一位（留言者和私訊的 ID 要相同）。
- [ ] 「留言紀錄」每則都有結果；把私訊權限關掉再留言，看得到失敗原因，恢復後按「重試」只補送私訊。

照文件推論、還沒驗證的地方：`/me/assigned_instagram_accounts` 的回應格式、換權杖時要不要帶導回網址（程式先不帶，失敗再帶一次）、登入網址帶 `state` 會不會原樣送回、Instagram 留言私訊能不能帶按鈕。

## 七、送審（App Review）

第三步的每個權限都要申請進階存取權：

| 權限 | 用途（送審時照實說明） |
| --- | --- |
| `instagram_basic` | 取得商家選擇的 Instagram 帳號、列出貼文供商家挑選 |
| `instagram_manage_comments` | 讀取與回覆 Instagram 留言 |
| `instagram_manage_messages` | 留言後私訊、回覆 Instagram 私訊 |
| `pages_show_list` | 列出商家管理的粉專 |
| `pages_manage_metadata` | 替粉專訂閱 Webhook |
| `pages_read_engagement` | 列出粉專貼文供商家挑選 |
| `pages_read_user_content` | 讀取粉絲在粉專貼文的留言 |
| `pages_manage_engagement` | 公開回覆粉專貼文的留言 |
| `pages_messaging` | 留言後私訊、透過 Messenger 回覆 |
| `business_management` | 存取商業資產管理組合底下的帳號 |

- [ ] 每個權限寫一段用途說明，並錄一段操作影片：登入、連結帳號、設定留言回覆、粉絲留言後收到回覆，畫面要看得到該權限在哪一步被用到。
- [ ] 提供審查人員可登入的測試帳號與操作步驟。
- [ ] 填寫資料處理問卷（資料存在哪裡、誰能存取、如何刪除）。
- [ ] Meta 可能另外要求技術供應商的「存取權驗證」，後台有提示時照做。
- [ ] 審查被退回很常見，依退回理由補影片或說明後重送。

## 八、上線

- [ ] 審查通過後，把 App 切換成上線模式，做完第六步的後半。
- [ ] 找一兩個願意試用的客戶，用他們的帳號再走一次。
- [ ] 平台政策：不可主動傳訊給沒有互動的人；一則留言只能私訊一次，而且要在 7 天內；24 小時窗口外不能再傳。程式已經照做，行銷文案也不要承諾做得到。

## Threads（選做，可以晚一點再開）

Threads 只有公開回覆，官方沒有私訊。粉絲回覆貼文會進收件匣，由真人公開回覆。

- [ ] 在同一個 App 加入「存取 Threads API」用途，權限選 `threads_basic`、`threads_read_replies`、`threads_manage_replies`、`threads_content_publish`。
- [ ] 用途的設定頁：
  - 有效的 OAuth 重新導向 URI：`https://<你的網域>/api/meta/callback`
  - 資料刪除要求網址：`https://<你的網域>/api/meta/data-deletion`
- [ ] 即時通知（Webhooks）：回呼網址 `https://<你的網域>/api/webhooks/threads`，驗證權杖和 `META_WEBHOOK_VERIFY_TOKEN` 相同，訂閱 `replies`。
- [ ] 「應用程式設定 → 基本資料」裡 Threads 自己的編號與密鑰，填進 `THREADS_APP_ID`、`THREADS_APP_SECRET`。
- [ ] 審查前先把自己的帳號加成 Threads 測試人員（應用程式角色 → 新增人員），再到 Threads 的「設定 → 網站權限」接受。

要用真實帳號核對的地方（官方文件沒寫清楚）：

- [ ] 通知的簽章用哪一組密鑰。程式兩組都收。
- [ ] 通知裡 `root_post.owner_id` 和連結時拿到的帳號編號是不是同一個；不是的話收件匣不會出現，要改 `src/lib/threads/webhook.ts`。
- [ ] 沒有進階存取權時收不收得到通知。文件說技術供應商要先取得進階存取權。
- [ ] 授權失效時回的錯誤代碼，帳號有沒有變成「請重新連結」。
- [ ] 附活動連結的回覆，連結點得開。

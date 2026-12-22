# Meta App 申請與審查步驟

要讓客戶連結真實的 Instagram／Facebook 帳號，平台要有一個通過審查的 Meta 開發者 App。這份清單照順序做。Meta 後台的畫面與名稱常改，找不到同名選項時以官方文件為準：https://developers.facebook.com/docs/

這些步驟都要用你自己的 Meta 帳號操作（建立帳號、同意條款、送審），程式這邊已經準備好對應的網址與設定。

## 一、事前準備

- [ ] 正式網址（HTTPS）。Meta 的授權導回與 Webhook 都不接受 localhost；開發期可以先用部署好的預覽網址或通道工具。
- [ ] 一個 Facebook 個人帳號（開啟雙重驗證），用來登入 https://developers.facebook.com 並註冊成開發者。
- [ ] 一個 Meta 商業資產組合（Business portfolio），並完成**商家驗證**（需要公司登記文件、地址、電話等）。要拿到「進階存取權」讓其他商家使用，商家驗證是必要條件，審核需要數天，建議最先送。
- [ ] 測試用資產：一個 Facebook 粉專，加上一個已切換成專業帳號（商業或創作者）並綁定該粉專的 Instagram 帳號。
- [ ] 隱私權政策、服務條款、資料刪除說明三頁已做好（`/privacy`、`/terms`、`/data-deletion`）。送審前先在 `src/lib/brand.ts` 的 `LEGAL` 填入營運者名稱、聯絡 Email、資料存放地區，並請法律專業人士審閱內容；沒填時頁面上會顯示「草稿」提醒。

## 二、建立 App

- [ ] 在開發者後台建立 App，類型選商業用途（Business），掛在上面的商業資產組合底下。
- [ ] 加入產品：Facebook Login（或 Facebook Login for Business）、Webhooks、Messenger、Instagram。
- [ ] 基本設定：填 App 網域、App 圖示、類別，以及：
  - 隱私權政策網址：`https://<你的網域>/privacy`
  - 服務條款網址：`https://<你的網域>/terms`
  - 資料刪除：選「資料刪除回呼網址」，填 `https://<你的網域>/api/meta/data-deletion`。使用者在 Facebook 移除 App 並要求刪除資料時，程式會刪除他授權連結的帳號與相關資料，並回傳可在 `/data-deletion` 查詢的確認碼。若只能填說明網址，填 `https://<你的網域>/data-deletion`。
- [ ] Facebook Login 的「有效的 OAuth 重新導向 URI」填：`https://<你的網域>/api/meta/callback`

## 三、設定 Webhook

- [ ] 回呼網址：`https://<你的網域>/api/webhooks/meta`
- [ ] 驗證權杖：自己產生一段隨機字串，同時填進 Meta 後台與環境變數 `META_WEBHOOK_VERIFY_TOKEN`。
- [ ] 訂閱欄位：
  - Page：`feed`、`messages`、`messaging_postbacks`
  - Instagram：`comments`、`messages`、`messaging_postbacks`

客戶連結粉專時，程式會自動替該粉專訂閱 `feed`、`messages`、`messaging_postbacks`；App 層級的訂閱（上面這一步）要在後台手動設定一次。

## 四、填環境變數

在部署平台（Vercel）填入，不要寫進程式碼或聊天：

| 變數 | 來源 |
| --- | --- |
| `META_APP_ID` | App 基本設定 |
| `META_APP_SECRET` | App 基本設定（同時用來驗證 Webhook 簽章） |
| `META_WEBHOOK_VERIFY_TOKEN` | 第三步自己產生的字串 |

三個都填好後，後台的「社群帳號」頁才會出現「連結 Instagram／Facebook」按鈕。

## 五、開發模式下先自己驗證

App 在開發模式時，只有在 App 裡有角色的人（管理員、開發人員、測試人員）能授權，剛好用來驗證。用自己的測試粉專與 Instagram 帳號，逐項確認：

- [ ] 在「社群帳號」按連結，授權後粉專與 Instagram 帳號都出現在清單裡。
- [ ] 用另一個帳號在 Instagram 貼文留言關鍵字：有公開回覆、有收到私訊。
- [ ] 私訊裡的按鈕能顯示、能點。若 Instagram 拒絕帶按鈕的留言私訊，程式會改送純文字，確認顧客回文字後流程能接續。
- [ ] 點按鈕、回文字、收集 Email 的流程走得完；「追蹤後領取」在追蹤前後結果不同。
- [ ] Facebook 粉專貼文留言同樣測一輪。
- [ ] 私訊關鍵字規則與 AI 回覆（需要 `ANTHROPIC_API_KEY`）。
- [ ] 過幾天後確認權杖沒有過期、仍能發訊。
- [ ] 在「社群帳號」移除帳號後，不再收到該粉專的事件。

- [ ] Facebook 粉專：留言後收到私訊，再回一則訊息，確認後台只有一位顧客（留言者的 ID 與私訊的 ID 要是同一個）。若變成兩位顧客，留言觸發後「顧客回覆才繼續」的流程會接不起來，要回報修正。
- [ ] 到 Facebook 設定把 App 的授權移除，再讓顧客留言：後台的帳號狀態應該變成「授權已失效，請重新連結」。
- [ ] 在 Facebook 的「應用程式和網站」移除 App 並要求刪除資料：確認回呼有收到、帳號已從後台消失，Facebook 顯示的確認碼可以在 `/data-deletion` 查到「已完成刪除」。

以下幾點程式是照文件推論寫的，這一輪要特別留意，有出入就回報修正：粉專的 `instagram_business_account` 欄位、長效權杖交換、Instagram 留言私訊能否帶按鈕、Facebook 留言事件的欄位名稱。

## 六、送審（App Review）

程式會要求這些權限，每一項都要申請進階存取權：

| 權限 | 用途（送審時照實說明） |
| --- | --- |
| `pages_show_list` | 列出使用者管理的粉專供選擇 |
| `pages_manage_metadata` | 替粉專訂閱 Webhook |
| `pages_read_engagement` | 讀取粉專貼文的留言 |
| `pages_manage_engagement` | 公開回覆粉專貼文的留言 |
| `pages_messaging` | 透過 Messenger 回覆顧客 |
| `instagram_basic` | 取得粉專綁定的 Instagram 帳號 |
| `instagram_manage_comments` | 讀取與回覆 Instagram 留言 |
| `instagram_manage_messages` | 回覆 Instagram 私訊 |
| `business_management` | 存取商業資產組合底下的粉專 |

- [ ] 每個權限寫一段用途說明，並錄一段操作影片：從登入、連結帳號、設定活動，到顧客留言後實際收到回覆，畫面要看得到該權限在哪一步被用到。
- [ ] 提供審查人員可登入的測試帳號與操作步驟。
- [ ] 填寫資料處理相關問卷（資料存在哪裡、誰能存取、如何刪除）。
- [ ] 以技術供應商身分替其他商家管理資產，Meta 可能另外要求「存取權驗證」，後台有提示時照做。
- [ ] 審查被退回很常見，依退回理由補影片或說明後重送。

## 七、上線

- [ ] 審查通過後，把 App 切換成上線模式。
- [ ] 找一兩個願意試用的客戶，用他們的帳號再走一次第五步。
- [ ] 留意 Meta 的平台政策：不可主動傳訊給沒有互動的人；留言觸發的私訊只能送一則；24 小時窗口外不能再傳。這些限制程式已經照做，行銷文案也不要承諾做得到。

# Meta 審核送件資料

送審（App Review）要填的英文說明、影片腳本與測試步驟，直接複製使用。先做完 `docs/meta-app-setup.md` 第一到第六步，再來這裡。

- `<domain>` 換成正式網址，`<...>` 都要換掉。
- 說明只寫程式真的會做的事。之後改了功能，要一起改這裡，內容對不上會被退件。
- 審核人員看不懂中文，影片要加英文字幕或旁白，說明每一步按了什麼。

## 一、App 整體說明（App details）

> Liaoshu (聊熟) helps creators and small brands in Taiwan stay in touch with their fans. A business connects the Instagram professional account or Facebook Page it manages, chooses a post and a keyword, and writes the reply. When a fan comments that keyword, our app posts the public reply the business wrote and sends one private reply with the link to the business's activity page (a quiz, a gift or a draw). When the fan writes back, the conversation appears in the business's inbox, where a person can answer. A business can also set keyword answers for incoming messages, and can turn on an optional AI assistant. By default the assistant only drafts answers for a person to approve. If the business allows it, the assistant sends answers that are found in the information the business provided; anything else is left for a person. The first AI answer in a conversation says that it is automated, and a fan can ask for a person at any time.
>
> We only message people who commented on or messaged the business first. We send one private reply per comment, within 7 days, and we do not send messages outside the 24-hour window. We do not use Meta data for advertising and we do not sell it.

## 二、每個權限的用途

### Instagram

**instagram_basic**

> We use this permission to show the business which Instagram professional account it has connected (username) and to list its recent posts, so the business can choose which post an automatic reply applies to. We do not read media from accounts that the business has not connected.
>
> Where to see it: Accounts (社群帳號) after connecting, and Comment replies (留言回覆) → New → "Specific posts" (指定貼文).

**instagram_manage_comments**

> We receive new comments on the connected account's posts through webhooks and check whether they contain the keyword the business set. If they do, we post the public reply that the business wrote under that comment. Every comment we handled and its result is shown to the business.
>
> Where to see it: comment on the post with the keyword; the public reply appears under the comment, and the record appears in Comment replies → Records (留言紀錄).

**instagram_manage_messages**

> We use this permission to send one private reply to a person who commented with the keyword, to receive the messages that person sends back, and to answer them: a person replies from the inbox, or, if the business turned it on, a keyword answer or the AI assistant replies. Messages are only sent to people who contacted the business first and only inside the allowed messaging window.
>
> Where to see it: after the comment, the fan receives the private reply; when the fan answers, the conversation appears in Inbox (收件匣) and the business replies from there.

**business_management**

> Businesses often keep their Instagram accounts and Pages in a business portfolio. We need this permission so that the accounts the business selects in the login dialog are returned to us and can be connected. We do not create, change or delete anything in the portfolio.
>
> Where to see it: the login dialog, then the list of connected accounts.

### Facebook 粉專

**pages_show_list**

> We use this permission to list the Pages the person manages and selected in the login dialog, so they can be connected to our app.

**pages_manage_metadata**

> We use this permission to subscribe the connected Page to our webhook, so we are notified of new comments and messages. When the business removes the Page from our app, we remove the subscription. We do not change any Page settings.

**pages_read_engagement**

> We use this permission to list the Page's recent posts, so the business can choose which post an automatic reply applies to.

**pages_read_user_content**

> We use this permission to read the comments people leave on the connected Page's posts, so we can check whether a comment contains the keyword the business set.

**pages_manage_engagement**

> We use this permission to post the public reply that the business wrote under a matching comment.

**pages_messaging**

> We use this permission to send one private reply to a person who commented with the keyword, to receive the messages they send back, and to answer them: a person replies from the inbox, or, if the business turned it on, a keyword answer or the AI assistant replies. We only message people who contacted the Page first, inside the allowed messaging window.

`business_management` 用上面同一段。

### Threads（要開 Threads 時才送）

| 權限 | 英文說明 |
| --- | --- |
| `threads_basic` | We use this permission to identify the Threads account the business connects and show its username in our app. |
| `threads_read_replies` | We receive the replies people leave on the business's own threads and show them in the business's inbox. |
| `threads_manage_replies` | We use this permission so the business can answer a reply publicly from its inbox. Every answer is written and sent by a person. |
| `threads_content_publish` | Threads publishes an answer in two steps (create, then publish). We use this permission only for those answers; we never create standalone posts. |

## 三、影片腳本

錄兩支，Instagram 和 Facebook 各一支，每支 2–4 分鐘。用全新登出的瀏覽器開始錄，網址列要看得到正式網址，中間不要剪掉登入與授權畫面。

| 步驟 | 畫面 | 英文字幕 | 對應權限 |
| --- | --- | --- | --- |
| 1 | 打開 `https://<domain>`，用測試帳號登入 | The business signs in to Liaoshu. | |
| 2 | 「社群帳號」→「連結 Instagram」（或「連結 Facebook 粉專」），走完授權，權限清單停留 3 秒 | The business connects its account and grants the permissions. | `business_management`、`pages_show_list` |
| 3 | 回到「社群帳號」，看到帳號名稱 | The connected account is shown. The app subscribes to its webhooks. | `instagram_basic`、`pages_manage_metadata` |
| 4 | 「留言回覆」→ 新增，選「指定貼文」，選一則貼文 | The business picks one of its posts. | `instagram_basic`、`pages_read_engagement` |
| 5 | 填關鍵字 `gift`、公開回覆與活動頁，按啟用 | It sets a keyword, writes the replies and turns it on. | |
| 6 | 換手機，用另一個一般帳號在那則貼文留言 `gift` | A fan comments the keyword. | `instagram_manage_comments`、`pages_read_user_content` |
| 7 | 留言底下出現公開回覆 | The public reply is posted. | `instagram_manage_comments`、`pages_manage_engagement` |
| 8 | 粉絲收到私訊，打開活動頁連結 | The fan receives one private reply with the link. | `instagram_manage_messages`、`pages_messaging` |
| 9 | 粉絲回一句話，切到後台「收件匣」，由真人回覆，手機收到 | The fan writes back and a person answers from the inbox. | `instagram_manage_messages`、`pages_messaging` |
| 10 | 「私訊規則與 AI」：新增一條關鍵字規則，打開 AI 回覆，粉絲各傳一則訊息 | Optional: keyword answers and the AI assistant. The first AI answer says it is automated, and the fan can ask for a person. | `instagram_manage_messages`、`pages_messaging` |
| 11 | 「社群帳號」→ 移除帳號 | The business can disconnect at any time. The token and the data of this account are deleted. | |

Threads 另錄一支：連結 Threads → 用另一個帳號回覆貼文 → 收件匣出現 → 由真人公開回覆 → Threads 上看得到。

## 四、給審核人員的測試步驟

審核用的帳號另外註冊一個，密碼只填在 Meta 的送審表單，不要寫進這份文件或程式碼。

> 1. Open https://&lt;domain&gt;/login and sign in with the test account in the "Credentials" field.
> 2. Go to "社群帳號" (Accounts, in the top menu) and click "連結 Instagram" (Connect Instagram) or "連結 Facebook 粉專" (Connect Facebook Page). Select your test account and allow the permissions.
> 3. Go to "留言回覆" (Comment replies) and create a new one. Choose "指定貼文" (Specific posts) and select a post. Enter the keyword `gift`, keep the suggested replies, choose the activity page "&lt;test activity&gt;", then save and turn it on.
> 4. From a different account, comment `gift` on that post. Within a minute you will see a public reply under the comment and receive a private message with a link.
> 5. Send a message back. It appears in "收件匣" (Inbox). Type an answer there and send it.
> 6. To disconnect, go to "社群帳號" and remove the account.
>
> The interface is in Traditional Chinese because our customers are in Taiwan. The names above are written exactly as they appear on screen.

送審前先用這六步自己走一次，並準備好 `<test activity>` 這個已上線的活動。

## 五、資料處理問卷

照實際情形回答。下面的內容和 `/privacy` 一致；營運者名稱與地點等資料要填你登記的內容。

| 問題 | 回答 |
| --- | --- |
| 資料處理者（Processors） | Neon（database）、Cloudflare（hosting）、Anthropic（optional AI drafting and replies, only when the business turns it on）、`<寄信服務商>`（activity emails；does not receive Meta data） |
| 誰是資料的負責人 | `<營運者登記名稱>`，`<國家>` |
| 有沒有把 Meta 資料提供給政府機關 | 過去 12 個月：No（有的話照實填） |
| 收到機關要求時怎麼處理 | We check that the request is lawful, provide the minimum data required, and document the request. |
| 傳輸是否加密 | Yes. HTTPS (TLS) only. |
| 儲存是否加密 | Yes. The database is encrypted at rest by the provider, and access tokens are additionally encrypted by our app before being stored. |
| 誰能存取 | Each business can only read its own data, enforced in the database. Only the operator can access the production system. |
| 保存多久、如何刪除 | Data is kept until the business removes the account or deletes the fan. Raw webhook content is cleared once processed, and records are kept for at most 30 days. Fans can view, download or delete their data themselves at https://&lt;domain&gt;/me. |
| 資料刪除回呼 | https://&lt;domain&gt;/api/meta/data-deletion |

送出前自己確認兩件事：Neon 與 Cloudflare 的帳號開了兩步驟驗證；正式環境的密鑰只有你拿得到。

## 六、常見退件原因

- 影片看不到授權畫面，或看不出某個權限用在哪一步：照上表補錄那一段。
- 審核人員登不進去或找不到按鈕：先用無痕視窗照第四節走一次。
- 申請了沒有用到的權限：這裡列的每一個都有對應步驟，不要多申請。
- 隱私權政策打不開，或沒寫到 Meta 資料：`/privacy` 要不用登入就能看，並先補齊 `src/lib/brand.ts` 的營運者資料。

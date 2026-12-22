# LINE 官方帳號

平台這邊不需要申請任何東西，也沒有環境變數要填：每個客戶連結自己的官方帳號，帳號和訊息額度都是他自己的。

## 客戶要做的事

後台「社群帳號 → 連結 LINE」有同樣的步驟：

1. 在 [LINE 官方帳號管理後台](https://manager.line.biz/) 的「設定 → Messaging API」啟用 Messaging API，選一個服務提供者。選了就不能換。
2. 在「設定 → 回應設定」打開 Webhook，建議關掉「自動回應訊息」。
3. 把 Channel ID（10 位數字）和 Channel secret（32 個字）貼到聊熟，按「連結並檢查」。

接收訊息的網址由系統用 LINE API 設定，客戶不用複製。

## 檢查設定時做了什麼

| 步驟 | 用的 API | 沒過的時候 |
| --- | --- | --- |
| 代碼對不對 | `POST /oauth2/v3/token`、`GET /v2/bot/info` | 指出是哪一格填錯，不建立帳號 |
| 接收網址 | `PUT /v2/bot/channel/webhook/endpoint` | 已經接著別的工具時，先問過才改 |
| Webhook 有沒有打開 | `GET /v2/bot/channel/webhook/endpoint` 的 `active` | LINE 沒有提供代為打開的 API，要客戶自己開 |
| 實際送一次 | `POST /v2/bot/channel/webhook/test` | 顯示 LINE 回的原因 |

## 訊息額度

- 粉絲傳訊後一分鐘內的回覆用 reply，不佔額度。同一次的幾則會一起送（最多 5 則）。
- 超過一分鐘，或商家從收件匣回覆，用 push，一次算一則。
- push 帶固定的 `X-Line-Retry-Key`，連線中斷後重送不會重複。reply 沒有這個機制，不確定有沒有送到時不重送，留給商家決定。

## 還沒用真實帳號確認的事

程式照 [官方文件](https://developers.line.biz/en/docs/messaging-api/) 寫，下面幾點要用真的官方帳號走一次：

- 未認證的官方帳號能不能用全部功能。
- 剛啟用 Messaging API 時，`active` 和試送的結果會不會延遲。
- 粉絲沒加好友就傳訊時，查不查得到名稱。

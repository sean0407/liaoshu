# 正式環境的登入與信件設定（Supabase）

本機的設定寫在 `supabase/config.jsonc`，`supabase start` 就會套用。正式環境的 Supabase 專案不會讀這個檔，要到 Supabase 後台手動設定成一樣。

## 1. 網址（Authentication → URL Configuration）

- **Site URL**：正式網址，例如 `https://app.example.com`（結尾不加斜線，要和 Vercel 的 `NEXT_PUBLIC_APP_URL` 一樣）。
- **Redirect URLs**：加上 `https://app.example.com/**`。
- 信件裡的連結固定用 Site URL。所以用 Vercel 預覽網址測試註冊或忘記密碼時，要讓預覽環境接一個獨立的 Supabase 專案，並把那個專案的 Site URL 設成預覽網址；不要和正式環境共用同一個 Supabase 專案。

## 2. 註冊與密碼（Authentication → Sign In / Providers → Email）

- 開啟 **Confirm email**（要先驗證信箱才能登入）。
- **Minimum password length** 設 8（和註冊頁一致）。
- 開啟 **Require current password when updating**：沒有透過重設密碼信登入的人，不能不輸入舊密碼就改密碼。

## 3. 信件範本（Authentication → Emails → Templates）

**一定要**把下面兩個範本換成 repo 裡的檔案內容。信中的連結會導到 `/auth/confirm`，使用者按下頁面上的按鈕才真的驗證，避免公司信箱的連結掃描先把連結用掉；驗證碼放在網址 `#` 後面，不會送到伺服器，也就不會留在 Vercel 的請求紀錄裡。

| 範本 | 主旨 | 內容 |
|---|---|---|
| Confirm signup | 請驗證你的 Email | `supabase/templates/confirmation.html` |
| Reset password | 重設你的密碼 | `supabase/templates/recovery.html` |

範本裡的產品名稱「聊熟」是寫死的，改名時記得一起改。Supabase 預設的英文範本不要用（它的驗證資料會出現在網址 `?` 後面，可能留在主機紀錄裡）：它的連結會直接在 Supabase 驗證，信箱的連結掃描一打開就把連結用掉，而且只能在申請的同一個瀏覽器完成。

## 4. 寄信服務（Authentication → Emails → SMTP Settings）

Supabase 內建的寄信服務只會寄給專案成員、每小時只有幾封，**正式上線前一定要設定自己的 SMTP**（例如 Resend、Postmark、Amazon SES），寄件網域要設好 SPF、DKIM。SMTP 的帳號密碼只放在 Supabase 後台與 Bitwarden，不放進 repo。

設定好之後，到 **Rate Limits** 把每小時寄信上限調到合理的數字；同一個 Email 兩次寄信的最短間隔（Email 設定裡的 frequency）維持 60 秒左右，不要像本機一樣設成 1 秒，避免「再寄一次」被拿來大量寄信。寄信失敗時伺服器紀錄會出現 `[auth]` 開頭的訊息。

## 5. 上線前自己走一遍

1. 用新的 Email 註冊 → 收到中文驗證信（連結是 `/auth/confirm#type=email&token_hash=…`） → 點連結 → 按「完成驗證」→ 進到建立工作區。
2. 同一封驗證信再點一次 → 顯示連結失效。
3. 登出 → 忘記密碼 → 收信 → 點連結 → 設定新密碼 → 進到後台；舊密碼不能再登入。
4. 用密碼登入後直接打開 `/reset-password` → 不會出現設定新密碼的表單。
   這個頁面只是介面上的限制，真正擋住「不輸入舊密碼就改密碼」的是第 2 節的 **Require current password when updating**，上線前一定要確認已開啟。
5. 用另一個 Email 註冊但不驗證，直接登入 → 顯示「還沒完成驗證」與「重寄驗證信」。

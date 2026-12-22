"use server";

import type { EmailOtpType } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { appUrl } from "@/lib/app-url";
import { getSession } from "@/lib/auth";
import { RESET_COOKIE, RESET_COOKIE_MAX_AGE } from "@/lib/password-reset";
import { createClient } from "@/lib/supabase/server";
import { done, fail, type ActionState } from "./types";

const emailField = z.string().trim().toLowerCase().email("請輸入正確的 Email");
const passwordField = z.string().min(8, "密碼至少 8 個字元").max(72, "密碼最多 72 個字元");
const credentials = z.object({ email: emailField, password: passwordField });

/** 驗證信或重設密碼信的連結（信件範本沒換成本服務的版本時，Supabase 會用這個網址帶 code 導回） */
const confirmUrl = (type: "email" | "recovery") => `${appUrl()}/auth/confirm?type=${type}`;

export async function signInAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = credentials.safeParse({ email: formData.get("email"), password: formData.get("password") });
  if (!parsed.success) return fail(parsed.error.issues[0].message);
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) {
    // 密碼正確但還沒驗證信箱時才會是這個錯誤，所以不會讓人藉此猜出哪些 Email 註冊過。
    if (error.code === "email_not_confirmed") {
      return { ok: false, error: "這個 Email 還沒完成驗證，請到信箱點選驗證信裡的連結。", pendingEmail: parsed.data.email };
    }
    return fail("Email 或密碼不正確。");
  }
  // 用密碼登入的不是重設密碼流程。
  (await cookies()).delete(RESET_COOKIE);
  redirect("/app");
}

export async function signUpAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = credentials.safeParse({ email: formData.get("email"), password: formData.get("password") });
  if (!parsed.success) return fail(parsed.error.issues[0].message);
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    ...parsed.data,
    options: { emailRedirectTo: confirmUrl("email") },
  });
  const sent = {
    ok: true,
    message: `請到 ${parsed.data.email} 收驗證信，點信中的連結完成驗證。幾分鐘內沒收到，可以按「重寄驗證信」。`,
    pendingEmail: parsed.data.email,
  };
  if (error) {
    if (error.code === "weak_password") return fail("密碼太簡單，請換一組更難猜的密碼。");
    // 「寄信太頻繁」只有沒註冊或還沒驗證的 Email 才會遇到（已註冊的不會寄信），照實回報就等於告訴對方這個 Email 沒註冊，
    // 所以回和成功一樣的畫面；真的沒收到信可以按「重寄驗證信」。
    if (error.code === "over_email_send_rate_limit") {
      // 也可能是整個專案的寄信額度用完了：記下來，才看得出是不是要調整寄信服務。
      console.error("[auth] 註冊驗證信沒寄出：", error.code);
      return sent;
    }
    if (error.code === "over_request_rate_limit") return fail("嘗試太多次了，請過幾分鐘再試。");
    return fail("無法建立帳號，請稍後再試。");
  }
  // 需要信箱驗證時不會馬上有登入狀態。Email 已註冊過時 Supabase 也會回傳成功（不洩漏哪些 Email 註冊過），訊息保持一樣。
  if (!data.session) return sent;
  redirect("/onboarding");
}

/** 重寄驗證信。不論 Email 是否註冊過、是否已驗證，都回一樣的訊息。 */
export async function resendVerificationAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = emailField.safeParse(formData.get("email"));
  if (!parsed.success) return fail(parsed.error.issues[0].message);
  const supabase = await createClient();
  const { error } = await supabase.auth.resend({
    type: "signup",
    email: parsed.data,
    options: { emailRedirectTo: confirmUrl("email") },
  });
  if (error) console.error("[auth] 重寄驗證信失敗：", error.code ?? error.status);
  // 不論成功或失敗（例如寄太頻繁）都回一樣的訊息，否則會透露這個 Email 的狀態。
  return {
    ...done("如果這個 Email 還沒驗證，我們會寄出驗證信。幾分鐘內沒收到，請看看垃圾郵件匣；剛寄過的話，請等 1 分鐘再試。"),
    pendingEmail: parsed.data,
  };
}

/** 申請重設密碼。不論 Email 是否註冊過都回一樣的訊息，避免被拿來查哪些 Email 有帳號。 */
export async function requestPasswordResetAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = emailField.safeParse(formData.get("email"));
  if (!parsed.success) return fail(parsed.error.issues[0].message);
  const supabase = await createClient();
  const { error } = await supabase.auth.resetPasswordForEmail(parsed.data, { redirectTo: confirmUrl("recovery") });
  if (error) console.error("[auth] 重設密碼信沒寄出：", error.code ?? error.status);
  // 不論成功或失敗（例如寄太頻繁）都回一樣的訊息，否則會透露這個 Email 有沒有註冊。
  return done(
    `如果 ${parsed.data} 有註冊，我們會寄出重設密碼的信，請在 1 小時內點信中的連結。幾分鐘內沒收到，請看看垃圾郵件匣；剛申請過的話，請等 1 分鐘再試。`,
  );
}

// 只接受本服務會寄出的兩種信：註冊驗證與重設密碼。
const LINK_TYPES = ["email", "recovery"] as const satisfies readonly EmailOtpType[];
// 連結本身不能用時要換一個訊息：在別的瀏覽器打開預設範本的連結（code 流程）會找不到這個瀏覽器的驗證資料。
const OTHER_BROWSER_CODE = "pkce_code_verifier_not_found";
const linkSchema = z.object({
  type: z.enum(LINK_TYPES),
  token_hash: z.string().trim().min(1).max(200).optional(),
  code: z.string().trim().min(1).max(200).optional(),
});

const LINK_EXPIRED = "這個連結已經失效或用過了。請重新申請一次。";

/**
 * 驗證信、重設密碼信的連結落地後，使用者按下按鈕才真的驗證。
 * 不在打開網址時就驗證：有些信箱的連結掃描會先打開網址，連結會在使用者點之前就被用掉。
 */
export async function confirmLinkAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = linkSchema.safeParse({
    type: formData.get("type"),
    token_hash: formData.get("token_hash") || undefined,
    code: formData.get("code") || undefined,
  });
  if (!parsed.success || (!parsed.data.token_hash && !parsed.data.code)) return fail(LINK_EXPIRED);
  const { type, token_hash: tokenHash, code } = parsed.data;
  const supabase = await createClient();
  const { data, error } = tokenHash
    ? await supabase.auth.verifyOtp({ type, token_hash: tokenHash })
    : await supabase.auth.exchangeCodeForSession(code!);
  if (error) {
    if (error.code === OTHER_BROWSER_CODE) return fail("請用申請時的同一個瀏覽器打開信中的連結，或重新申請一次。");
    // 只有伺服器或網路的暫時性錯誤可以再按一次；4xx 都是連結本身不能用了。
    const transient = !error.status || error.status >= 500;
    return transient ? { ok: false, error: "暫時無法完成，請再按一次。", retryable: true } : fail(LINK_EXPIRED);
  }
  // code 流程的 type 來自網址，可以被改；要用申請重設密碼時存在這個瀏覽器裡的紀錄確認真的是重設密碼。
  const recovery = tokenHash
    ? type === "recovery"
    : type === "recovery" && (data as { redirectType?: string | null }).redirectType === "recovery";
  if (recovery) {
    // 記下「這個登入是從重設密碼信來的」，設定新密碼頁只對這種登入開放。
    // 用驗證結果裡的使用者，不再多查一次（連結已經用掉，多一步失敗就只能重新申請）。
    if (data.user) {
      (await cookies()).set(RESET_COOKIE, data.user.id, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
        maxAge: RESET_COOKIE_MAX_AGE,
      });
    }
    redirect("/reset-password");
  }
  redirect("/app");
}

const RESET_EXPIRED = "重設密碼的連結已經失效或已經用過，請重新申請一次。";

/** 透過重設密碼連結登入後設定新密碼。完成後登出其他裝置。 */
export async function updatePasswordAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = z
    .object({ password: passwordField, confirm: z.string() })
    .refine((v) => v.password === v.confirm, { message: "兩次輸入的密碼不一樣" })
    .safeParse({ password: formData.get("password"), confirm: formData.get("confirm") });
  if (!parsed.success) return fail(parsed.error.issues[0].message);
  const { supabase, user } = await getSession();
  const cookieStore = await cookies();
  if (!user || cookieStore.get(RESET_COOKIE)?.value !== user.id) return fail(RESET_EXPIRED);
  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) {
    if (error.code === "same_password") return fail("新密碼不能和舊密碼一樣。");
    if (error.code === "weak_password") return fail("密碼太簡單，請換一組更難猜的密碼。");
    if (error.code === "reauthentication_needed" || error.code === "current_password_required") return fail(RESET_EXPIRED);
    return fail("無法更新密碼，請稍後再試。");
  }
  cookieStore.delete(RESET_COOKIE);
  const { error: signOutError } = await supabase.auth.signOut({ scope: "others" });
  if (signOutError) {
    console.error("[auth] 改密碼後登出其他裝置失敗：", signOutError.message);
    return done("密碼已經更新，但沒辦法登出其他裝置。如果擔心帳號被別人用，請稍後再申請一次重設密碼。");
  }
  redirect("/app");
}

export async function signOutAction(): Promise<void> {
  const supabase = await createClient();
  await supabase.auth.signOut();
  (await cookies()).delete(RESET_COOKIE);
  redirect("/login");
}

const workspaceName = z.string().trim().min(1, "請輸入名稱").max(80, "名稱最多 80 字");

export async function createWorkspaceAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = workspaceName.safeParse(formData.get("name"));
  if (!parsed.success) return fail(parsed.error.issues[0].message);
  const { supabase, user } = await getSession();
  if (!user) redirect("/login");
  const { error } = await supabase.rpc("create_workspace", { p_name: parsed.data });
  if (error) {
    // 已經有工作區了（每個帳號一個），直接進後台。
    if (error.message.includes("workspace limit")) redirect("/app");
    return fail("無法建立工作區，請稍後再試。");
  }
  redirect("/app");
}

"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { z } from "zod";
import { pickCode, readPick, starterPage } from "@/content/starters";
import { t } from "@/i18n/app";
import { closeAccount, confirmLink, newToken, passwordProblem, requestLink, setPassword, signIn, signOut, signUp } from "@/lib/accounts";
import { requireContext, requireUser } from "@/lib/auth";
import { eraseClosing } from "@/lib/closing";
import { clientIp } from "@/lib/client-ip";
import { adminDb } from "@/lib/db/client";
import { accountMail } from "@/lib/email/account-mail";
import { mailReady, sendEmail, type SendEmail } from "@/lib/email/send";
import { saveDraft } from "@/lib/pages/create";
import { acceptProof } from "@/lib/proof-of-work";
import { browserCookie, sessionCookie } from "@/lib/session-cookie";
import { withSubrequests } from "@/lib/subrequests";
import { isSource } from "@/lib/source";
import { disableTwoStep, enableTwoStep, passTwoStep, resetLoginTries, startTwoStep, type Setup } from "@/lib/two-step";
import { done, fail, type ActionState } from "./types";

// 登入、註冊與重設密碼的表單動作。規則在 src/lib/accounts.ts。

const emailField = z.string().trim().toLowerCase().max(254, "Email 太長了").pipe(z.email("請輸入正確的 Email"));
const textField = z.string().max(500);

const BUSY = "嘗試太多次了，請過幾分鐘再試。";
const BAD_LOGIN = "Email 或密碼不正確。剛註冊的話，要先點驗證信裡的連結，才能登入。";
const FAILED = "暫時無法完成，請稍後再試。";
const NO_MAIL = "寄信服務暫時不能用，請稍後再試。";

/** 回應送出後才寄信：信箱有沒有註冊過，畫面回來的時間都一樣 */
const sendLater: SendEmail = async (mail) =>
  after(() => sendEmail(mail).catch((err: unknown) => console.error("[auth] 信沒寄出：", err instanceof Error ? err.message : err)));

const deps = async () => ({ db: adminDb(), send: sendLater, ip: await clientIp() });

function logFailure(what: string, err: unknown) {
  console.error(`[auth] ${what}：`, err instanceof Error ? err.message : err);
}

/** 同一個瀏覽器換人登入時，原本的登入就結束，手機通知才不會繼續送給前一個人的帳號 */
async function startSession(session: string) {
  const previous = await sessionCookie.read();
  await sessionCookie.write(session);
  if (previous && previous !== session) await signOut(previous, adminDb()).catch((err: unknown) => logFailure("無法結束原本的登入", err));
}

export async function signInAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const email = emailField.safeParse(formData.get("email"));
  if (!email.success) return fail(email.error.issues[0].message);
  const password = textField.safeParse(formData.get("password"));
  // 還沒驗證信箱的人也看到同一句話，並且一律附上重寄驗證信的按鈕，才不會透露信箱有沒有註冊過。
  const bad: ActionState = { ...fail(BAD_LOGIN), email: email.data, pendingEmail: email.data };
  if (!password.success) return bad;
  let signedIn;
  try {
    signedIn = await signIn({ email: email.data, password: password.data }, await deps());
  } catch (err) {
    logFailure("登入失敗", err);
    return { ...fail(FAILED), email: email.data };
  }
  if (signedIn.result === "busy") return { ...fail("嘗試太多次了，請過幾分鐘再試，或按「忘記密碼」用信箱登入。"), email: email.data };
  if (signedIn.result !== "ok" && signedIn.result !== "second") return bad;
  await startSession(signedIn.session);
  redirect(signedIn.result === "second" ? "/two-step" : "/app");
}

export async function signUpAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const email = emailField.safeParse(formData.get("email"));
  if (!email.success) return fail(email.error.issues[0].message);
  const password = textField.safeParse(formData.get("password"));
  if (!password.success) return { ...fail("密碼太長了。"), email: email.data };
  const problem = passwordProblem(password.data, email.data);
  if (problem) return { ...fail(problem), email: email.data };
  if (!mailReady()) return { ...fail(NO_MAIL), email: email.data };
  const browser = (await browserCookie.read()) ?? newToken();
  const source = formData.get("source");
  try {
    if (!(await acceptProof(adminDb(), "signup", formData.get("proof")))) return { ...fail("剛剛的自動檢查沒有完成，請再按一次「建立帳號」。"), email: email.data };
    if ((await signUp({ email: email.data, password: password.data, browser, source: isSource(source) ? source : undefined, pick: readPick(formData.get("make")) }, await deps())) === "busy") return { ...fail(BUSY), email: email.data };
  } catch (err) {
    logFailure("註冊失敗", err);
    return { ...fail(FAILED), email: email.data };
  }
  await browserCookie.write(browser);
  return {
    ok: true,
    message: `請到 ${email.data} 收信，點信中的連結完成驗證。幾分鐘內沒收到，請看看垃圾郵件匣，或過 1 分鐘按「重寄驗證信」。`,
    pendingEmail: email.data,
  };
}

/** 重寄驗證信。不論 Email 是否註冊過、是否已驗證，都回一樣的訊息。 */
export async function resendVerificationAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const email = emailField.safeParse(formData.get("email"));
  if (!email.success) return fail(email.error.issues[0].message);
  if (!mailReady()) return fail(NO_MAIL);
  try {
    if ((await requestLink("email", { email: email.data, browser: await browserCookie.read(), pick: readPick(formData.get("make")) }, await deps())) === "busy") return fail(BUSY);
  } catch (err) {
    logFailure("重寄驗證信失敗", err);
    return fail(FAILED);
  }
  return {
    ...done("如果這個 Email 還沒驗證，我們會寄出驗證信。幾分鐘內沒收到，請看看垃圾郵件匣；剛寄過的話，請等 1 分鐘再試。"),
    pendingEmail: email.data,
  };
}

/** 申請重設密碼。不論 Email 是否註冊過都回一樣的訊息，避免被拿來查哪些 Email 有帳號。 */
export async function requestPasswordResetAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const email = emailField.safeParse(formData.get("email"));
  if (!email.success) return fail(email.error.issues[0].message);
  if (!mailReady()) return fail(NO_MAIL);
  try {
    if ((await requestLink("recovery", { email: email.data }, await deps())) === "busy") return fail(BUSY);
  } catch (err) {
    logFailure("申請重設密碼失敗", err);
    return fail(FAILED);
  }
  return done(
    `如果 ${email.data} 有註冊，我們會寄出重設密碼的信，請在 1 小時內點信中的連結。幾分鐘內沒收到，請看看垃圾郵件匣；剛申請過的話，請等 1 分鐘再試。`,
  );
}

const linkSchema = z.object({ type: z.enum(["email", "recovery"]), token: z.string().trim().min(1).max(200) });

/**
 * 驗證信、重設密碼信的連結落地後，使用者按下按鈕才真的驗證。
 * 不在打開網址時就驗證：有些信箱的連結掃描會先打開網址，連結會在使用者點之前就被用掉。
 */
export async function confirmLinkAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = linkSchema.safeParse({ type: formData.get("type"), token: formData.get("token") });
  const expired = fail("這個連結已經失效或用過了。請重新申請一次。");
  if (!parsed.success) return expired;
  let confirmed;
  try {
    confirmed = await confirmLink(parsed.data.type, parsed.data.token, await browserCookie.read(), adminDb());
  } catch (err) {
    logFailure("使用信件連結失敗", err);
    return { ok: false, error: "暫時無法完成，請再按一次。", retryable: true };
  }
  if (confirmed.result === "expired") return expired;
  await startSession(confirmed.session);
  await browserCookie.clear();
  // 只有註冊的驗證信會帶活動代號；忘記密碼的信就算被加上去也不理
  const pick = parsed.data.type === "email" ? readPick(formData.get("make")) : null;
  const make = pick ? `?make=${pickCode(pick)}` : "";
  redirect({ verified: `/onboarding${make}`, set_password: `/reset-password${make}`, second: "/two-step" }[confirmed.result]);
}

/** 透過信件連結登入後設定新密碼。完成後登出其他裝置。 */
export async function updatePasswordAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = z.object({ password: textField, confirm: textField }).safeParse({ password: formData.get("password"), confirm: formData.get("confirm") });
  if (!parsed.success) return fail("密碼太長了。");
  if (parsed.data.password !== parsed.data.confirm) return fail("兩次輸入的密碼不一樣。");
  const { user } = await requireUser();
  const problem = passwordProblem(parsed.data.password, user.email);
  if (problem) return fail(problem);
  let result;
  try {
    result = await setPassword((await sessionCookie.read())!, parsed.data.password, adminDb());
  } catch (err) {
    logFailure("更新密碼失敗", err);
    return fail(FAILED);
  }
  if (result === "same") return fail("新密碼不能和舊密碼一樣。");
  if (result === "expired") return fail("重設密碼的連結已經失效或已經用過，請重新申請一次。");
  await resetLoginTries(user.id, adminDb()).catch((err: unknown) => logFailure("密碼已更新，但驗證碼次數沒有重新計算", err));
  // 換一個瀏覽器完成驗證的新客戶，設好密碼後接著取名字，首頁選的活動不會不見
  const pick = readPick(formData.get("make"));
  redirect(pick ? `/onboarding?make=${pickCode(pick)}` : "/app");
}

export async function signOutAction(): Promise<void> {
  const session = await sessionCookie.read();
  // 先清 cookie：就算資料庫暫時連不上，這台裝置也一定會登出。
  await sessionCookie.clear();
  if (session) await signOut(session, adminDb()).catch((err: unknown) => logFailure("登出失敗", err));
  redirect("/login");
}

const CODE_BUSY = { busy: "嘗試太多次了，請過 15 分鐘再試。", busy_day: "今天嘗試太多次了，請明天再試。" };

/** 登入的第二步：驗證 App 的 6 位數或備用碼 */
export async function twoStepAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const code = textField.safeParse(formData.get("code"));
  let passed;
  try {
    passed = await passTwoStep((await sessionCookie.read()) ?? "", code.data ?? "", adminDb());
  } catch (err) {
    logFailure("兩步驟驗證失敗", err);
    return fail(FAILED);
  }
  if (passed.result === "busy" || passed.result === "busy_day") return fail(CODE_BUSY[passed.result]);
  if (passed.result === "bad") {
    if (passed.warn && mailReady()) await sendLater(accountMail(passed.warn, { kind: "twoStepWrong" }));
    return fail(t.settings.twoStep.badCode);
  }
  if (passed.result !== "ok") redirect("/login");
  redirect(passed.canReset ? "/reset-password" : "/app");
}

export async function startTwoStepAction(_prev: ActionState, formData: FormData): Promise<ActionState & { setup?: Setup }> {
  await requireUser();
  const password = textField.safeParse(formData.get("password"));
  let started;
  try {
    started = await startTwoStep((await sessionCookie.read())!, password.data ?? "", adminDb());
  } catch (err) {
    logFailure("無法開始設定兩步驟驗證", err);
    return fail(FAILED);
  }
  if (started.result === "busy") return fail("嘗試太多次了，請過 1 小時再試。");
  if (started.result === "bad") return fail(t.settings.close.badPassword);
  if (started.result !== "ok") return fail(t.settings.twoStep.expired);
  return { ok: true, setup: started.setup };
}

/** 成功時回傳備用碼，畫面只顯示這一次 */
export async function enableTwoStepAction(_prev: ActionState, formData: FormData): Promise<ActionState & { codes?: string[] }> {
  await requireUser();
  const code = textField.safeParse(formData.get("code"));
  let enabled;
  try {
    enabled = await enableTwoStep((await sessionCookie.read())!, code.data ?? "", adminDb());
  } catch (err) {
    logFailure("無法開啟兩步驟驗證", err);
    return fail(FAILED);
  }
  if (enabled.result === "busy" || enabled.result === "busy_day") return fail(CODE_BUSY[enabled.result]);
  if (enabled.result === "bad") return fail(t.settings.twoStep.badCode);
  if (enabled.result !== "ok") return fail(t.settings.twoStep.expired);
  if (mailReady()) await sendLater(accountMail(enabled.email, { kind: "twoStepOn" }));
  return { ok: true, codes: enabled.codes };
}

export async function disableTwoStepAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireUser();
  const input = z.object({ password: textField, code: textField }).safeParse({ password: formData.get("password"), code: formData.get("code") });
  if (!input.success) return fail(t.settings.twoStep.badBoth);
  let disabled;
  try {
    disabled = await disableTwoStep((await sessionCookie.read())!, input.data.password, input.data.code, adminDb());
  } catch (err) {
    logFailure("無法關閉兩步驟驗證", err);
    return fail(FAILED);
  }
  if (disabled.result === "busy" || disabled.result === "busy_day") return fail(CODE_BUSY[disabled.result]);
  if (disabled.result === "bad") return fail(t.settings.twoStep.badBoth);
  if (disabled.result !== "ok") return fail(t.settings.twoStep.expired);
  if (mailReady()) await sendLater(accountMail(disabled.email, { kind: "twoStepOff" }));
  revalidatePath("/app/settings");
  return done(t.settings.twoStep.turnedOff);
}

/** 刪除帳號。先停用與登出，回應送出後才刪資料；沒刪完的由排程接著做。 */
export async function closeAccountAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { user } = await requireContext();
  const password = textField.safeParse(formData.get("password"));
  let result;
  try {
    result = password.success ? await closeAccount((await sessionCookie.read())!, user.id, password.data, adminDb()) : "bad";
  } catch (err) {
    logFailure("刪除帳號失敗", err);
    return fail(FAILED);
  }
  if (result === "busy") return fail("嘗試太多次了，請過 1 小時再試。");
  if (result === "bad") return fail(t.settings.close.badPassword);
  if (result === "admin") return fail(t.settings.close.admin);
  if (result === "ok") after(() => withSubrequests(() => eraseClosing(adminDb())).catch((err: unknown) => logFailure("還沒刪完，留給排程", err)));
  await sessionCookie.clear();
  redirect(result === "ok" ? "/account-closed" : "/login");
}

const workspaceName = z.string().trim().min(1, "請輸入名稱").max(80, "名稱最多 80 字");

export async function createWorkspaceAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = workspaceName.safeParse(formData.get("name"));
  if (!parsed.success) return fail(parsed.error.issues[0].message);
  const { db } = await requireUser();
  const { data: workspaceId, error } = await db.rpc("create_workspace", { p_name: parsed.data });
  if (error) {
    // 已經有工作區了（每個帳號一個），直接進後台。
    if (error.message.includes("workspace limit")) redirect("/app");
    return fail("無法建立工作區，請稍後再試。");
  }
  // 在首頁選好活動才來註冊的人，直接看到自己那一份草稿
  const pick = readPick(formData.get("make"));
  const draft = pick && (await saveDraft(workspaceId, starterPage(pick, parsed.data, new Date())));
  if (draft) redirect(`/app/pages/${draft}`);
  // 直接開始做第一個活動，不先看一個空的後台。草稿沒存成功時，把選好的內容帶過去，按一下就能再做
  redirect(pick ? `/app/pages/new?make=${pickCode(pick)}` : "/app/pages/new");
}

export async function renameWorkspaceAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = workspaceName.safeParse(formData.get("name"));
  if (!parsed.success) return fail(parsed.error.issues[0].message);
  const { db, workspace } = await requireContext();
  // 只有擁有者與管理員能改，由資料庫的權限把關
  const { data, error } = await db.from("workspaces").update({ name: parsed.data }).eq("id", workspace.id).select("id");
  if (error || data.length === 0) return fail(t.settings.failed);
  revalidatePath("/app", "layout");
  return done(t.settings.saved);
}

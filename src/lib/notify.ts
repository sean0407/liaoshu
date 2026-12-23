import "server-only";
import { t } from "@/i18n/app";
import { appUrl } from "./app-url";
import { BRAND } from "./brand";
import type { Db } from "./db/client";
import { escapeHtml, mailReady, sendEmail } from "./email/send";
import { pushPublicKey, sendPush, type PushTarget } from "./push";
import { limitKey, takeAll } from "./rate-limit";
import { hasRoom } from "./subrequests";

// 有粉絲在等回覆時通知商家：手機與電腦的通知每一位都送；說要找真人的另外寄信。
// 要通知誰存在資料庫（contacts.waiting_notified_at 是空的），這次沒做完或沒送成功，隔幾分鐘由排程再送。

/** 同一個工作區一天最多幾封，一直有人找真人也不會洗版，也不會把驗證信的寄信額度用完 */
const MAIL_LIMIT = { window: 24 * 3600, max: 5 };
/** 沒說要找真人的，同一個工作區一小時最多幾次手機通知；超過的在收件匣看得到 */
const PUSH_LIMIT = { window: 3600, max: 12 };
const MAX_OWNERS = 3;
/** 一輪最多的對外連線：認領、兩種次數限制與退還、寄信、5 台裝置、清掉失效裝置、回報結果 */
const ROUND_COST = 6 + MAX_OWNERS + 5;
const MAX_ROUNDS = 20;

type Notice = {
  workspace: string;
  lease: string;
  fans: { id: string; name: string | null; channel: string; reason: "human" | "draft" | "message" }[];
  devices: (PushTarget & { id: string })[];
  owners: string[];
};

/** 回傳通知了幾位粉絲在等 */
export async function notifyWaiting(db: Db): Promise<number> {
  let count = 0;
  for (let round = 0; round < MAX_ROUNDS && hasRoom(ROUND_COST); round += 1) {
    const { data, error } = await db.rpc("claim_waiting_notices");
    if (error) throw new Error(`無法讀取等待中的粉絲：${error.message}`);
    if (!data) break;
    count += await notify(db, data as Notice);
  }
  return count;
}

async function notify(db: Db, { workspace, lease, fans, devices, owners }: Notice): Promise<number> {
  // 名字由平台帶來，可能很長或有換行
  const name = (fan: Notice["fans"][number]) => fan.name?.replace(/\s+/g, " ").trim().slice(0, 30) || t.inbox.someone;
  const link = (fan: Notice["fans"][number]) => `/app/inbox?c=${fan.id}`;
  const attempts: Promise<boolean>[] = [];
  const gone: string[] = [];

  const human = fans.filter((fan) => fan.reason === "human");
  const quiet = devices.length > 0 && human.length === 0 && (await takeAll(db, [{ name: "push", key: limitKey("waiting-push", workspace), limit: PUSH_LIMIT }])).over !== null;
  if (pushPublicKey() && !quiet) {
    const first = fans[0];
    // 鎖定畫面誰都看得到，只寫誰在等，不放訊息內容。一次有好幾位時合成一則。
    const payload =
      fans.length === 1
        ? { title: t.push.title(name(first)), body: t.push.body[first.reason](first.channel), tag: first.id, url: link(first) }
        : { title: t.push.manyTitle(fans.length), body: t.push.manyBody(fans.map(name)), tag: workspace, url: "/app/inbox" };
    for (const device of devices) {
      attempts.push(
        sendPush(device, payload, payload.tag).then((result) => {
          if (result === "gone") gone.push(device.id);
          return result === "sent";
        }),
      );
    }
  }

  const mails: Promise<boolean>[] = [];
  const quota = human.length > 0 && mailReady() && owners.length > 0 ? await takeAll(db, [{ name: "mail", key: limitKey("waiting-mail", workspace), limit: MAIL_LIMIT }]) : null;
  if (quota && quota.over === null) {
    const { subject, body } = t.inbox.waitingMail(human.map(name), human[0].channel);
    const url = `${appUrl()}${human.length === 1 ? link(human[0]) : "/app/inbox"}`;
    const mail = { fromName: BRAND.name, subject, text: `${body}\n\n${url}`, html: `<p>${escapeHtml(body)}</p><p><a href="${url}">${t.inbox.openChat}</a></p>` };
    for (const to of owners.slice(0, MAX_OWNERS)) {
      mails.push(
        sendEmail({ to, ...mail }).then(
          () => true,
          (err: unknown) => (console.error("[notify] 通知信沒寄出去：", err instanceof Error ? err.message : err), false),
        ),
      );
    }
  }

  const mailed = await Promise.all(mails);
  // 沒寄出去的不算次數，才有機會再試
  if (quota?.over === null && !mailed.some(Boolean)) await quota.release();
  const results = [...mailed, ...(await Promise.all(attempts))];
  if (gone.length > 0) await db.from("push_devices").delete().in("id", gone);
  const sent = results.length === gone.length || results.some(Boolean);
  const { error } = await db.rpc("finish_waiting_notices", { p_contacts: fans.map((fan) => fan.id), p_lease: lease, p_sent: sent });
  if (error) throw new Error(`無法記錄通知結果：${error.message}`);
  return sent ? fans.length : 0;
}

import { createServer, type Server } from "node:net";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MailError, mailReady, sendEmail } from "@/lib/email/send";

vi.mock("server-only", () => ({}));

// 寄信出口：用一台只會說基本 SMTP 的假伺服器接住，確認真的走 SMTP、內容正確、失敗會往外丟。

const mail = { to: "fan@example.test", fromName: "小安\r\nBcc: x@evil.test", subject: "領取你的禮物\r\nX-Bad: 1", html: "<p>嗨</p>", text: "嗨" };

type Seen = { commands: string[]; data: string };
let server: Server | undefined;

/** reject：在哪個指令回絕，回應裡故意帶敏感字串 */
async function smtp({ reject = "", reply = "550 5.1.1" } = {}): Promise<{ port: number; seen: Seen }> {
  const seen: Seen = { commands: [], data: "" };
  server = createServer((socket) => {
    let inData = false;
    let buffer = "";
    socket.on("error", () => {});
    socket.write("220 test ESMTP\r\n");
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      for (let end = buffer.indexOf("\r\n"); end >= 0; end = buffer.indexOf("\r\n")) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (inData) {
          if (line === ".") {
            inData = false;
            socket.write("250 ok\r\n");
          } else seen.data += `${line}\n`;
          continue;
        }
        seen.commands.push(line);
        const verb = line.slice(0, 4).toUpperCase();
        if (verb === reject) socket.write(`${reply} SECRET-user-fan@example.test\r\n`);
        else if (verb === "EHLO") socket.write("250-test\r\n250 AUTH PLAIN\r\n");
        else if (verb === "AUTH") socket.write("235 ok\r\n");
        else if (verb === "DATA") {
          inData = true;
          socket.write("354 go\r\n");
        } else socket.write("250 ok\r\n");
      }
    });
  });
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
  return { port: (server.address() as AddressInfo).port, seen };
}

const env = (values: Record<string, string>) => {
  for (const name of ["SMTP_URL", "MAIL_FROM", "MAILPIT_URL"]) vi.stubEnv(name, values[name] ?? "");
  vi.stubEnv("NODE_ENV", values.NODE_ENV ?? "production");
};

afterEach(async () => {
  vi.unstubAllEnvs();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = undefined;
});

describe("寄信出口", () => {
  it("設定 SMTP 後照設定的帳號與寄件地址寄出，標題與名稱不能夾帶別的信頭", async () => {
    const { port, seen } = await smtp();
    env({ SMTP_URL: `smtp://user:p%40ss@127.0.0.1:${port}`, MAIL_FROM: "hello@liaoshu.test" });
    await sendEmail(mail);
    expect(seen.commands).toContain("MAIL FROM:<hello@liaoshu.test>");
    expect(seen.commands.filter((c) => c.startsWith("RCPT"))).toEqual(["RCPT TO:<fan@example.test>"]);
    const auth = seen.commands.find((c) => c.startsWith("AUTH PLAIN"))!.split(" ").at(-1)!;
    expect(Buffer.from(auth, "base64").toString()).toBe("\0user\0p@ss");
    const headers = seen.data.split("\n\n")[0];
    expect(headers).not.toMatch(/^(Bcc|X-Bad):/m);
    expect(seen.data).toMatch(/text\/plain[\s\S]*text\/html/);
  });

  it.each([
    ["RCPT", "550 5.1.1", true],
    ["RCPT", "553", true],
    ["RCPT", "550 5.7.1", false],
    ["RCPT", "530 5.7.0", false],
    ["RCPT", "554", false],
    ["RCPT", "600", false],
    ["RCPT", "450 4.2.1", false],
    ["AUTH", "550 5.1.1", false],
    ["MAIL", "550 5.1.1", false],
    ["DATA", "550 5.1.1", false],
  ])("%s 被 %s 拒絕時丟出錯誤：分得出是不是收件地址的問題，訊息不帶伺服器的原始回應", async (reject, reply, rejected) => {
    const { port } = await smtp({ reject, reply });
    env({ SMTP_URL: `smtp://user:pw@127.0.0.1:${port}`, MAIL_FROM: "hello@liaoshu.test" });
    const error = await sendEmail(mail).then(() => null, (err: unknown) => err);
    expect(error).toBeInstanceOf(MailError);
    expect((error as MailError).rejected).toBe(rejected);
    expect(String((error as Error).message)).toContain(reply.slice(0, 3));
    expect(String((error as Error).message)).not.toMatch(/SECRET|fan@|user|pw/);
  });

  it("連不上時算服務故障，不算收件地址的問題", async () => {
    env({ SMTP_URL: "smtp://127.0.0.1:1", MAIL_FROM: "hello@liaoshu.test" });
    await expect(sendEmail(mail)).rejects.toMatchObject({ rejected: false });
  });

  it("沒設定或只設定一半時視為不能寄，不會改寄到別的地方", async () => {
    env({});
    expect(mailReady()).toBe(false);
    await expect(sendEmail(mail)).rejects.toThrow("尚未設定");
    env({ SMTP_URL: "smtp://127.0.0.1:1", MAILPIT_URL: "http://127.0.0.1:1" });
    expect(mailReady()).toBe(false);
    env({ MAILPIT_URL: "http://127.0.0.1:1" });
    expect(mailReady(), "正式環境不能用 Mailpit").toBe(false);
    for (const [SMTP_URL, MAIL_FROM] of [
      ["https://smtp.example.test", "hello@example.test"],
      ["不是網址", "hello@example.test"],
      ["smtps://user:%zz@smtp.example.test", "hello@example.test"],
      ["smtps://smtp.example.test", "聊熟 <hello@example.test>"],
      ["smtps://smtp.example.test", "hello@example..test"],
      ["smtps://smtp.example.test", "hello@example.test/path"],
      ["smtps://smtp.example.test", "hello@127.1"],
      ["smtps://smtp.example.test", "hello..me@example.test"],
    ]) {
      env({ SMTP_URL, MAIL_FROM });
      expect(mailReady(), `${SMTP_URL} ${MAIL_FROM}`).toBe(false);
    }
    env({ NODE_ENV: "development" });
    expect(mailReady()).toBe(true);
  });

  it("沒填 SMTP_URL 時用 Cloudflare 寄信；帳號限制算我們的問題，收件地址被停用才算對方的", async () => {
    const context = Symbol.for("__cloudflare-context__");
    const sent: unknown[] = [];
    let code = "";
    const binding = {
      send: async (message: unknown) => {
        if (code) throw Object.assign(new Error("someone@example.test 被拒絕"), { code });
        sent.push(message);
      },
    };
    vi.stubGlobal(context as unknown as string, { env: { EMAIL: binding }, ctx: {}, cf: undefined });
    try {
      env({ MAIL_FROM: "hello@liaoshu.test" });
      expect(mailReady()).toBe(true);
      await sendEmail(mail);
      expect(sent).toEqual([{ to: mail.to, from: { email: "hello@liaoshu.test", name: expect.not.stringMatching(/[\r\n]/) }, subject: expect.not.stringMatching(/[\r\n]/), html: mail.html, text: mail.text }]);
      code = "E_RECIPIENT_PLAN_RESTRICTED";
      await expect(sendEmail(mail)).rejects.toMatchObject({ rejected: false, message: "Cloudflare E_RECIPIENT_PLAN_RESTRICTED" });
      for (code of ["E_RECIPIENT_SUPPRESSED", "E_VALIDATION_ERROR", "E_DELIVERY_FAILED"]) await expect(sendEmail(mail), code).rejects.toMatchObject({ rejected: true });
    } finally {
      vi.unstubAllGlobals();
    }
    env({ MAIL_FROM: "hello@liaoshu.test" });
    expect(mailReady(), "不在 Workers 上").toBe(false);
  });
});

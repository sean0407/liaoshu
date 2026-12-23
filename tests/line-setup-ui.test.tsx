// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LineSetupForm } from "@/components/line-setup";

const connect = vi.hoisted(() => vi.fn());
vi.mock("@/app/actions/line", () => ({ connectLineAction: connect, checkLineAction: vi.fn() }));

const ID = "1234567890";
const SECRET = "0a".repeat(16);
const field = (name: string) => screen.getByLabelText(name, { selector: "input" });
const write = (name: string, value: string) => act(async () => void fireEvent.change(field(name), { target: { value } }));

beforeEach(() => connect.mockReset().mockResolvedValue({ ok: false, problem: "對不起來" }));
afterEach(cleanup);

describe("連結 LINE", () => {
  it("一次只看一步，可以直接跳到貼代碼", async () => {
    render(<LineSetupForm channel={null} />);
    expect(screen.getAllByRole("heading")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "做好了" }));
    expect(screen.getByRole("heading").textContent).toContain("Webhook");
    fireEvent.click(screen.getByRole("button", { name: "3. 貼上兩組代碼" }));
    expect(screen.getByRole("button", { name: "連結並檢查" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "做好了" })).toBeNull();
  });

  it("兩組都貼齊就自動檢查，同一組只送一次；貼錯格會放到對的那一格", async () => {
    render(<LineSetupForm channel={null} />);
    fireEvent.click(screen.getByRole("button", { name: "3. 貼上兩組代碼" }));
    await write("Channel ID", SECRET);
    expect((field("Channel secret") as HTMLInputElement).value).toBe(SECRET);
    expect(connect).not.toHaveBeenCalled();
    await write("Channel ID", ` ${ID} `);
    expect(connect.mock.calls).toEqual([[ID, SECRET]]);
    expect(screen.getByRole("alert").textContent).toBe("對不起來");
    await write("Channel ID", ID);
    expect(connect).toHaveBeenCalledTimes(1);
    await write("Channel ID", "1234567899");
    expect(connect).toHaveBeenCalledTimes(2);
  });

  it("一個字一個字打時不會換格，前 10 碼剛好都是數字也不會蓋掉 Channel ID", async () => {
    render(<LineSetupForm channel={null} />);
    fireEvent.click(screen.getByRole("button", { name: "3. 貼上兩組代碼" }));
    await write("Channel ID", "9999999999");
    for (let n = 1; n <= 11; n++) await write("Channel secret", "1234567890a".slice(0, n));
    expect((field("Channel ID") as HTMLInputElement).value).toBe("9999999999");
    expect((field("Channel secret") as HTMLInputElement).value).toBe("1234567890a");
  });

  it("還沒貼齊時不會自動送出", async () => {
    render(<LineSetupForm channel={null} />);
    fireEvent.click(screen.getByRole("button", { name: "3. 貼上兩組代碼" }));
    await write("Channel ID", ID);
    await write("Channel secret", SECRET.slice(1));
    expect(connect).not.toHaveBeenCalled();
  });

  it("已經連好的帳號重新貼代碼時，看前面的步驟不會跳掉", () => {
    render(<LineSetupForm channel={{ id: "c", name: "小安", problem: null }} />);
    fireEvent.click(screen.getByRole("button", { name: "重新貼上代碼" }));
    fireEvent.click(screen.getByRole("button", { name: "1. 啟用 Messaging API" }));
    expect(screen.getByRole("heading").textContent).toBe("啟用 Messaging API");
  });
});

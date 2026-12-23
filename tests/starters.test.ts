import { describe, expect, it } from "vitest";
import { FIRST_PICK, fixGift, giftsFor, MAKER_IDS, MAKERS, pickCode, readPick, starterPage } from "@/content/starters";
import { findBlanks } from "@/lib/pages/texts";
import { PAGE_KINDS, pageContentSchema, resolveAnswers } from "@/lib/pages/types";

// 首頁和「做一個活動」共用的內容：每一種組合都要能直接存成草稿並上線

const picks = MAKER_IDS.flatMap((who) => PAGE_KINDS.flatMap((kind) => giftsFor(who, kind).map((gift) => ({ who, kind, gift }))));

describe("一句話做活動的內容", () => {
  it("每一種組合都合格，沒有待填的地方；抽獎有截止時間", () => {
    expect(picks.length).toBeGreaterThan(20);
    for (const pick of picks) {
      const name = `${pick.who}-${pick.kind}-${pick.gift}`;
      const page = starterPage(pick, "小安", new Date("2026-12-23T04:00:00Z"));
      expect(pageContentSchema.safeParse(page.content).error, name).toBeUndefined();
      expect(page.title.length, name).toBeLessThanOrEqual(60);
      expect(findBlanks(page), name).toEqual([]);
      expect(page.content.organizer).toBe("小安");
      expect(page.endsAt, name).toBe(pick.kind === "draw" ? "2026-12-30T15:59:00.000Z" : null);
    }
  });

  it("不管選哪個答案，粉絲都會貼上果園裡看得到的那兩個標籤之一", () => {
    for (const pick of picks) {
      const { content } = starterPage(pick);
      for (const answer of [0, 1]) {
        const { tags } = resolveAnswers(content, content.questions.map(() => answer))!;
        expect(tags).toEqual([MAKERS[pick.who].ask.options[answer].tag]);
      }
    }
  });

  it("帶去註冊的代號換得回同一個活動；網址被改過就當作沒有", () => {
    for (const pick of picks) expect(readPick(pickCode(pick))).toEqual(pick);
    for (const bad of [undefined, null, 3, "", "coffee", "coffee-quiz-9", "coffee-quiz-00", "constructor-quiz-0", "coffee-constructor-0", "coffee-quiz-0<script>", ["coffee-quiz-0"]]) expect(readPick(bad)).toBeNull();
  });

  it("換身分或玩法後，禮物一定在新的清單裡", () => {
    expect(fixGift(FIRST_PICK)).toEqual(FIRST_PICK);
    expect(fixGift({ ...FIRST_PICK, kind: "draw" }).gift).toBe(MAKERS.coffee.prizes[0]);
    expect(fixGift({ ...FIRST_PICK, who: "skin" }).gift).toBe(MAKERS.skin.gifts[0]);
  });
});

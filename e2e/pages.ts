import { PUBLIC_PATHS } from "../src/lib/public-pages";
import type { Seed } from "./seed";

// 每一頁的網址，版面檢查與無障礙檢查共用。加新頁面時加在這裡。

export const PUBLIC = [...PUBLIC_PATHS, "/login", "/signup", "/forgot-password", "/auth/confirm", "/account-closed"];
export const MEMBER: [name: string, path: (s: Seed) => string][] = [
  ["app", () => "/app"],
  ["pages", () => "/app/pages"],
  ["pages-new", () => "/app/pages/new"],
  ["page-claim", (s) => `/app/pages/${s.pages.claim.id}`],
  ["page-quiz", (s) => `/app/pages/${s.pages.quiz.id}`],
  ["page-draw-done", (s) => `/app/pages/${s.pages.draw.id}`],
  ["page-line", (s) => `/app/pages/${s.pages.line.id}`],
  ["page-draw-open", (s) => `/app/pages/${s.pages.openDraw.id}`],
  ["fans", () => "/app/fans"],
  ["fans-tag", () => `/app/fans?tag=${encodeURIComponent("想要試用包而且住在外島需要另外計算運費".slice(0, 20))}`],
  ["broadcasts", () => "/app/broadcasts?done=sent"],
  ["broadcast-new", () => `/app/broadcasts/new?tag=${encodeURIComponent("想要試用包而且住在外島需要另外計算運費".slice(0, 20))}`],
  ["campaigns", () => "/app/campaigns"],
  ["campaign-new", () => "/app/campaigns/new"],
  ["comments", () => "/app/campaigns/comments"],
  ["campaign-page", (s) => `/app/campaigns/${s.pageCampaign}`],
  ["campaign", (s) => `/app/campaigns/${s.campaigns[1]}`],
  ["flows", () => "/app/flows"],
  ["flow", (s) => `/app/flows/${s.flows[1]}`],
  ["dm", () => "/app/dm"],
  ["inbox", () => "/app/inbox"],
  ["inbox-all", () => "/app/inbox?filter=all"],
  ["contacts", () => "/app/contacts"],
  ["contact", (s) => `/app/contacts/${s.contacts[0]}`],
  ["channels", () => "/app/channels"],
  ["line-new", () => "/app/channels/line"],
  ["line-fix", (s) => `/app/channels/line?id=${s.line}`],
  ["inbox-draft", (s) => `/app/inbox?c=${s.contacts[1]}`],
  ["inbox-draft-unsure", (s) => `/app/inbox?c=${s.contacts[3]}`],
  ["inbox-line", (s) => `/app/inbox?c=${s.lineContacts[0]}`],
  ["inbox-line-blocked", (s) => `/app/inbox?c=${s.lineContacts[1]}`],
  ["inbox-threads", (s) => `/app/inbox?c=${s.threadsContact}`],
  ["simulator-threads", (s) => `/app/simulator?channel=${s.threads}`],
  ["simulator", () => "/app/simulator"],
  ["simulator-line", (s) => `/app/simulator?channel=${s.lineReady}`],
  ["settings", () => "/app/settings"],
  ["plan", () => "/app/settings/plan"],
  ["admin", () => "/admin"],
  ["reset-expired", () => "/reset-password"],
];
export const FAN: [name: string, path: (s: Seed) => string][] = [
  ["p-claim", (s) => `/p/${s.pages.claim.slug}`],
  ["p-quiz", (s) => `/p/${s.pages.quiz.slug}`],
  ["p-draw", (s) => `/p/${s.pages.openDraw.slug}`],
  ["p-draw-ended", (s) => `/p/${s.pages.draw.slug}`],
  ["p-line-draw", (s) => `/p/${s.pages.lineDraw.slug}`],
  ["p-line-english", (s) => `/p/${s.pages.lineEnglish.slug}`],
  ["p-paused", (s) => `/p/${s.pages.ended.slug}`],
  ["p-english", (s) => `/p/${s.pages.english.slug}`],
  ["p-draw-proof", (s) => `/p/${s.pages.draw.slug}/draw`],
  ["p-draw-proof-open", (s) => `/p/${s.pages.openDraw.slug}/draw`],
  ["p-report", (s) => `/p/${s.pages.claim.slug}/report`],
  ["p-report-english", (s) => `/p/${s.pages.english.slug}/report`],
  ["me-ask", () => "/me"],
  ["p-confirm", (s) => `/p/${s.pages.claim.slug}/confirm#x`],
];

/** 後台頁面多，拆成幾份才能同時檢查 */
export const MEMBER_PARTS = [0, 1, 2].map((part) => MEMBER.filter((_, i) => i % 3 === part));

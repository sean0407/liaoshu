import "server-only";
import { headers } from "next/headers";
import type { PageLocale } from "./pages/types";

/** 不屬於某個活動的粉絲頁面，用瀏覽器的語言 */
export const fanLocale = async (): Promise<PageLocale> => (/^zh/i.test((await headers()).get("accept-language") ?? "zh") ? "zh-TW" : "en");

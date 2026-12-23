// 支援的社群平台。前後端共用。

export type MetaPlatform = "instagram" | "facebook";
/** 用網頁授權連結的平台 */
export type OAuthPlatform = MetaPlatform | "threads";
export type Platform = OAuthPlatform | "line";
export const isOAuthPlatform = (value: unknown): value is OAuthPlatform => value === "instagram" || value === "facebook" || value === "threads";

export const PLATFORM_NAME: Record<Platform, string> = { instagram: "Instagram", facebook: "Facebook", line: "LINE", threads: "Threads" };

/**
 * 這個帳號現在收不收、送不送訊息。
 * LINE 還在設定、或設定檢查沒全過時，只要簽章驗證得過，就代表訊息真的送到了，照常處理，不能丟掉。
 * Threads 授權失效時回不了，但通知照樣會來，先收進收件匣等商家重新連結。
 */
export const channelActive = (channel: { platform: string; status: string }) =>
  channel.status === "connected" || ((channel.platform === "line" || channel.platform === "threads") && channel.status === "error");

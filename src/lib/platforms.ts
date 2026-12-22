// 支援的社群平台。前後端共用。

export type MetaPlatform = "instagram" | "facebook";
export type Platform = MetaPlatform | "line";

export const PLATFORM_NAME: Record<Platform, string> = { instagram: "Instagram", facebook: "Facebook", line: "LINE" };

/**
 * 這個帳號現在收不收、送不送訊息。
 * LINE 還在設定、或設定檢查沒全過時，只要簽章驗證得過，就代表訊息真的送到了，照常處理，不能丟掉。
 */
export const channelActive = (channel: { platform: string; status: string }) =>
  channel.status === "connected" || (channel.platform === "line" && channel.status === "error");

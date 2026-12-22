// 支援的社群平台。前後端共用。

export type MetaPlatform = "instagram" | "facebook";
export type Platform = MetaPlatform | "line";

export const PLATFORM_NAME: Record<Platform, string> = { instagram: "Instagram", facebook: "Facebook", line: "LINE" };

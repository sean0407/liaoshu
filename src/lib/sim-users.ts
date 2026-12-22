// 模擬器裡可以扮演的假顧客（前後端共用，所以獨立成一個不依賴 Node 模組的檔案）
export const SIM_USERS = [
  { id: "sim_user_amy", username: "amy_lin", name: "林小美" },
  { id: "sim_user_kevin", username: "kevin.w", name: "王凱文" },
] as const;

export type SimUserId = (typeof SIM_USERS)[number]["id"];

/** 模擬帳號的貼文代號 */
export const SIM_POSTS = ["post-1", "post-2", "post-3"];

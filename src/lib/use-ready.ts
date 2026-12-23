import { useSyncExternalStore } from "react";

const never = () => () => {};

/**
 * 頁面的程式載入完成了沒。由程式接手送出的表單，按鈕要等到這時才能按：
 * 太早按會變成瀏覽器自己送出，欄位內容（信箱、密鑰）會出現在網址上，畫面也不會有反應。
 */
export const useReady = () =>
  useSyncExternalStore(
    never,
    () => true,
    () => false,
  );

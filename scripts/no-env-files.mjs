// 正式建置前檢查：OpenNext 會把 .env 檔的內容打包進成品，有這些檔案就停下來。
import { readdirSync } from "node:fs";

const found = readdirSync(".").filter((name) => /^\.(env|dev\.vars)(\..+)?$/.test(name) && name !== ".env.example");
if (found.length > 0) {
  console.error(`這個資料夾有 ${found.join("、")}，裡面的值會被打包進正式版。請在乾淨的 clone 裡建置。`);
  process.exit(1);
}

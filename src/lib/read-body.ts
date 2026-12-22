/** 讀出請求內容，超過上限就停下來回傳 null。沒有寫長度的請求也擋得住。 */
export async function readBody(request: Request, max: number): Promise<string | null> {
  if (Number(request.headers.get("content-length") ?? 0) > max) return null;
  if (!request.body) return "";
  const decoder = new TextDecoder();
  let [size, text] = [0, ""];
  for await (const chunk of request.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > max) return null;
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}

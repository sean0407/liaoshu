/** 讀取失敗時直接丟出，讓出錯畫面接手；不能把「讀不到」當成「還沒有資料」。 */
export function must<T>(result: { data: T; error: { message: string } | null }): NonNullable<T> {
  if (result.error) throw new Error(result.error.message);
  return result.data as NonNullable<T>;
}

export function mustCount(result: { count: number | null; error: { message: string } | null }): number {
  if (result.error || result.count === null) throw new Error(result.error?.message ?? "no count");
  return result.count;
}

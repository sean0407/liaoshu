import { makeChallenge } from "@/lib/proof-of-work";

// 給瀏覽器一題防機器人的小題目。不查資料庫，被大量呼叫也不會拖慢別人。

export async function GET(request: Request) {
  const scope = new URL(request.url).searchParams.get("for") ?? "";
  if (!/^(signup|(entry|report):[a-z0-9]{6,40})$/.test(scope)) return new Response("Bad request", { status: 400 });
  return Response.json(makeChallenge(scope).challenge, { headers: { "Cache-Control": "no-store" } });
}

export type FakeAnswer = { json?: unknown; text?: string; status?: number; usage?: Record<string, number | null>; stop_reason?: string; delay?: number };
export type FakeBody = { model: string; max_tokens: number; system: unknown; messages: { role: string; content: string }[]; output_config?: { format?: { schema?: { properties?: Record<string, unknown> } } } };
export const PAGE: Record<string, unknown> & { questions: { prompt: string; options: { label: string; tag: string; result: number }[] }[] };
export function startFakeClaude(options?: { port?: number; answer?: (body: FakeBody, count: number) => FakeAnswer | Promise<FakeAnswer> }): Promise<{
  url: string;
  requests: { url: string; headers: Record<string, string>; body: FakeBody }[];
  close: () => Promise<void>;
}>;

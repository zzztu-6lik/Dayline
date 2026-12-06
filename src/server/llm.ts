import { getSettings } from "./settings.ts";

export interface LlmConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

/**
 * 只认 OpenAI 兼容的 /chat/completions，所以 DeepSeek、Kimi、Qwen、GLM、
 * OpenAI、Ollama、LM Studio 都能直接填进来。
 * 优先用界面上填的（存在库里），没有才回落到 .env。
 */
export function llmConfig(): LlmConfig | null {
  const settings = getSettings();
  const apiKey = settings.llmApiKey.trim();
  if (!apiKey) return null;
  return {
    baseUrl: settings.llmBaseUrl.trim() || "https://api.deepseek.com/v1",
    apiKey,
    model: settings.llmModel.trim() || "deepseek-chat",
  };
}

export function llmReady(): boolean {
  return llmConfig() !== null;
}

export function endpointOf(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, "");
  if (trimmed.endsWith("/chat/completions")) return trimmed;
  return `${trimmed}/chat/completions`;
}

async function chat(
  system: string,
  user: string,
  config: LlmConfig,
  options: { json?: boolean; timeoutMs?: number } = {},
): Promise<string> {
  const res = await fetch(endpointOf(config.baseUrl), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model: config.model,
      temperature: 0.1,
      ...(options.json ? { response_format: { type: "json_object" } } : {}),
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    }),
    signal: AbortSignal.timeout(options.timeoutMs ?? 60_000),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`模型接口返回 ${res.status}: ${body.slice(0, 300)}`);
  }

  const data = (await res.json()) as {
    choices?: { message?: { content?: string } }[];
  };
  const content = data.choices?.[0]?.message?.content;
  if (!content) throw new Error("模型没有返回内容");
  return content;
}

/** 让模型只吐 JSON；失败就抛错，由调用方降级到规则解析。 */
export async function chatJson(
  system: string,
  user: string,
  config: LlmConfig,
  timeoutMs = 60_000,
): Promise<string> {
  return chat(system, user, config, { json: true, timeoutMs });
}

/** 自由文本输出，写学习笔记用 */
export async function chatText(
  system: string,
  user: string,
  config: LlmConfig,
  timeoutMs = 90_000,
): Promise<string> {
  return chat(system, user, config, { json: false, timeoutMs });
}

/** 从可能带 ```json 围栏的回复里抠出 JSON。 */
export function extractJsonBlock(raw: string): unknown {
  const text = raw.trim();
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : text;
  const arrayStart = body.indexOf("[");
  const objectStart = body.indexOf("{");
  const start =
    arrayStart === -1 ? objectStart : objectStart === -1 ? arrayStart : Math.min(arrayStart, objectStart);
  if (start === -1) throw new Error("回复里没有 JSON");

  const opener = body[start];
  const closer = opener === "[" ? "]" : "}";
  const end = body.lastIndexOf(closer);
  if (end <= start) throw new Error("JSON 不完整");

  return JSON.parse(body.slice(start, end + 1));
}

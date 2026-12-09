import { getSettings } from "./settings.ts";

export interface LlmConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

/** 本机跑的模型（Ollama / LM Studio）不需要真密钥，给个占位符就行 */
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "0.0.0.0", "::1", "host.docker.internal"]);

export function isLocalEndpoint(baseUrl: string): boolean {
  try {
    const url = new URL(/^https?:\/\//i.test(baseUrl) ? baseUrl : `http://${baseUrl}`);
    return LOCAL_HOSTS.has(url.hostname.replace(/^\[|\]$/g, ""));
  } catch {
    return false;
  }
}

/**
 * 只认 OpenAI 兼容的 /chat/completions，所以 DeepSeek、Kimi、Qwen、GLM、
 * OpenAI、Ollama、LM Studio 都能直接填进来。
 * 优先用界面上填的（存在库里），没有才回落到 .env。
 */
export function llmConfig(): LlmConfig | null {
  const settings = getSettings();
  const baseUrl = settings.llmBaseUrl.trim() || "https://api.deepseek.com/v1";
  const apiKey = settings.llmApiKey.trim();
  // 本地端点不强制要 key，省得用户为了 Ollama 去编一串假的
  if (!apiKey && !isLocalEndpoint(baseUrl)) return null;
  return { baseUrl, apiKey: apiKey || "local", model: settings.llmModel.trim() || "deepseek-chat" };
}

export function llmReady(): boolean {
  return llmConfig() !== null;
}

export interface LlmTestResult {
  ok: boolean;
  model: string;
  reply?: string;
  error?: string;
  /** 这个端点能用的模型名（云端走 /v1/models，本地走 Ollama），方便界面里点选 */
  models?: string[];
}

/** 本机 Ollama 的默认地址；如果用户把接口地址配成了本地，就用他配的那个 */
const OLLAMA_DEFAULT = "http://127.0.0.1:11434/v1";

async function localBase(): Promise<string | null> {
  const configured = getSettings().llmBaseUrl.trim();
  if (configured && isLocalEndpoint(configured)) return configured;
  const models = await listLocalModels(OLLAMA_DEFAULT);
  return models ? OLLAMA_DEFAULT : null;
}

export interface ModelOption {
  id: string;
  label: string;
  kind: "auto" | "rule" | "local" | "config";
}

/**
 * 导入时可以选“这次用谁来抽”。
 * auto = 配了模型就用，没配就规则；rule = 强制不联网；
 * local:* = 本机 Ollama 里某个具体模型；config = 当前设置里那个。
 */
export async function listModelOptions(): Promise<ModelOption[]> {
  const options: ModelOption[] = [
    { id: "auto", label: "自动（配了模型就用模型）", kind: "auto" },
    { id: "rule", label: "只用规则解析（不联网）", kind: "rule" },
  ];

  const config = llmConfig();
  if (config) options.push({ id: "config", label: `当前设置：${config.model}${isLocalEndpoint(config.baseUrl) ? "（本地）" : "（云端 API）"}`, kind: "config" });

  const base = await localBase();
  if (base) {
    const models = (await listLocalModels(base)) ?? [];
    for (const name of models) {
      options.push({ id: `local:${name}`, label: name, kind: "local" });
    }
  }
  return options;
}

/** 把界面上选的 id 翻译成一次调用配置；null 表示走规则解析 */
export async function resolveModel(id: string | undefined): Promise<LlmConfig | null> {
  if (id === "rule") return null;
  if (id === "config") return llmConfig();
  if (id?.startsWith("local:")) {
    const base = await localBase();
    if (!base) return null;
    return { baseUrl: base, apiKey: "local", model: id.slice("local:".length) };
  }
  return llmConfig(); // auto 或没传：按设置来
}

/**
 * 拉一份这个端点能用的模型名。
 *
 * 两种协议都要认：
 *   - 云端（DeepSeek / Kimi / OpenAI / 中转站）：GET {base}/models，带 Bearer
 *   - 本机 Ollama：GET {origin}/api/tags
 *
 * 以前只处理第二种，所以填云端 API 时界面里永远列不出模型，得手打模型名。
 */
async function fetchModelNames(baseUrl: string, apiKey?: string): Promise<string[] | undefined> {
  const raw = /^https?:\/\//i.test(baseUrl) ? baseUrl : `http://${baseUrl}`;
  const base = raw.replace(/\/+$/, "");

  try {
    const url = base.endsWith("/v1") ? `${base}/models` : `${base}/v1/models`;
    const res = await fetch(url, {
      headers: apiKey ? { authorization: `Bearer ${apiKey}` } : {},
      signal: AbortSignal.timeout(6000),
    });
    if (res.ok) {
      const data = (await res.json()) as { data?: { id?: string }[] };
      const names = (data.data ?? [])
        .map((m) => m.id)
        .filter((id): id is string => Boolean(id))
        .sort();
      if (names.length) return names;
    }
  } catch {
    /* 换 Ollama 那条路 */
  }

  if (!isLocalEndpoint(base)) return undefined;
  try {
    const origin = new URL(base).origin;
    const res = await fetch(`${origin}/api/tags`, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return undefined;
    const data = (await res.json()) as { models?: { name?: string }[] };
    const names = (data.models ?? []).map((m) => m.name).filter((n): n is string => Boolean(n));
    return names.length ? names : undefined;
  } catch {
    return undefined;
  }
}

async function listLocalModels(baseUrl: string): Promise<string[] | undefined> {
  if (!isLocalEndpoint(baseUrl)) return undefined;
  return fetchModelNames(baseUrl);
}

/** 界面上的「测试连接」：真的发一句话过去，通不通当场知道 */
export async function testLlm(config: LlmConfig): Promise<LlmTestResult> {
  // 云端和本地都试着列一下模型，界面上就能直接点选
  const models = await fetchModelNames(config.baseUrl, config.apiKey);
  try {
    const reply = await chatText(
      "你是一个连通性测试助手，只回复两个字。",
      "回复：可以",
      config,
      60_000,
    );
    return { ok: true, model: config.model, reply: reply.trim().slice(0, 40), models };
  } catch (error) {
    return { ok: false, model: config.model, error: (error as Error).message, models };
  }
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
  if (!options.json) return rawChat(system, user, config, options);

  try {
    return await rawChat(system, user, config, options);
  } catch (error) {
    // 本地推理服务（vLLM / llama.cpp / 部分 LM Studio 版本）可能不认 response_format，
    // 直接 400。退回纯文本模式，靠 extractJsonBlock 自己抠 JSON。
    const message = (error as Error).message;
    if (/response_format|json_object|\b(400|422)\b/i.test(message)) {
      return rawChat(system, user, config, { ...options, json: false });
    }
    throw error;
  }
}

async function rawChat(
  system: string,
  user: string,
  config: LlmConfig,
  options: { json?: boolean; timeoutMs?: number } = {},
): Promise<string> {
  // Qwen3 默认先输出一大段思考链，抽取任务能拖到两分钟以上。
  // 它认这个软开关：在用户消息末尾加 /no_think 就直接回答。
  const thinkHint = /^qwen3/i.test(config.model) ? " /no_think" : "";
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
        { role: "user", content: `${user}${thinkHint}` },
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

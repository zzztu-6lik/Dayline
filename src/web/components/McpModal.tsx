import { useEffect, useState } from "react";
import { Modal } from "./Modal.tsx";

interface Config {
  stdioCommand: string;
  json: unknown;
}

export function McpModal({ onClose }: { onClose: () => void }) {
  const [config, setConfig] = useState<Config | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    void fetch("/api/mcp-config")
      .then((res) => res.json())
      .then((data: Config) => setConfig(data))
      .catch(() => setConfig(null));
  }, []);

  const snippet = config ? JSON.stringify(config.json, null, 2) : "加载中…";

  return (
    <Modal
      title="把 Dayline 接进你的 AI"
      subtitle="两条路，选一条就行"
      onClose={onClose}
      wide
      footer={
        <>
          <span className="text-[11px] text-stone-400">改完配置要重启对应的 AI 客户端</span>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            关闭
          </button>
        </>
      }
    >
      <div className="space-y-5">
        <section>
          <h3 className="text-[13px] font-semibold text-stone-800">
            1. 支持 MCP 的客户端（Claude Desktop / Cursor / Cherry Studio）
          </h3>
          <p className="mt-1 text-xs leading-5 text-stone-500">
            把下面这段加进客户端的 MCP 配置里。之后你在对话里说「帮我周三下午三点投字节」，
            它会直接问你要不要写进日历。
          </p>
          <pre className="mt-2 overflow-x-auto rounded-xl bg-stone-900 px-3 py-2.5 text-[11px] leading-5 text-stone-100">
            {snippet}
          </pre>
          <div className="mt-2 flex items-center gap-2">
            <button
              type="button"
              className="btn btn-outline h-7 px-2.5 text-[11px]"
              onClick={async () => {
                await navigator.clipboard.writeText(snippet);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
            >
              {copied ? "已复制" : "复制配置"}
            </button>
          </div>

          <p className="mt-2 text-[11px] leading-5 text-stone-400">
            上面那段里有一行 <code className="rounded bg-stone-100 px-1">"name": "dayline"</code>，
            是给 Cherry Studio 用的——它的校验把 name 当必填，没有就报「无效输入」。
            其他客户端会忽略这一行，不用删。
          </p>
        </section>

        <section>
          <h3 className="text-[13px] font-semibold text-stone-800">2. 任何 AI（不用配置）</h3>
          <p className="mt-1 text-xs leading-5 text-stone-500">
            把对话内容复制出来，点页头的「导入对话」，粘贴进去，勾选条目写入。
            豆包、Kimi、ChatGPT 网页版、甚至你自己的聊天记录文件都行。
          </p>
        </section>
      </div>
    </Modal>
  );
}

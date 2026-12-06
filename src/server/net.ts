import os from "node:os";
import type { IncomingMessage } from "node:http";

/** 只有本机自己发起的请求才免访问码 */
export function isLoopback(remote: string | undefined): boolean {
  if (!remote) return false;
  return remote === "127.0.0.1" || remote === "::1" || remote === "::ffff:127.0.0.1";
}

export function readCookie(header: string | undefined, name: string): string {
  if (!header) return "";
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return "";
}

export function authorized(req: IncomingMessage, pin: string): boolean {
  if (isLoopback(req.socket.remoteAddress)) return true;
  const header = req.headers["x-dayline-pin"];
  if (typeof header === "string" && header === pin) return true;
  return readCookie(req.headers.cookie, "dayline_pin") === pin;
}

/** 局域网 IPv4 地址，用来拼手机访问的 URL */
export function lanAddress(): string | null {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const item of list ?? []) {
      if (item.family === "IPv4" && !item.internal) return item.address;
    }
  }
  return null;
}

export function lanEnabled(): boolean {
  return process.env.DAYLINE_LAN === "1";
}

/**
 * 界面显示偏好：字号缩放 + 是否加粗。
 * 存在 localStorage（只影响这台机器的这个浏览器），不走后端。
 */

const SCALE_KEY = "dayline.uiScale";
const BOLD_KEY = "dayline.uiBold";

export const SCALES = [
  { value: 1, label: "标准" },
  { value: 1.1, label: "大" },
  { value: 1.2, label: "更大" },
  { value: 1.35, label: "特大" },
] as const;

export function getScale(): number {
  try {
    const raw = Number(localStorage.getItem(SCALE_KEY));
    return SCALES.some((item) => item.value === raw) ? raw : 1;
  } catch {
    return 1;
  }
}

export function getBold(): boolean {
  try {
    return localStorage.getItem(BOLD_KEY) === "1";
  } catch {
    return false;
  }
}

export function applyDisplay(): void {
  const root = document.documentElement;
  const scale = getScale();
  root.style.zoom = scale === 1 ? "" : String(scale);
  if (getBold()) root.dataset.bold = "1";
  else delete root.dataset.bold;
}

export function setScale(value: number): void {
  try {
    localStorage.setItem(SCALE_KEY, String(value));
  } catch {
    /* 隐身模式存不了，本次有效即可 */
  }
  applyDisplay();
}

export function setBold(value: boolean): void {
  try {
    localStorage.setItem(BOLD_KEY, value ? "1" : "0");
  } catch {
    /* 同上 */
  }
  applyDisplay();
}

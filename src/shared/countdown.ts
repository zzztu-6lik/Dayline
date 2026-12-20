export function countdown(input: string) {
  const m = input.normalize("NFKC").trim().match(/^(\d{1,5})\s*(秒钟?|分钟|小时)\s*之?后[,\s]*提醒我\s*([^;\n]+)$/);
  if (!m || !Number(m[1]) || !m[3].trim()) return null;
  const unit = m[2] === "小时" ? 3600000 : m[2] === "分钟" ? 60000 : 1000;
  return { delay: Number(m[1]) * unit, title: m[3].trim(), label: m[1] + m[2] + "后提醒" };
}

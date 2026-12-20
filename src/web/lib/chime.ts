/**
 * 提醒音：不用任何音频文件，WebAudio 现场合成一个柔和的两声短音。
 * 浏览器要求先有用户交互才能出声，所以第一次点击/按键时解锁。
 */

let context: AudioContext | null = null;
let unlocked = false;

const SOUND_KEY = "dayline.sound";

export function getSoundOn(): boolean {
  try {
    return localStorage.getItem(SOUND_KEY) !== "0";
  } catch {
    return true;
  }
}

export function setSoundOn(value: boolean): void {
  try {
    localStorage.setItem(SOUND_KEY, value ? "1" : "0");
  } catch {
    /* 隐身模式算了 */
  }
}

function ensureContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!context) context = new Ctor();
  return context;
}

/** 在任意一次用户手势里调一下，避免首次提醒没声音 */
export function unlockChime(): void {
  if (unlocked) return;
  const ctx = ensureContext();
  if (!ctx) return;
  if (ctx.state === "suspended") void ctx.resume();
  unlocked = true;
}

/**
 * 两声「叮—咚」，正弦波 + 指数衰减，音量很低。
 * 432/576Hz 是五度关系，听起来是柔和的提示而不是闹钟。
 */
export function playChime(): void {
  const ctx = ensureContext();
  if (!ctx || ctx.state !== "running") return;

  const master = ctx.createGain();
  // 独立于系统音量，仅提高网页提示音的增益。
  master.gain.value = 0.32;
  master.connect(ctx.destination);

  const notes = [
    { freq: 576, at: 0, dur: 0.5 },
    { freq: 432, at: 0.22, dur: 0.7 },
  ];

  for (const note of notes) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const start = ctx.currentTime + note.at;

    osc.type = "sine";
    osc.frequency.value = note.freq;

    // 快速起音 + 缓慢衰减，避免"咔"的一声
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(1, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, start + note.dur);

    osc.connect(gain);
    gain.connect(master);
    osc.start(start);
    osc.stop(start + note.dur + 0.05);
  }
}

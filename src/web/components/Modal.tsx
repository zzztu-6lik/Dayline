import { useEffect, type ReactNode } from "react";

interface Props {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  /** 笔记那种「摊开一本书」的版式：更宽、更高，正文区自己排 */
  book?: boolean;
}

export function Modal({ title, subtitle, onClose, children, footer, wide, book }: Props) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-stone-900/25 backdrop-blur-[2px]"
        onClick={onClose}
        aria-hidden
      />
      <div
        role="dialog"
        aria-modal="true"
        className={`animate-in relative flex w-full flex-col overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-stone-900/5 ${
          book ? "h-[86vh] max-w-5xl" : wide ? "max-h-[88vh] max-w-2xl" : "max-h-[88vh] max-w-lg"
        }`}
      >
        <div className="flex items-start justify-between gap-4 border-b border-stone-100 px-5 py-4">
          <div>
            <h2 className="text-[15px] font-semibold tracking-tight text-stone-900">{title}</h2>
            {subtitle ? <p className="mt-0.5 text-xs text-stone-400">{subtitle}</p> : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="btn btn-ghost -mr-1 -mt-1 h-8 w-8 rounded-lg p-0 text-lg leading-none"
            aria-label="关闭"
          >
            ×
          </button>
        </div>
        <div className={book ? "min-h-0 flex-1 overflow-hidden" : "flex-1 overflow-y-auto px-5 py-4"}>{children}</div>
        {footer ? (
          <div className="flex items-center justify-between gap-3 border-t border-stone-100 bg-stone-50/60 px-5 py-3">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}

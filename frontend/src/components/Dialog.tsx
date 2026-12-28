import { useEffect, useId, useRef, type FormEvent, type ReactNode } from 'react';
import { X } from 'lucide-react';

interface DialogProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** Buttons at the bottom, always in sight. */
  footer?: ReactNode;
  /** Makes the whole window a form. */
  onSubmit?: (e: FormEvent) => void;
  size?: 'md' | 'lg' | 'xl';
}

const WIDTH = { md: 'max-w-xl', lg: 'max-w-3xl', xl: 'max-w-5xl' };

/** Window over the page. The browser keeps the focus inside it and closes it with Esc; at the end the focus goes back to what opened it. */
export function Dialog({ title, onClose, children, footer, onSubmit, size = 'md' }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const opener = document.activeElement as HTMLElement | null;
    if (!dialog.open) dialog.showModal();
    // Straight to the first field, not to the button that closes
    bodyRef.current?.querySelector<HTMLElement>('input:not([type="hidden"]):not(:disabled), select:not(:disabled), textarea, button')?.focus();
    return () => {
      dialog.close();
      opener?.focus(); // the window is already out of the page, so the browser would not do it
    };
  }, []);

  const content = (
    <>
      <div className="flex items-center justify-between gap-4 border-b border-line px-5 py-3">
        <h2 id={id} className="text-lead font-semibold text-ink">
          {title}
        </h2>
        <button type="button" onClick={onClose} aria-label="Fechar" className="btn btn-quiet text-muted">
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
      <div ref={bodyRef} className="min-h-0 flex-1 overflow-y-auto p-5">
        {children}
      </div>
      {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
    </>
  );
  const box = 'flex max-h-[92dvh] flex-col';
  return (
    <dialog
      ref={ref}
      role="dialog"
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault(); // React decides when it leaves
        onClose();
      }}
      className={`m-auto w-[calc(100%-1.5rem)] ${WIDTH[size]} rounded-block border border-line-strong bg-ground p-0 text-ink shadow-md backdrop:bg-black/50`}
    >
      {onSubmit ? (
        <form onSubmit={onSubmit} className={box}>
          {content}
        </form>
      ) : (
        <div className={box}>{content}</div>
      )}
    </dialog>
  );
}

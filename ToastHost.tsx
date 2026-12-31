import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react';

export type ToastTone = 'info' | 'success' | 'warning' | 'error';

export interface ToastMessage {
  id: number;
  text: string;
  tone: ToastTone;
}

interface ToastHostProps {
  toast: ToastMessage | null;
}

export function ToastHost({ toast }: ToastHostProps) {
  if (!toast) return null;

  const toneStyles: Record<ToastTone, string> = {
    info: 'bg-[#12151C]/95 border-[#303746] text-[#F6F7FA]',
    success: 'bg-[#0B1B12]/95 border-[#22C55E]/40 text-[#22C55E]',
    warning: 'bg-[#1C160A]/95 border-[#F59E0B]/40 text-[#F59E0B]',
    error: 'bg-[#1F0C0F]/95 border-[#EF4444]/40 text-[#EF4444]',
  };

  const Icon =
    toast.tone === 'success'
      ? CheckCircle2
      : toast.tone === 'warning'
        ? AlertTriangle
        : toast.tone === 'error'
          ? XCircle
          : Info;

  return (
    <div
      role="status"
      aria-live="polite"
      className={`animate-toast-in pointer-events-none fixed top-4 left-1/2 z-[120] flex max-w-[calc(100vw-32px)] items-center gap-2 rounded-full border px-4 py-2.5 text-sm font-medium shadow-2xl backdrop-blur-md ${toneStyles[toast.tone]}`}
    >
      <Icon className="h-4 w-4 shrink-0" />
      <span className="truncate">{toast.text}</span>
    </div>
  );
}

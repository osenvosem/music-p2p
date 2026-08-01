import { toast } from 'sonner';

export function showError(message: string, opts?: { duration?: number }): void {
  toast.error(message, {
    id: message,
    ...(opts?.duration ? { duration: opts.duration } : {}),
  });
}

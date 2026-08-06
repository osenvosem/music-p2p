import { Toaster as Sonner, type ToasterProps } from 'sonner';
import { useSettingsStore } from '@/stores/settingsStore';

const Toaster = ({ ...props }: ToasterProps) => {
  const theme = useSettingsStore((s) => s.resolvedTheme);
  return (
    <Sonner
      theme={theme}
      className="toaster group"
      position="bottom-right"
      toastOptions={{
        style: {
          background: 'var(--color-popover)',
          color: 'var(--color-popover-foreground)',
          border: '1px solid var(--color-border)',
          backdropFilter: 'blur(20px)',
          WebkitBackdropFilter: 'blur(20px)',
        },
      }}
      {...props}
    />
  );
};

export { Toaster };

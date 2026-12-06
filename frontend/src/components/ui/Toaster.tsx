import { Toaster as SonnerToaster } from 'sonner';

export function Toaster() {
  return (
    <SonnerToaster
      position="top-right"
      duration={4000}
      closeButton
      toastOptions={{
        classNames: {
          toast:
            'group font-sans bg-white text-text border border-border rounded-card shadow-md px-4 py-3 text-sm',
          title: 'font-semibold text-text text-sm',
          description: 'text-muted text-[13px]',
          actionButton:
            'bg-primary text-white hover:bg-primary-hover rounded-button px-3 py-1.5 text-xs font-semibold',
          cancelButton:
            'bg-surface text-muted hover:text-text rounded-button px-3 py-1.5 text-xs font-medium',
          closeButton:
            'bg-white border border-border text-muted hover:text-text focus-visible:ring-2 focus-visible:ring-primary',
          success: 'border-success/30 text-text [&_[data-icon]]:text-success',
          error: 'border-danger/30 text-text [&_[data-icon]]:text-danger',
          warning: 'border-warning/30 text-text [&_[data-icon]]:text-warning',
          info: 'border-info/30 text-text [&_[data-icon]]:text-info',
        },
      }}
    />
  );
}

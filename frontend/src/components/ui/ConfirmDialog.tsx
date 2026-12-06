import * as React from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/cn';

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'default' | 'destructive';
  onConfirm: () => void | Promise<void>;
  loading?: boolean;
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  variant = 'default',
  onConfirm,
  loading = false,
}: ConfirmDialogProps) {
  const handleOpenChange = (nextOpen: boolean) => {
    if (loading && !nextOpen) return;
    onOpenChange(nextOpen);
  };

  return (
    <Dialog.Root modal={true} open={open} onOpenChange={handleOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay
          className={cn(
            'fixed inset-0 z-50 bg-text/30 backdrop-blur-[1px]',
            'transition-opacity duration-200 ease-out',
          )}
        />
        <Dialog.Content
          onEscapeKeyDown={(e) => {
            if (loading) e.preventDefault();
          }}
          onPointerDownOutside={(e) => {
            if (loading) e.preventDefault();
          }}
          onInteractOutside={(e) => {
            if (loading) e.preventDefault();
          }}
          className={cn(
            'fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-[440px] -translate-x-1/2 -translate-y-1/2',
            'rounded-dialog border border-border bg-white p-6 shadow-xl',
            'focus:outline-none',
          )}
        >
          {variant === 'destructive' && (
            <div className="mb-4 inline-flex h-10 w-10 items-center justify-center rounded-full bg-danger/10 text-danger">
              <AlertTriangle className="h-5 w-5" aria-hidden="true" />
            </div>
          )}

          <Dialog.Title className="text-lg font-semibold leading-6 text-text">
            {title}
          </Dialog.Title>

          <Dialog.Description className="mt-2 text-sm leading-relaxed text-muted">
            {description}
          </Dialog.Description>

          <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              variant="secondary"
              size="md"
              disabled={loading}
              onClick={() => handleOpenChange(false)}
            >
              {cancelLabel}
            </Button>

            <Button
              variant={variant === 'destructive' ? 'destructive' : 'primary'}
              size="md"
              loading={loading}
              disabled={loading}
              onClick={() => {
                void onConfirm();
              }}
            >
              {confirmLabel}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

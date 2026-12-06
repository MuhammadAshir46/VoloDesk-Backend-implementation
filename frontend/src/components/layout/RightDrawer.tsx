import * as React from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { cn } from '@/lib/cn';

export interface RightDrawerContextValue {
  activeId: string | null;
  open: (id: string, node: React.ReactNode, title?: string) => void;
  close: () => void;
}

const RightDrawerContext = React.createContext<RightDrawerContextValue | null>(null);

export function RightDrawerProvider({ children }: { children: React.ReactNode }) {
  const existingCtx = React.useContext(RightDrawerContext);
  const [activeId, setActiveId] = React.useState<string | null>(null);
  const [content, setContent] = React.useState<React.ReactNode>(null);
  const [title, setTitle] = React.useState<string>('Details');

  const open = React.useCallback((id: string, node: React.ReactNode, drawerTitle?: string) => {
    setActiveId(id);
    setContent(node);
    setTitle(drawerTitle ?? 'Details');
  }, []);

  const close = React.useCallback(() => {
    setActiveId(null);
  }, []);

  const value = React.useMemo<RightDrawerContextValue>(
    () => ({
      activeId,
      open,
      close,
    }),
    [activeId, open, close],
  );

  // If already wrapped by an outer RightDrawerProvider, avoid creating duplicate portals
  if (existingCtx) {
    return <>{children}</>;
  }

  return (
    <RightDrawerContext.Provider value={value}>
      {children}

      <Dialog.Root
        modal={true}
        open={activeId !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen) close();
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay
            className={cn(
              'fixed inset-0 z-40 bg-text/25 backdrop-blur-[1px]',
              'transition-opacity duration-200 ease-out',
            )}
          />
          <Dialog.Content
            className={cn(
              'fixed inset-y-0 right-0 z-50 flex w-full max-w-[480px] flex-col',
              'border-l border-border bg-white shadow-xl',
              'transition-transform duration-200 ease-out focus:outline-none',
            )}
          >
            <div className="flex h-16 shrink-0 items-center justify-between border-b border-border px-6">
              <Dialog.Title className="text-base font-semibold text-text truncate">
                {title}
              </Dialog.Title>
              <Dialog.Close asChild>
                <button
                  type="button"
                  aria-label="Close panel"
                  className={cn(
                    'inline-flex h-8 w-8 items-center justify-center rounded-button text-muted',
                    'transition-colors duration-150 hover:bg-surface hover:text-text',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2',
                  )}
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </Dialog.Close>
            </div>

            <Dialog.Description className="sr-only">
              Contextual detail panel
            </Dialog.Description>

            <div className="flex-1 overflow-y-auto p-6">
              {content ?? (
                <p className="text-sm text-muted">
                  Contextual details will appear here when an item is selected.
                </p>
              )}
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </RightDrawerContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useRightDrawer(): RightDrawerContextValue {
  const ctx = React.useContext(RightDrawerContext);
  if (!ctx) {
    throw new Error('useRightDrawer must be used within a RightDrawerProvider');
  }
  return ctx;
}

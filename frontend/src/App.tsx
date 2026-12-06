import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from 'react-router-dom';
import { queryClient } from '@/lib/queryClient';
import { AuthProvider } from '@/hooks/useAuth';
import { SocketStatusProvider } from '@/components/layout/SocketStatusChip';
import { RightDrawerProvider } from '@/components/layout/RightDrawer';
import { TooltipProvider } from '@/components/ui/Tooltip';
import { Toaster } from '@/components/ui/Toaster';
import { router } from '@/routes';

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider delayDuration={200}>
        <AuthProvider>
          <SocketStatusProvider>
            <RightDrawerProvider>
              <RouterProvider router={router} />
              <Toaster />
            </RightDrawerProvider>
          </SocketStatusProvider>
        </AuthProvider>
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;

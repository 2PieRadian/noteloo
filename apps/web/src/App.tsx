import React, { useEffect, useRef } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import * as Sentry from '@sentry/react';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { TooltipProvider } from '@noteloo/ui';
import { AppShell } from './components/AppShell.js';
import { useNotelooAuth } from './lib/authProvider.js';
import { ToastViewport } from './lib/toast.js';
import { DashboardPage } from './pages/DashboardPage.js';
import { ConverterPage } from './pages/ConverterPage.js';
import { LivePage } from './pages/LivePage.js';
import { LoginPage } from './pages/LoginPage.js';
import { SettingsPage } from './pages/SettingsPage.js';
import { SignupPage } from './pages/SignupPage.js';
import { StudioPage } from './pages/StudioPage.js';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 20_000,
      retry: 2,
      retryDelay: (attempt) => Math.min(750 * 2 ** attempt, 3000),
    },
  },
});

function AuthQuerySync(): null {
  const { user } = useNotelooAuth();
  const qc = useQueryClient();
  const prevUserIdRef = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    const currentId = user?.id ?? null;
    if (prevUserIdRef.current !== undefined && prevUserIdRef.current !== currentId) {
      qc.clear();
    }
    prevUserIdRef.current = currentId;
  }, [user?.id, qc]);

  return null;
}

const SentryRoutes = Sentry.wrapReactRouterRouting(Routes);

function RequireAuth({ children }: { children: React.ReactNode }): React.JSX.Element {
  const { isLoaded, isSignedIn } = useNotelooAuth();
  if (!isLoaded) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-[#09090B] text-xs text-[#A1A1AA]">
        Loading Noteloo Studio...
      </div>
    );
  }
  if (!isSignedIn) {
    return <Navigate to="/login" replace />;
  }
  return <>{children}</>;
}

export function App(): React.JSX.Element {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthQuerySync />
      <TooltipProvider>
        <BrowserRouter>
          <Sentry.ErrorBoundary
            fallback={
              <div className="flex h-screen w-screen items-center justify-center bg-[#09090B] text-sm text-[#A1A1AA]">
                Something went wrong. Please refresh the page.
              </div>
            }
          >
            <SentryRoutes>
              <Route path="/login/*" element={<LoginPage />} />
              <Route path="/signup/*" element={<SignupPage />} />

              <Route
                path="/dashboard"
                element={
                  <RequireAuth>
                    <AppShell>
                      <DashboardPage />
                    </AppShell>
                  </RequireAuth>
                }
              />
              <Route
                path="/studio/new"
                element={
                  <RequireAuth>
                    <StudioPage />
                  </RequireAuth>
                }
              />
              <Route
                path="/studio/:projectId"
                element={
                  <RequireAuth>
                    <StudioPage />
                  </RequireAuth>
                }
              />
              <Route
                path="/live"
                element={
                  <RequireAuth>
                    <AppShell>
                      <LivePage />
                    </AppShell>
                  </RequireAuth>
                }
              />
              <Route
                path="/converter"
                element={
                  <RequireAuth>
                    <AppShell>
                      <ConverterPage />
                    </AppShell>
                  </RequireAuth>
                }
              />
              <Route
                path="/settings"
                element={
                  <RequireAuth>
                    <AppShell>
                      <SettingsPage />
                    </AppShell>
                  </RequireAuth>
                }
              />
              <Route
                path="/settings/profile"
                element={
                  <RequireAuth>
                    <AppShell>
                      <SettingsPage />
                    </AppShell>
                  </RequireAuth>
                }
              />
              <Route
                path="/settings/preferences"
                element={
                  <RequireAuth>
                    <AppShell>
                      <SettingsPage />
                    </AppShell>
                  </RequireAuth>
                }
              />

              <Route path="*" element={<Navigate to="/dashboard" replace />} />
            </SentryRoutes>
          </Sentry.ErrorBoundary>
          </BrowserRouter>
          <ToastViewport />
        </TooltipProvider>
    </QueryClientProvider>
  );
}

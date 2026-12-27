import React, { useEffect, useRef } from 'react';
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import * as Sentry from '@sentry/react';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { stopAllAudioEngines } from '@noteloo/audio-engine';
import { useStudioStore } from '@noteloo/editor-core';
import { NotelooLogo, TooltipProvider } from '@noteloo/ui';
import { AppShell } from './components/AppShell.js';
import { useNotelooAuth } from './lib/authProvider.js';
import { ToastViewport } from './lib/toast.js';
import { BlogDetailPage } from './pages/BlogDetailPage.js';
import { BlogsPage } from './pages/BlogsPage.js';
import { DashboardPage } from './pages/DashboardPage.js';
import { ConverterPage } from './pages/ConverterPage.js';
import { LivePage } from './pages/LivePage.js';
import { LoginPage } from './pages/LoginPage.js';
import { PracticePage } from './pages/PracticePage.js';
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

function RouteAudioGuard(): null {
  const { pathname } = useLocation();
  const prevPathRef = useRef<string | null>(null);

  useEffect(() => {
    if (prevPathRef.current !== null && prevPathRef.current !== pathname) {
      stopAllAudioEngines();
      useStudioStore.getState().setPlaying(false);
    }
    prevPathRef.current = pathname;
  }, [pathname]);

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

function BlogRouteShell({ children }: { children: React.ReactNode }): React.JSX.Element {
  const { isLoaded, isSignedIn } = useNotelooAuth();
  if (isLoaded && isSignedIn) {
    return <AppShell>{children}</AppShell>;
  }

  return (
    <div className="flex min-h-screen flex-col bg-[#09090B] text-[#E4E4E7]">
      <nav className="sticky top-0 z-20 border-b border-[#292933] bg-[#09090B]/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-6">
          <Link to="/blogs" className="inline-flex items-center">
            <NotelooLogo size="sm" />
          </Link>
          <div className="flex items-center gap-3">
            <Link
              to="/blogs"
              className="text-xs font-medium text-[#A1A1AA] transition-colors hover:text-[#E4E4E7]"
            >
              Blogs
            </Link>
            <Link
              to="/login"
              className="rounded-lg bg-[#8B5CF6] px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#7C3AED]"
            >
              Open Studio
            </Link>
          </div>
        </div>
      </nav>
      <main className="flex-1">{children}</main>
    </div>
  );
}

export function App(): React.JSX.Element {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthQuerySync />
      <TooltipProvider>
        <BrowserRouter>
          <RouteAudioGuard />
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
                path="/practice"
                element={
                  <RequireAuth>
                    <AppShell>
                      <PracticePage />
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
                path="/blogs"
                element={
                  <BlogRouteShell>
                    <BlogsPage />
                  </BlogRouteShell>
                }
              />
              <Route
                path="/blogs/:slug"
                element={
                  <BlogRouteShell>
                    <BlogDetailPage />
                  </BlogRouteShell>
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
                path="/settings/appearance"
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

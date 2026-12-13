import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ClerkProvider,
  useAuth as useClerkAuth,
  useClerk,
  useUser as useClerkUser,
} from '@clerk/react';
import type { UserSettings } from '@noteloo/shared';

const DEV_SESSION_STORAGE_KEY = 'noteloo_dev_session_v1';

interface DevSession {
  token: string;
  user: UserSettings;
}

export interface NotelooAuthContextValue {
  mode: 'clerk' | 'dev';
  isLoaded: boolean;
  isSignedIn: boolean;
  user: {
    id: string;
    email: string;
    displayName: string;
    avatarUrl: string | null;
  } | null;
  getToken: (options?: { skipCache?: boolean }) => Promise<string | null>;
  devLogin: (email: string, displayName?: string) => Promise<void>;
  signOut: () => Promise<void>;
  openUserProfile?: () => void;
}

const NotelooAuthContext = createContext<NotelooAuthContextValue | null>(null);

const CLERK_PUBLISHABLE_KEY = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY as string | undefined;

function ClerkAuthBridge({ children }: { children: React.ReactNode }): React.JSX.Element {
  const { isLoaded: isAuthLoaded, isSignedIn, getToken, signOut } = useClerkAuth();
  const { isLoaded: isUserLoaded, user } = useClerkUser();
  const { openUserProfile } = useClerk();

  const isLoaded = isAuthLoaded && (!isSignedIn || isUserLoaded);

  const getTokenRef = useRef(getToken);
  getTokenRef.current = getToken;
  const signOutRef = useRef(signOut);
  signOutRef.current = signOut;
  const openUserProfileRef = useRef(openUserProfile);
  openUserProfileRef.current = openUserProfile;

  // Keep callbacks referentially stable across Clerk background refreshes so API clients don't recreate mid-session.
  const stableGetToken = useCallback(
    async (options?: { skipCache?: boolean }) => (await getTokenRef.current(options)) ?? null,
    [],
  );
  const stableSignOut = useCallback(async () => {
    await signOutRef.current({ redirectUrl: '/login' });
  }, []);
  const stableOpenUserProfile = useCallback(() => {
    openUserProfileRef.current();
  }, []);
  const devLogin = useCallback(async () => {
    throw new Error('Use Clerk sign-in UI when Clerk is configured.');
  }, []);

  const userId = user?.id ?? null;
  const userEmail = user?.primaryEmailAddress?.emailAddress ?? '';
  const userDisplayName = user
    ? user.fullName ||
      user.username ||
      user.primaryEmailAddress?.emailAddress?.split('@')[0] ||
      'Creator'
    : '';
  const userAvatarUrl = user?.imageUrl ?? null;

  const authUser = useMemo(
    () =>
      userId
        ? {
            id: userId,
            email: userEmail,
            displayName: userDisplayName,
            avatarUrl: userAvatarUrl,
          }
        : null,
    [userId, userEmail, userDisplayName, userAvatarUrl],
  );

  const value = useMemo<NotelooAuthContextValue>(
    () => ({
      mode: 'clerk',
      isLoaded,
      isSignedIn: Boolean(isSignedIn),
      user: authUser,
      getToken: stableGetToken,
      devLogin,
      signOut: stableSignOut,
      openUserProfile: stableOpenUserProfile,
    }),
    [
      isLoaded,
      isSignedIn,
      authUser,
      stableGetToken,
      devLogin,
      stableSignOut,
      stableOpenUserProfile,
    ],
  );

  return <NotelooAuthContext.Provider value={value}>{children}</NotelooAuthContext.Provider>;
}

function DevAuthProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const [session, setSession] = useState<DevSession | null>(null);
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(DEV_SESSION_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as DevSession;
        if (parsed?.token && parsed?.user?.userId) {
          setSession(parsed);
        }
      }
    } catch {
      // ignore corrupted storage
    } finally {
      setIsLoaded(true);
    }
  }, []);

  const devLogin = useCallback(async (email: string, displayName?: string) => {
    const res = await fetch('/api/auth/dev-login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, displayName }),
    });
    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(errBody.error || 'Authentication failed');
    }
    const data = (await res.json()) as DevSession;
    localStorage.setItem(DEV_SESSION_STORAGE_KEY, JSON.stringify(data));
    setSession(data);
  }, []);

  const signOut = useCallback(async () => {
    localStorage.removeItem(DEV_SESSION_STORAGE_KEY);
    setSession(null);
  }, []);

  const sessionRef = useRef(session);
  sessionRef.current = session;
  const getToken = useCallback(
    async (_options?: { skipCache?: boolean }) => sessionRef.current?.token ?? null,
    [],
  );

  const devUserId = session?.user.userId ?? null;
  const devUserEmail = session?.user.email ?? '';
  const devUserDisplayName = session?.user.displayName ?? '';
  const devUserAvatarUrl = session?.user.avatarUrl ?? null;

  const devUser = useMemo(
    () =>
      devUserId
        ? {
            id: devUserId,
            email: devUserEmail,
            displayName: devUserDisplayName,
            avatarUrl: devUserAvatarUrl,
          }
        : null,
    [devUserId, devUserEmail, devUserDisplayName, devUserAvatarUrl],
  );

  const value = useMemo<NotelooAuthContextValue>(
    () => ({
      mode: 'dev',
      isLoaded,
      isSignedIn: Boolean(devUserId),
      user: devUser,
      getToken,
      devLogin,
      signOut,
    }),
    [isLoaded, devUserId, devUser, getToken, devLogin, signOut],
  );

  return <NotelooAuthContext.Provider value={value}>{children}</NotelooAuthContext.Provider>;
}

export function NotelooAuthProvider({
  children,
}: {
  children: React.ReactNode;
}): React.JSX.Element {
  if (CLERK_PUBLISHABLE_KEY) {
    return (
      <ClerkProvider
        publishableKey={CLERK_PUBLISHABLE_KEY}
        signInUrl="/login"
        signUpUrl="/signup"
        signInFallbackRedirectUrl="/dashboard"
        signUpFallbackRedirectUrl="/dashboard"
        afterSignOutUrl="/login"
        appearance={{
          variables: {
            colorPrimary: '#8B5CF6',
            colorPrimaryForeground: '#FFFFFF',
            colorBackground: '#121216',
            colorForeground: '#E4E4E7',
            colorMuted: '#1C1C23',
            colorMutedForeground: '#A1A1AA',
            colorInput: '#09090B',
            colorInputForeground: '#E4E4E7',
            colorNeutral: '#E4E4E7',
            colorBorder: '#292933',
            borderRadius: '0.5rem',
          },
          elements: {
            card: 'border border-[#292933] bg-[#121216] shadow-2xl',
            headerTitle: 'text-[#E4E4E7]',
            headerSubtitle: 'text-[#A1A1AA]',
            socialButtonsBlockButton:
              'border-[#292933] bg-[#1C1C23] text-[#E4E4E7] hover:bg-[#27272F]',
            formFieldInput: 'border-[#292933] bg-[#09090B] text-[#E4E4E7]',
            footerActionLink: 'text-[#8B5CF6] hover:text-[#A78BFA]',
            userButtonPopoverCard: 'border border-[#292933] bg-[#121216]',
          },
        }}
      >
        <ClerkAuthBridge>{children}</ClerkAuthBridge>
      </ClerkProvider>
    );
  }
  return <DevAuthProvider>{children}</DevAuthProvider>;
}

export function useNotelooAuth(): NotelooAuthContextValue {
  const ctx = useContext(NotelooAuthContext);
  if (!ctx) {
    throw new Error('useNotelooAuth must be used inside NotelooAuthProvider');
  }
  return ctx;
}

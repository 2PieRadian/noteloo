import React, { useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Show, UserButton } from '@clerk/react';
import {
  LayoutGrid,
  Piano,
  Settings,
  Plus,
  LogOut,
  Menu,
  X,
  Radio,
  FileAudio,
  GraduationCap,
  BookOpen,
  Palette,
} from 'lucide-react';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  NotelooLogo,
  cn,
} from '@noteloo/ui';
import { createApiClient } from '../lib/apiClient.js';
import { useNotelooAuth } from '../lib/authProvider.js';
import { createStudioProjectFromMidiFile, formatMidiImportError } from '../lib/midiImport.js';
import { upsertProjectSummaryInCache } from '../lib/studioHandoff.js';
import { notifyToast } from '../lib/toast.js';
import { MidiDropOverlay, useWindowMidiDrop } from './MidiDropOverlay.js';

const NAV_ITEMS = [
  { to: '/dashboard', label: 'Dashboard', icon: LayoutGrid },
  { to: '/studio/new', label: 'MIDI Studio', icon: Piano },
  { to: '/practice', label: 'Practice', icon: GraduationCap },
  { to: '/converter', label: 'MIDI to Audio', icon: FileAudio },
  { to: '/live', label: 'Live MIDI', icon: Radio },
  { to: '/blogs', label: 'Blogs', icon: BookOpen },
  { to: '/settings', label: 'Settings', icon: Settings },
];

export function AppShell({ children }: { children: React.ReactNode }): React.JSX.Element {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { mode, user, signOut, getToken } = useNotelooAuth();
  const api = useMemo(() => createApiClient(getToken), [getToken]);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [openingDroppedMidi, setOpeningDroppedMidi] = useState(false);

  const allowGlobalStudioDrop =
    !pathname.startsWith('/converter') && !pathname.startsWith('/practice');

  const handleGlobalMidiDrop = async (file: File) => {
    if (openingDroppedMidi) return;
    setOpeningDroppedMidi(true);
    try {
      const project = await createStudioProjectFromMidiFile(file, api.createProject);
      upsertProjectSummaryInCache(queryClient, project);
      navigate(`/studio/${project.id}`);
    } catch (err) {
      notifyToast('MIDI upload failed', {
        description: formatMidiImportError(err),
        variant: 'error',
      });
    } finally {
      setOpeningDroppedMidi(false);
    }
  };

  const { isDraggingFile } = useWindowMidiDrop({
    enabled: allowGlobalStudioDrop,
    onDropFile: handleGlobalMidiDrop,
  });

  const handleSignOut = async () => {
    await signOut();
    navigate('/login');
  };

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between bg-[#121216] border-r border-[#292933] px-3 py-4">
      <div className="space-y-5">
        <div className="flex items-center justify-between px-2">
          <Link to="/dashboard" className="focus:outline-none">
            <NotelooLogo size="md" />
          </Link>
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="rounded-md p-1 text-[#A1A1AA] hover:text-[#E4E4E7] lg:hidden"
            aria-label="Close navigation"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <Button
          onClick={() => {
            setMobileOpen(false);
            navigate('/studio/new');
          }}
          className="w-full justify-start gap-2"
        >
          <Plus className="h-4 w-4" />
          New Studio Project
        </Button>

        <nav className="space-y-1" aria-label="Main Navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active =
              item.to === '/dashboard'
                ? pathname === '/dashboard'
                : pathname.startsWith(item.to);
            return (
              <Link
                key={item.to}
                to={item.to}
                onClick={() => setMobileOpen(false)}
                className={cn(
                  'flex items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors',
                  active
                    ? 'bg-[#1C1C23] text-[#E4E4E7] border border-[#292933]'
                    : 'text-[#A1A1AA] hover:bg-[#1C1C23]/60 hover:text-[#E4E4E7] border border-transparent',
                )}
              >
                <Icon
                  className={cn(
                    'h-4 w-4 shrink-0',
                    active ? 'text-[#8B5CF6]' : 'text-[#A1A1AA]',
                  )}
                />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="pt-4 border-t border-[#292933]">
        {mode === 'clerk' ? (
          <Show when="signed-in">
            <div className="flex items-center gap-2.5 rounded-lg px-2.5 py-2">
              <UserButton
                appearance={{
                  elements: {
                    avatarBox: 'h-8 w-8 rounded-lg',
                  },
                }}
              >
                <UserButton.MenuItems>
                  <UserButton.Action
                    label="Appearance & Colors"
                    labelIcon={<Palette className="h-3.5 w-3.5" />}
                    onClick={() => navigate('/settings/appearance')}
                  />
                  <UserButton.Action
                    label="Profile & Account"
                    labelIcon={<Settings className="h-3.5 w-3.5" />}
                    onClick={() => navigate('/settings/profile')}
                  />
                  <UserButton.Action
                    label="Studio Preferences"
                    labelIcon={<SlidersIcon />}
                    onClick={() => navigate('/settings/preferences')}
                  />
                </UserButton.MenuItems>
              </UserButton>
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-medium text-[#E4E4E7]">
                  {user?.displayName ?? 'Creator'}
                </p>
                <p className="truncate text-[11px] text-[#A1A1AA]">{user?.email ?? ''}</p>
              </div>
            </div>
          </Show>
        ) : (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[#1C1C23]"
              >
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#8B5CF6]/20 border border-[#8B5CF6]/40 text-xs font-semibold text-[#C4B5FD]">
                  {(user?.displayName?.[0] || 'N').toUpperCase()}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-medium text-[#E4E4E7]">
                    {user?.displayName ?? 'Creator'}
                  </p>
                  <p className="truncate text-[11px] text-[#A1A1AA]">{user?.email ?? ''}</p>
                </div>
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-52">
              <DropdownMenuItem onClick={() => navigate('/settings/appearance')}>
                <Palette className="h-3.5 w-3.5" />
                Appearance & Colors
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => navigate('/settings/profile')}>
                <Settings className="h-3.5 w-3.5" />
                Profile & Account
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => navigate('/settings/preferences')}>
                <SlidersIcon />
                Studio Preferences
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={handleSignOut} className="text-[#EF4444]">
                <LogOut className="h-3.5 w-3.5" />
                Sign Out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </div>
  );

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#09090B] text-[#E4E4E7]">
      <aside className="hidden w-60 shrink-0 lg:block">{sidebarContent}</aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/70"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-10 w-64 shrink-0">{sidebarContent}</aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-[#292933] bg-[#121216] px-4 lg:hidden">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="rounded-md p-1.5 text-[#A1A1AA] hover:bg-[#1C1C23] hover:text-[#E4E4E7]"
            aria-label="Open navigation"
          >
            <Menu className="h-5 w-5" />
          </button>
          <NotelooLogo size="sm" />
          {mode === 'clerk' ? (
            <Show when="signed-in">
              <UserButton
                appearance={{
                  elements: {
                    avatarBox: 'h-7 w-7 rounded-md',
                  },
                }}
              />
            </Show>
          ) : (
            <div className="w-8" />
          )}
        </header>

        <main className="min-h-0 flex-1 overflow-y-auto">{children}</main>
      </div>

      <MidiDropOverlay visible={isDraggingFile} opening={openingDroppedMidi} />
    </div>
  );
}

function SlidersIcon(): React.JSX.Element {
  return <Settings className="h-3.5 w-3.5" />;
}

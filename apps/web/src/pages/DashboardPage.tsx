import React, { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BUILTIN_TEMPLATES,
  DEMO_MIDI_CATALOG,
  buildDemoMidiBytes,
  type ProjectSummary,
  type StudioTemplate,
  type VisualizerPreset,
} from '@noteloo/shared';
import { parseMidiArrayBuffer } from '@noteloo/midi-engine';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@noteloo/ui';
import {
  Check,
  CheckSquare,
  Copy,
  Edit3,
  FileAudio,
  FolderOpen,
  MoreVertical,
  Music,
  Piano,
  Plus,
  Radio,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { createApiClient, ApiError } from '../lib/apiClient.js';
import { useNotelooAuth } from '../lib/authProvider.js';
import { formatMidiImportError, parseLocalMidiFile } from '../lib/midiImport.js';
import { notifyToast } from '../lib/toast.js';

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function DashboardPage(): React.JSX.Element {
  const { user, getToken } = useNotelooAuth();
  const api = useMemo(() => createApiClient(getToken), [getToken]);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [search, setSearch] = useState('');
  const [envFilter, setEnvFilter] = useState<string>('all');
  const [renameTarget, setRenameTarget] = useState<ProjectSummary | null>(null);
  const [renameTitle, setRenameTitle] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<ProjectSummary | null>(null);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>([]);
  const [bulkDeleteTarget, setBulkDeleteTarget] = useState<'selected' | 'all' | null>(null);
  const [isDraggingMidi, setIsDraggingMidi] = useState(false);

  const projectsQuery = useQuery({
    queryKey: ['projects'],
    queryFn: api.listProjects,
  });

  const presetsQuery = useQuery({
    queryKey: ['visualizer-presets'],
    queryFn: api.listVisualizerPresets,
  });

  const createProjectMutation = useMutation({
    mutationFn: api.createProject,
    onSuccess: (project) => {
      queryClient.invalidateQueries({ queryKey: ['projects'] });
      navigate(`/studio/${project.id}`);
    },
    onError: (err) => {
      notifyToast('Could not create project', {
        description: err instanceof Error ? err.message : 'Server error',
        variant: 'error',
      });
    },
  });

  const renameMutation = useMutation({
    mutationFn: ({ id, title }: { id: string; title: string }) =>
      api.updateProject(id, { title }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['projects'] });
      setRenameTarget(null);
      notifyToast('Project renamed', { variant: 'success' });
    },
  });

  const duplicateMutation = useMutation({
    mutationFn: api.duplicateProject,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['projects'] });
      notifyToast('Project duplicated', { variant: 'success' });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: api.deleteProject,
    onSuccess: (_res, deletedId) => {
      queryClient.invalidateQueries({ queryKey: ['projects'] });
      setDeleteTarget(null);
      setSelectedProjectIds((prev) => prev.filter((id) => id !== deletedId));
      notifyToast('Project deleted', { variant: 'success' });
    },
  });

  const clearSelection = () => {
    setSelectionMode(false);
    setSelectedProjectIds([]);
  };

  const bulkDeleteMutation = useMutation({
    mutationFn: (payload: { ids: string[] } | { all: true }) => api.deleteProjects(payload),
    onSuccess: (res, variables) => {
      queryClient.invalidateQueries({ queryKey: ['projects'] });
      setBulkDeleteTarget(null);
      clearSelection();
      const count = res.deletedCount;
      notifyToast(
        'all' in variables
          ? `Deleted all projects (${count})`
          : `Deleted ${count} ${count === 1 ? 'project' : 'projects'}`,
        { variant: 'success' },
      );
    },
    onError: (err) => {
      notifyToast('Could not delete projects', {
        description: err instanceof Error ? err.message : 'Server error',
        variant: 'error',
      });
    },
  });

  const handleMidiUpload = async (file: File) => {
    try {
      const parsed = await parseLocalMidiFile(file);
      await createProjectMutation.mutateAsync({
        title: parsed.name,
        duration: Math.ceil(parsed.duration + 2),
        midi: parsed,
      });
    } catch (err) {
      if (err instanceof ApiError) {
        // createProjectMutation.onError already surfaces the detailed API error toast
        return;
      }
      notifyToast('MIDI upload failed', {
        description: formatMidiImportError(err),
        variant: 'error',
      });
    }
  };

  const handleLaunchDemo = async (demoId: string) => {
    const spec = DEMO_MIDI_CATALOG.find((d) => d.id === demoId) ?? DEMO_MIDI_CATALOG[0]!;
    const bytes = buildDemoMidiBytes(spec.id);
    const parsed = parseMidiArrayBuffer(bytes.buffer.slice(0) as ArrayBuffer, spec.fileName);
    await createProjectMutation.mutateAsync({
      title: spec.title,
      description: spec.description,
      duration: Math.ceil(parsed.duration + 2),
      midi: parsed,
    });
  };

  const handleLaunchPreset = async (preset: VisualizerPreset) => {
    const spec = DEMO_MIDI_CATALOG[0]!;
    const bytes = buildDemoMidiBytes(spec.id);
    const parsed = parseMidiArrayBuffer(bytes.buffer.slice(0) as ArrayBuffer, spec.fileName);
    await createProjectMutation.mutateAsync({
      title: `${preset.name} — Performance`,
      duration: Math.ceil(parsed.duration + 2),
      midi: parsed,
      scene: structuredClone(preset.scene),
    });
  };

  const handleLaunchTemplate = async (tpl: StudioTemplate) => {
    const spec =
      DEMO_MIDI_CATALOG.find((d) => d.id === tpl.demoMidiId) ?? DEMO_MIDI_CATALOG[0]!;
    const bytes = buildDemoMidiBytes(spec.id);
    const parsed = parseMidiArrayBuffer(bytes.buffer.slice(0) as ArrayBuffer, spec.fileName);
    await createProjectMutation.mutateAsync({
      title: `${tpl.name}`,
      description: tpl.description,
      duration: Math.ceil(parsed.duration + 2),
      midi: parsed,
      scene: structuredClone(tpl.scene),
      exportSettings: {
        aspectRatio: tpl.aspectRatio,
        resolution: '1080p',
        frameRate: 60,
        includeAudio: true,
        audioBitrateKbps: 192,
        videoBitrateMbps: 16,
        startTime: 0,
        endTime: Math.ceil(parsed.duration + 2),
        format: 'mp4',
      },
    });
  };

  const filteredProjects = useMemo(() => {
    const list = projectsQuery.data ?? [];
    return list.filter((p) => {
      const matchesSearch =
        !search.trim() || p.title.toLowerCase().includes(search.trim().toLowerCase());
      const matchesEnv = envFilter === 'all' || p.environmentType === envFilter;
      return matchesSearch && matchesEnv;
    });
  }, [projectsQuery.data, search, envFilter]);

  const totalProjectsCount = projectsQuery.data?.length ?? 0;

  const validSelectedIds = useMemo(() => {
    const existingIds = new Set((projectsQuery.data ?? []).map((p) => p.id));
    return selectedProjectIds.filter((id) => existingIds.has(id));
  }, [projectsQuery.data, selectedProjectIds]);

  const selectedIdSet = useMemo(() => new Set(validSelectedIds), [validSelectedIds]);
  const isSelecting = selectionMode || validSelectedIds.length > 0;
  const allFilteredSelected =
    filteredProjects.length > 0 && filteredProjects.every((p) => selectedIdSet.has(p.id));

  const toggleProjectSelection = (projectId: string) => {
    setSelectedProjectIds((prev) =>
      prev.includes(projectId) ? prev.filter((id) => id !== projectId) : [...prev, projectId],
    );
  };

  const handleToggleSelectAll = () => {
    if (allFilteredSelected) {
      const filteredSet = new Set(filteredProjects.map((p) => p.id));
      setSelectedProjectIds((prev) => prev.filter((id) => !filteredSet.has(id)));
    } else {
      setSelectedProjectIds((prev) => {
        const next = new Set(prev);
        for (const p of filteredProjects) {
          next.add(p.id);
        }
        return Array.from(next);
      });
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-8 px-6 py-7">
      <input
        ref={fileInputRef}
        type="file"
        accept=".mid,.midi,audio/midi,audio/x-midi"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleMidiUpload(f);
          e.target.value = '';
        }}
      />

      {/* Welcome & Primary Studio Actions */}
      <section className="flex flex-col justify-between gap-5 rounded-2xl border border-[#292933] bg-[#121216] p-6 md:flex-row md:items-center">
        <div className="space-y-1">
          <p className="text-xs font-medium uppercase tracking-wider text-[#22D3EE]">
            Noteloo Studio Workspace
          </p>
          <h1 className="font-display text-2xl font-semibold text-[#E4E4E7]">
            Welcome back, {user?.displayName ?? 'Creator'}
          </h1>
          <p className="text-sm text-[#A1A1AA]">
            Open a recent performance, upload a MIDI arrangement, or connect your keyboard live.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Button onClick={() => navigate('/studio/new')} className="gap-2">
            <Plus className="h-4 w-4" />
            New Project
          </Button>
          <Button
            variant="secondary"
            onClick={() => fileInputRef.current?.click()}
            className="gap-2"
          >
            <Upload className="h-4 w-4" />
            Upload MIDI
          </Button>
          <Button variant="outline" onClick={() => navigate('/converter')} className="gap-2">
            <FileAudio className="h-4 w-4 text-[#8B5CF6]" />
            Convert MIDI to Audio
          </Button>
          <Button variant="outline" onClick={() => navigate('/live')} className="gap-2">
            <Radio className="h-4 w-4 text-[#22D3EE]" />
            Connect MIDI Keyboard
          </Button>
        </div>
      </section>

      {/* Drag & Drop MIDI to Open Studio */}
      <div
        role="button"
        tabIndex={0}
        onClick={() => fileInputRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            fileInputRef.current?.click();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setIsDraggingMidi(true);
        }}
        onDragLeave={() => setIsDraggingMidi(false)}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setIsDraggingMidi(false);
          window.dispatchEvent(new CustomEvent('noteloo:midi-drop-handled'));
          const f = e.dataTransfer.files?.[0];
          if (f) void handleMidiUpload(f);
        }}
        className={`flex cursor-pointer flex-col items-start justify-between gap-3 rounded-xl border-2 border-dashed px-5 py-3.5 transition-colors sm:flex-row sm:items-center ${
          isDraggingMidi
            ? 'border-[#8B5CF6] bg-[#8B5CF6]/15'
            : 'border-[#292933] bg-[#121216]/70 hover:border-[#8B5CF6]/60 hover:bg-[#121216]'
        }`}
      >
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#8B5CF6]/40 bg-[#8B5CF6]/15 text-[#22D3EE]">
            <Upload className="h-4 w-4" />
          </div>
          <div>
            <p className="text-xs font-medium text-[#E4E4E7]">
              Drag &amp; drop a `.mid` or `.midi` file anywhere to open it automatically in Studio
            </p>
            <p className="text-[11px] text-[#A1A1AA]">
              Or click here to browse your computer — instant 3D visualization &amp; timeline setup.
            </p>
          </div>
        </div>
        <Badge variant="cyan" className="shrink-0 font-mono text-[10px]">
          .mid / .midi
        </Badge>
      </div>

      {/* Recent Projects */}
      <section className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-display text-lg font-semibold text-[#E4E4E7]">
              Recent Projects
            </h2>
            <p className="text-xs text-[#A1A1AA]">
              Your saved 3D piano visualizations and timeline edits.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative w-56">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#A1A1AA]" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search projects..."
                className="h-8 pl-8 text-xs"
              />
            </div>

            <Select value={envFilter} onValueChange={setEnvFilter}>
              <SelectTrigger className="w-40">
                <SelectValue placeholder="Environment" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Stages</SelectItem>
                <SelectItem value="aurora">Aurora</SelectItem>
                <SelectItem value="cosmic">Cosmic</SelectItem>
                <SelectItem value="minimal-dark">Minimal Dark</SelectItem>
                <SelectItem value="geometric">Geometric</SelectItem>
                <SelectItem value="atmospheric">Atmospheric</SelectItem>
              </SelectContent>
            </Select>

            {totalProjectsCount > 0 && (
              <>
                <Button
                  type="button"
                  variant={isSelecting ? 'secondary' : 'outline'}
                  size="sm"
                  onClick={() => {
                    if (isSelecting) {
                      clearSelection();
                    } else {
                      setSelectionMode(true);
                    }
                  }}
                  className="h-8 gap-1.5 text-xs"
                >
                  <CheckSquare className="h-3.5 w-3.5" />
                  {isSelecting ? 'Done' : 'Select'}
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setBulkDeleteTarget('all')}
                  className="h-8 gap-1.5 border-[#EF4444]/30 text-xs text-[#EF4444] hover:border-[#EF4444]/60 hover:bg-[#EF4444]/10 hover:text-[#EF4444]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete All
                </Button>
              </>
            )}
          </div>
        </div>

        {isSelecting && totalProjectsCount > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#8B5CF6]/40 bg-[#121216] px-4 py-2.5">
            <div className="flex items-center gap-3">
              <span className="text-xs font-medium text-[#E4E4E7]">
                {validSelectedIds.length} selected
              </span>
              {filteredProjects.length > 0 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleToggleSelectAll}
                  className="h-7 px-2.5 text-xs text-[#A1A1AA] hover:text-[#E4E4E7]"
                >
                  {allFilteredSelected
                    ? 'Deselect All'
                    : `Select All (${filteredProjects.length})`}
                </Button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={validSelectedIds.length === 0 || bulkDeleteMutation.isPending}
                onClick={() => setBulkDeleteTarget('selected')}
                className="h-7 gap-1.5 text-xs"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete Selected ({validSelectedIds.length})
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={clearSelection}
                className="h-7 gap-1 text-xs"
              >
                <X className="h-3.5 w-3.5" />
                Cancel
              </Button>
            </div>
          </div>
        )}

        {projectsQuery.isLoading ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3].map((n) => (
              <div
                key={n}
                className="h-48 animate-pulse rounded-xl border border-[#292933] bg-[#121216]"
              />
            ))}
          </div>
        ) : filteredProjects.length === 0 ? (
          <Card className="border-dashed border-[#292933] bg-[#121216]">
            <CardContent className="flex flex-col items-center justify-center py-12 text-center">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl border border-[#292933] bg-[#1C1C23]">
                <Piano className="h-6 w-6 text-[#8B5CF6]" />
              </div>
              <h3 className="font-display text-base font-semibold text-[#E4E4E7]">
                {search || envFilter !== 'all'
                  ? 'No matching studio projects'
                  : 'Create your first 3D piano performance'}
              </h3>
              <p className="mt-1 max-w-md text-xs text-[#A1A1AA]">
                Upload a `.mid` file, connect a physical MIDI keyboard, or start immediately with a
                built-in studio piece.
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-2.5">
                <Button onClick={() => fileInputRef.current?.click()} className="gap-2">
                  <Upload className="h-4 w-4" />
                  Upload MIDI File
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => void handleLaunchDemo('demo-midnight-nocturne')}
                  className="gap-2"
                >
                  <Music className="h-4 w-4 text-[#22D3EE]" />
                  Open Midnight Nocturne Demo
                </Button>
              </div>
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filteredProjects.map((project) => {
              const isSelected = selectedIdSet.has(project.id);
              return (
                <Card
                  key={project.id}
                  className={`group overflow-hidden bg-[#121216] transition-colors ${
                    isSelected
                      ? 'border-[#8B5CF6] ring-1 ring-[#8B5CF6]/50'
                      : 'border-[#292933] hover:border-[#8B5CF6]/60'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() =>
                      selectionMode
                        ? toggleProjectSelection(project.id)
                        : navigate(`/studio/${project.id}`)
                    }
                    className="block w-full text-left focus:outline-none"
                  >
                    <div
                      className={`relative h-32 w-full bg-gradient-to-br ${project.thumbnailGradient} p-4 border-b border-[#292933]`}
                    >
                      <div className="flex items-center justify-between">
                        <Badge variant="secondary" className="capitalize">
                          {project.environmentType}
                        </Badge>
                        <span className="font-mono text-[11px] text-[#E4E4E7]">
                          {formatDuration(project.duration)}
                        </span>
                      </div>
                      <div className="absolute bottom-3 left-4 right-4 flex items-center justify-between text-[11px] text-[#A1A1AA]">
                        <span className="capitalize">{project.pianoModel.replace('-', ' ')}</span>
                        <span className="font-mono">{project.noteCount} notes</span>
                      </div>
                    </div>
                  </button>

                  <div className="flex items-center justify-between gap-2.5 p-4">
                    <div className="flex min-w-0 items-center gap-3">
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={isSelected}
                        aria-label={`Select ${project.title}`}
                        onClick={() => toggleProjectSelection(project.id)}
                        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#8B5CF6] ${
                          isSelected
                            ? 'border-[#8B5CF6] bg-[#8B5CF6] text-white'
                            : 'border-[#3F3F46] bg-[#1C1C23] text-transparent hover:border-[#8B5CF6]/70'
                        }`}
                      >
                        <Check className="h-3 w-3" />
                      </button>
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() =>
                            selectionMode
                              ? toggleProjectSelection(project.id)
                              : navigate(`/studio/${project.id}`)
                          }
                          className="block truncate text-left font-display text-sm font-semibold text-[#E4E4E7] hover:text-[#8B5CF6]"
                        >
                          {project.title}
                        </button>
                        <p className="mt-0.5 text-[11px] text-[#A1A1AA]">
                          Updated {new Date(project.updatedAt).toLocaleDateString()}
                        </p>
                      </div>
                    </div>

                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon-sm" aria-label="Project actions">
                          <MoreVertical className="h-4 w-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onClick={() => navigate(`/studio/${project.id}`)}>
                          <FolderOpen className="h-3.5 w-3.5" />
                          Open in Studio
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onClick={() => {
                            setRenameTarget(project);
                            setRenameTitle(project.title);
                          }}
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          Rename
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => duplicateMutation.mutate(project.id)}>
                          <Copy className="h-3.5 w-3.5" />
                          Duplicate
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          onClick={() => setDeleteTarget(project)}
                          className="text-[#EF4444]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Delete
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </section>

      {/* Instant Demo MIDIs & Saved Presets */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-[#E4E4E7]">
              Saved Visualizer Presets
            </h2>
            <Button variant="ghost" size="sm" onClick={() => navigate('/marketplace')}>
              Browse Marketplace
            </Button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {(presetsQuery.data ?? []).slice(0, 4).map((preset) => (
              <Card
                key={preset.id}
                className="border-[#292933] bg-[#121216] hover:border-[#8B5CF6]/50 transition-colors"
              >
                <CardHeader className="p-4">
                  <div className="flex items-center justify-between">
                    <Badge variant="default" className="capitalize">
                      {preset.category}
                    </Badge>
                    <Sparkles className="h-3.5 w-3.5 text-[#22D3EE]" />
                  </div>
                  <CardTitle className="mt-2 text-sm">{preset.name}</CardTitle>
                  <CardDescription className="line-clamp-2">{preset.description}</CardDescription>
                </CardHeader>
                <CardContent className="p-4 pt-0">
                  <Button
                    size="sm"
                    variant="secondary"
                    className="w-full"
                    onClick={() => void handleLaunchPreset(preset)}
                  >
                    Use Preset
                  </Button>
                </CardContent>
              </Card>
            ))}
          </div>
        </section>

        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-[#E4E4E7]">
              Studio Templates & Demo MIDIs
            </h2>
            <Button variant="ghost" size="sm" onClick={() => navigate('/templates')}>
              All Templates
            </Button>
          </div>
          <div className="space-y-2.5">
            {BUILTIN_TEMPLATES.map((tpl) => (
              <div
                key={tpl.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-[#292933] bg-[#121216] p-3.5"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-xs font-semibold text-[#E4E4E7]">
                      {tpl.name}
                    </span>
                    <Badge variant="cyan">{tpl.aspectRatio}</Badge>
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-[#A1A1AA]">
                    {tpl.description}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void handleLaunchTemplate(tpl)}
                >
                  Open
                </Button>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Rename Project Dialog */}
      <Dialog open={Boolean(renameTarget)} onOpenChange={(o) => !o && setRenameTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rename Project</DialogTitle>
            <DialogDescription>Give your piano visualization project a new name.</DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (renameTarget && renameTitle.trim()) {
                renameMutation.mutate({ id: renameTarget.id, title: renameTitle.trim() });
              }
            }}
            className="space-y-4"
          >
            <Input
              value={renameTitle}
              onChange={(e) => setRenameTitle(e.target.value)}
              placeholder="Project title"
              autoFocus
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setRenameTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!renameTitle.trim() || renameMutation.isPending}>
                Save Name
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <Dialog open={Boolean(deleteTarget)} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete Project</DialogTitle>
            <DialogDescription>
              Are you sure you want to delete &ldquo;{deleteTarget?.title}&rdquo;? This action
              cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={deleteMutation.isPending}
              onClick={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
            >
              Delete Project
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Bulk Delete Confirmation Dialog */}
      <Dialog
        open={Boolean(bulkDeleteTarget)}
        onOpenChange={(o) => !o && !bulkDeleteMutation.isPending && setBulkDeleteTarget(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {bulkDeleteTarget === 'all'
                ? 'Delete All Projects'
                : `Delete ${validSelectedIds.length} Selected ${validSelectedIds.length === 1 ? 'Project' : 'Projects'}`}
            </DialogTitle>
            <DialogDescription>
              {bulkDeleteTarget === 'all'
                ? `Are you sure you want to delete all ${totalProjectsCount} ${totalProjectsCount === 1 ? 'project' : 'projects'} in your workspace? This action cannot be undone.`
                : `Are you sure you want to delete ${validSelectedIds.length} selected ${validSelectedIds.length === 1 ? 'project' : 'projects'}? This action cannot be undone.`}
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2">
            <Button
              variant="ghost"
              disabled={bulkDeleteMutation.isPending}
              onClick={() => setBulkDeleteTarget(null)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={bulkDeleteMutation.isPending}
              onClick={() => {
                if (bulkDeleteTarget === 'all') {
                  bulkDeleteMutation.mutate({ all: true });
                } else if (bulkDeleteTarget === 'selected' && validSelectedIds.length > 0) {
                  bulkDeleteMutation.mutate({ ids: validSelectedIds });
                }
              }}
            >
              {bulkDeleteMutation.isPending
                ? 'Deleting...'
                : bulkDeleteTarget === 'all'
                  ? 'Delete All Projects'
                  : 'Delete Selected'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

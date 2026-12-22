import React, { useState } from 'react';
import {
  Check,
  ChevronDown,
  ClipboardCheck,
  DollarSign,
  LogOut,
  Pencil,
  Plus,
  Send,
  Settings,
  Sparkles,
  X,
} from 'lucide-react';
import type { WorkspaceDTO } from '../types.ts';
import { StudioMark } from './BrandIcons.tsx';
import { PWAInstallButton } from './PWAInstallButton.tsx';

export type StudioTab =
  | 'generator'
  | 'review'
  | 'publish'
  | 'payouts'
  | 'settings';

interface SidebarProps {
  user: {
    email: string;
    displayName: string | null;
    photoUrl: string | null;
  };
  workspaces: WorkspaceDTO[];
  activeWorkspace: WorkspaceDTO | null;
  activeTab: StudioTab;
  inReviewCount: number;
  approvedCount: number;
  payoutsCount: number;
  connectedCount: number;
  passkeyCount: number;
  onSelectTab: (tab: StudioTab) => void;
  onSelectWorkspace: (workspaceId: number) => void;
  onCreateWorkspace: (name: string) => Promise<void>;
  onRenameWorkspace: (workspaceId: number, name: string) => Promise<void>;
  onLogout: () => Promise<void>;
}

export function Sidebar({
  user,
  workspaces,
  activeWorkspace,
  activeTab,
  inReviewCount,
  approvedCount,
  payoutsCount,
  connectedCount,
  passkeyCount,
  onSelectTab,
  onSelectWorkspace,
  onCreateWorkspace,
  onRenameWorkspace,
  onLogout,
}: SidebarProps) {
  const [wsDropdownOpen, setWsDropdownOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newWsName, setNewWsName] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [wsBusy, setWsBusy] = useState(false);
  const [wsError, setWsError] = useState<string | null>(null);
  const [avatarError, setAvatarError] = useState(false);

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newWsName.trim();
    if (trimmed.length < 2) {
      setWsError('Escribe al menos 2 caracteres.');
      return;
    }
    setWsError(null);
    setWsBusy(true);
    try {
      await onCreateWorkspace(trimmed);
      setNewWsName('');
      setCreating(false);
      setWsDropdownOpen(false);
    } catch (err) {
      setWsError(err instanceof Error ? err.message : 'No se pudo crear el Workspace.');
    } finally {
      setWsBusy(false);
    }
  };

  const startRename = () => {
    if (!activeWorkspace) return;
    setRenameValue(activeWorkspace.name);
    setRenaming(true);
    setCreating(false);
    setWsError(null);
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspace) return;
    const trimmed = renameValue.trim();
    if (trimmed.length < 2) {
      setWsError('Escribe al menos 2 caracteres.');
      return;
    }
    setWsError(null);
    setWsBusy(true);
    try {
      await onRenameWorkspace(activeWorkspace.id, trimmed);
      setRenaming(false);
    } catch (err) {
      setWsError(err instanceof Error ? err.message : 'No se pudo renombrar.');
    } finally {
      setWsBusy(false);
    }
  };

  const navItems: Array<{
    id: StudioTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    meta?: string;
  }> = [
    {
      id: 'generator',
      label: 'Generador de Scripts',
      icon: Sparkles,
    },
    {
      id: 'review',
      label: 'Zona de Revisión',
      icon: ClipboardCheck,
      meta: String(inReviewCount),
    },
    {
      id: 'publish',
      label: 'Publicar',
      icon: Send,
      meta: String(approvedCount),
    },
    {
      id: 'payouts',
      label: 'Ganancias',
      icon: DollarSign,
      meta: String(payoutsCount),
    },
    {
      id: 'settings',
      label: 'Configuración',
      icon: Settings,
      meta: `${connectedCount}/3`,
    },
  ];

  const initials = (user.displayName || user.email || 'U')
    .slice(0, 2)
    .toUpperCase();

  return (
    <aside className="w-full lg:w-[272px] shrink-0 bg-[#0d0d11] border-r border-zinc-800/80 flex flex-col h-full pt-[env(safe-area-inset-top)]">
      {/* Brand Header */}
      <div className="h-14 sm:h-16 px-5 border-b border-zinc-800/80 flex items-center gap-3 shrink-0">
        <StudioMark className="w-7 h-7 shrink-0" />
        <span className="font-display text-base font-semibold tracking-tight text-zinc-100 whitespace-nowrap">
          CreatorHub Studio
        </span>
      </div>

      {/* Workspace Selector Zone */}
      <div className="p-4 border-b border-zinc-800/80">
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-medium text-zinc-400">Workspace activo</span>
          <div className="flex items-center gap-1">
            {activeWorkspace && !renaming && (
              <button
                type="button"
                onClick={startRename}
                title="Renombrar Workspace activo"
                className="p-1.5 rounded text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/70 transition-colors cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setCreating((v) => !v);
                setRenaming(false);
                setWsError(null);
              }}
              title="Crear nuevo Workspace"
              className="p-1.5 rounded text-zinc-400 hover:text-orange-400 hover:bg-zinc-800/70 transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Active Workspace Switcher Button */}
        {!renaming ? (
          <div className="relative">
            <button
              type="button"
              onClick={() => setWsDropdownOpen((o) => !o)}
              className="w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg bg-[#14141a] border border-zinc-800 hover:border-zinc-700 text-left transition-colors cursor-pointer"
            >
              <div className="min-w-0">
                <p className="text-sm font-medium text-zinc-100 truncate">
                  {activeWorkspace?.name ?? 'Cargando...'}
                </p>
                <p className="text-[11px] font-mono tabular-nums text-zinc-500 mt-0.5">
                  {workspaces.length}{' '}
                  {workspaces.length === 1 ? 'workspace' : 'workspaces'}
                </p>
              </div>
              <ChevronDown
                className={`w-4 h-4 text-zinc-400 shrink-0 transition-transform duration-150 ${
                  wsDropdownOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {wsDropdownOpen && (
              <div className="mt-1.5 rounded-lg bg-[#14141a] border border-zinc-800 py-1 shadow-xl">
                {workspaces.map((ws) => {
                  const isActive = ws.id === activeWorkspace?.id;
                  return (
                    <button
                      key={ws.id}
                      type="button"
                      onClick={() => {
                        onSelectWorkspace(ws.id);
                        setWsDropdownOpen(false);
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-sm text-left transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-orange-500/12 text-orange-300 font-medium'
                          : 'text-zinc-300 hover:bg-zinc-800/70 hover:text-zinc-100'
                      }`}
                    >
                      <span className="truncate">{ws.name}</span>
                      {isActive && <Check className="w-3.5 h-3.5 text-orange-400 shrink-0" />}
                    </button>
                  );
                })}
                <div className="border-t border-zinc-800 mt-1 pt-1 px-2">
                  <button
                    type="button"
                    onClick={() => {
                      setCreating(true);
                      setWsDropdownOpen(false);
                      setWsError(null);
                    }}
                    className="w-full flex items-center gap-2 px-2 py-1.5 text-xs font-medium text-orange-400 hover:text-orange-300 rounded hover:bg-zinc-800/60 transition-colors cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Crear nuevo Workspace</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <form onSubmit={handleRenameSubmit} className="space-y-2">
            <input
              type="text"
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              placeholder="Nuevo nombre"
              maxLength={60}
              autoFocus
              className="w-full px-3 py-2 rounded-lg bg-[#14141a] border border-orange-500/60 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:ring-1 focus:ring-orange-500"
            />
            <div className="flex items-center gap-1.5">
              <button
                type="submit"
                disabled={wsBusy}
                className="flex-1 px-3 py-1.5 rounded-md bg-[#f97316] hover:bg-[#ea580c] text-zinc-950 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
              >
                {wsBusy ? 'Guardando...' : 'Guardar'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setRenaming(false);
                  setWsError(null);
                }}
                className="px-2.5 py-1.5 rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </form>
        )}

        {/* Create Workspace Inline Form */}
        {creating && (
          <form
            onSubmit={handleCreateSubmit}
            className="mt-3 pt-3 border-t border-zinc-800/80 space-y-2"
          >
            <label className="block text-xs text-zinc-400">
              Nombre del nuevo Workspace
            </label>
            <input
              type="text"
              value={newWsName}
              onChange={(e) => setNewWsName(e.target.value)}
              placeholder="Ej. Canal Historia, Marca Personal"
              maxLength={60}
              autoFocus
              className="w-full px-3 py-2 rounded-lg bg-[#14141a] border border-zinc-700 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-orange-500"
            />
            <div className="flex items-center gap-1.5">
              <button
                type="submit"
                disabled={wsBusy}
                className="flex-1 px-3 py-1.5 rounded-md bg-[#f97316] hover:bg-[#ea580c] text-zinc-950 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
              >
                {wsBusy ? 'Creando...' : 'Crear Workspace'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreating(false);
                  setWsError(null);
                }}
                className="px-2.5 py-1.5 rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs transition-colors cursor-pointer"
              >
                Cancelar
              </button>
            </div>
          </form>
        )}

        {wsError && (
          <p role="alert" className="mt-2 text-xs text-red-400">
            {wsError}
          </p>
        )}
      </div>

      {/* Primary Studio Navigation */}
      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Navegación principal">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`w-full min-h-[42px] flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg text-sm transition-colors duration-150 cursor-pointer whitespace-nowrap ${
                isActive
                  ? 'bg-[#1a1a22] text-zinc-50 font-medium border border-zinc-700/80'
                  : 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900/80 border border-transparent'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon
                  className={`w-4 h-4 shrink-0 ${
                    isActive ? 'text-orange-400' : 'text-zinc-500'
                  }`}
                />
                <span className="truncate">{item.label}</span>
              </span>
              {item.meta !== undefined && (
                <span
                  className={`text-xs font-mono tabular-nums shrink-0 ${
                    isActive ? 'text-orange-400' : 'text-zinc-500'
                  }`}
                >
                  {item.meta}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* In-App PWA Install Button (hidden automatically when installed) */}
      <div className="px-3 pb-3 shrink-0">
        <PWAInstallButton variant="sidebar" />
      </div>

      {/* Private User Account Footer */}
      <div className="p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] border-t border-zinc-800/80 flex items-center justify-between gap-2.5 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          {user.photoUrl && !avatarError ? (
            <img
              src={user.photoUrl}
              alt={user.displayName || user.email}
              referrerPolicy="no-referrer"
              onError={() => setAvatarError(true)}
              className="w-8 h-8 rounded-full object-cover border border-zinc-700 shrink-0"
            />
          ) : (
            <div className="w-8 h-8 rounded-full bg-zinc-800 border border-zinc-700 flex items-center justify-center text-xs font-semibold text-zinc-200 shrink-0">
              {initials}
            </div>
          )}
          <div className="min-w-0">
            <p className="text-xs font-medium text-zinc-200 truncate">
              {user.displayName || 'Creador'}
            </p>
            <p className="text-[11px] text-zinc-500 truncate">{user.email}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onLogout}
          title="Cerrar sesión"
          className="p-2 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/80 transition-colors cursor-pointer shrink-0"
        >
          <LogOut className="w-4 h-4" />
        </button>
      </div>
    </aside>
  );
}

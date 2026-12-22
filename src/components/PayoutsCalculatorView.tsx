import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Check,
  CloudDownload,
  Coins,
  ExternalLink,
  Eye,
  Film,
  Link2,
  Loader2,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  TrendingUp,
  Unlock,
  X,
} from 'lucide-react';
import { authFetch } from '../lib/firebase';
import type {
  ClipPayoutDTO,
  ConnectedAccountDTO,
  PayoutCurrency,
  PublicationDTO,
  ScriptDTO,
} from '../types';

interface PayoutsCalculatorViewProps {
  workspaceId: number;
  workspaceName: string;
  scripts: ScriptDTO[];
  publications?: PublicationDTO[];
  accounts?: ConnectedAccountDTO[];
  payouts: ClipPayoutDTO[];
  onPayoutsChanged: () => Promise<void> | void;
}

interface ProviderSyncStatus {
  provider: NetworkKey;
  connected: boolean;
  ok: boolean;
  fetchedCount: number;
  matchedCount: number;
  note: string;
}

const PER_VIEWS_PRESETS: Array<{ label: string; value: number; highlight?: boolean }> = [
  { label: '500 visitas', value: 500, highlight: true },
  { label: '1.000 visitas', value: 1000, highlight: true },
  { label: '10.000 visitas', value: 10_000 },
  { label: '100.000 visitas', value: 100_000 },
  { label: '1M visitas', value: 1_000_000 },
];

const QUICK_ADD_VIEWS = [500, 1000, 10_000];

const NETWORK_META = {
  youtube: {
    label: 'YouTube',
    shortLabel: 'YT',
    color: '#ef4444',
    textClass: 'text-red-400',
    placeholder: 'https://www.youtube.com/shorts/...',
  },
  tiktok: {
    label: 'TikTok',
    shortLabel: 'TT',
    color: '#22d3ee',
    textClass: 'text-cyan-400',
    placeholder: 'https://www.tiktok.com/@usuario/video/...',
  },
  instagram: {
    label: 'Instagram',
    shortLabel: 'IG',
    color: '#ec4899',
    textClass: 'text-pink-400',
    placeholder: 'https://www.instagram.com/reel/...',
  },
  facebook: {
    label: 'Facebook',
    shortLabel: 'FB',
    color: '#3b82f6',
    textClass: 'text-blue-400',
    placeholder: 'https://www.facebook.com/reel/...',
  },
} as const;

type NetworkKey = keyof typeof NETWORK_META;

function formatMoney(amount: number, currency: PayoutCurrency): string {
  const symbol = currency === 'USD' ? '$' : '€';
  const safe = Number.isFinite(amount) ? amount : 0;
  return `${symbol}${safe.toLocaleString('es-ES', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatViews(views: number): string {
  return Math.max(0, Math.round(views)).toLocaleString('es-ES');
}

function formatCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  return String(Math.round(n));
}

function getSafeExternalUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const candidate = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function computeEarnings(
  views: number,
  payAmount: number,
  perViews: number,
  strictStep: boolean,
): number {
  const safeViews = Math.max(0, views);
  const safePer = perViews > 0 ? perViews : 1000;
  const safePay = Math.max(0, payAmount);
  const raw = strictStep
    ? Math.floor(safeViews / safePer) * safePay
    : (safeViews / safePer) * safePay;
  return Number(raw.toFixed(2));
}

interface ChartPoint {
  id: string;
  label: string;
  fullTitle: string;
  youtube: number;
  tiktok: number;
  instagram: number;
  facebook: number;
  youtubeViews: number;
  tiktokViews: number;
  instagramViews: number;
  facebookViews: number;
  youtubeEarnings: number;
  tiktokEarnings: number;
  instagramEarnings: number;
  facebookEarnings: number;
  totalViews: number;
  totalEarnings: number;
  currency: PayoutCurrency;
  isPreview?: boolean;
}

export function PayoutsCalculatorView({
  workspaceId,
  workspaceName,
  scripts,
  publications = [],
  accounts = [],
  payouts,
  onPayoutsChanged,
}: PayoutsCalculatorViewProps) {
  // Editor state (Create or Edit)
  const [editingId, setEditingId] = useState<number | null>(null);
  const [clipTitle, setClipTitle] = useState('');
  const [scriptId, setScriptId] = useState<string>('');
  const [notes, setNotes] = useState('');

  // Rate & block rules
  const [currency, setCurrency] = useState<PayoutCurrency>('EUR');
  const [payAmountInput, setPayAmountInput] = useState('1');
  const [perViewsInput, setPerViewsInput] = useState('1000');
  const [strictStep, setStrictStep] = useState(true);

  // Per-network links & views (4 networks: YT, TT, IG, FB)
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [youtubeViewsInput, setYoutubeViewsInput] = useState('0');
  const [tiktokUrl, setTiktokUrl] = useState('');
  const [tiktokViewsInput, setTiktokViewsInput] = useState('0');
  const [instagramUrl, setInstagramUrl] = useState('');
  const [instagramViewsInput, setInstagramViewsInput] = useState('0');
  const [facebookUrl, setFacebookUrl] = useState('');
  const [facebookViewsInput, setFacebookViewsInput] = useState('0');

  // Inline quick rate editor state on individual cards
  const [quickRateId, setQuickRateId] = useState<number | null>(null);
  const [quickPayInput, setQuickPayInput] = useState('1');
  const [quickPerInput, setQuickPerInput] = useState('1000');
  const [quickCurrency, setQuickCurrency] = useState<PayoutCurrency>('EUR');
  const [quickStrict, setQuickStrict] = useState(true);
  const [savingQuickRate, setSavingQuickRate] = useState(false);

  // UI & Sync states
  const [saving, setSaving] = useState(false);
  const [syncingAccounts, setSyncingAccounts] = useState(false);
  const [syncImportingExternal, setSyncImportingExternal] = useState(false);
  const [providerStatuses, setProviderStatuses] = useState<ProviderSyncStatus[]>([]);
  const [fetchingYt, setFetchingYt] = useState(false);
  const [refreshingRowId, setRefreshingRowId] = useState<number | null>(null);
  const [bumpingRowKey, setBumpingRowKey] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Chart controls
  const [chartMetric, setChartMetric] = useState<'views' | 'earnings'>('views');
  const [chartMode, setChartMode] = useState<'per_video' | 'totals'>('per_video');
  const [hoveredBarIdx, setHoveredBarIdx] = useState<number | null>(null);

  const autoSyncedWorkspaceRef = useRef<number | null>(null);

  const connectedProviders = useMemo(
    () => new Set(accounts.map((a) => a.provider)),
    [accounts],
  );

  const runAccountSync = useCallback(
    async (importExternal: boolean, silent = false) => {
      if (importExternal) setSyncImportingExternal(true);
      else setSyncingAccounts(true);
      if (!silent) {
        setError(null);
        setNotice(null);
      }

      try {
        const res = await authFetch(
          `/api/workspaces/${workspaceId}/payouts/sync-accounts`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ importExternal }),
          },
        );
        const data = (await res.json()) as {
          createdFromPublications?: number;
          importedFromAccounts?: number;
          updatedVideos?: number;
          providers?: ProviderSyncStatus[];
          error?: string;
        };
        if (!res.ok) {
          throw new Error(
            data.error || 'No se pudieron sincronizar las visitas de tus cuentas.',
          );
        }
        if (Array.isArray(data.providers)) {
          setProviderStatuses(data.providers);
        }

        const createdPubs = data.createdFromPublications ?? 0;
        const importedAccs = data.importedFromAccounts ?? 0;
        const updatedVids = data.updatedVideos ?? 0;

        if (createdPubs > 0 || importedAccs > 0 || updatedVids > 0) {
          await onPayoutsChanged();
        }

        if (!silent) {
          const parts: string[] = [];
          if (createdPubs > 0) parts.push(`${createdPubs} publicados añadidos`);
          if (importedAccs > 0) parts.push(`${importedAccs} vídeos importados de tus cuentas`);
          if (updatedVids > 0) parts.push(`${updatedVids} con visitas actualizadas`);
          setNotice(
            parts.length > 0
              ? `Sincronización completada: ${parts.join(' · ')}.`
              : 'Visitas revisadas en tus cuentas conectadas (todo al día).',
          );
        }
      } catch (err) {
        if (!silent) {
          setError(
            err instanceof Error
              ? err.message
              : 'Error sincronizando con tus cuentas.',
          );
        }
      } finally {
        setSyncingAccounts(false);
        setSyncImportingExternal(false);
      }
    },
    [workspaceId, onPayoutsChanged],
  );

  // Auto-sync once per workspace when opening Ganancias if user has connected accounts or publications
  useEffect(() => {
    if (autoSyncedWorkspaceRef.current === workspaceId) return;
    if (accounts.length === 0 && publications.length === 0) return;
    autoSyncedWorkspaceRef.current = workspaceId;
    void runAccountSync(false, true);
  }, [workspaceId, accounts.length, publications.length, runAccountSync]);

  // Parsed live form numbers
  const payAmount = Math.max(0, Number(payAmountInput) || 0);
  const perViews = Math.max(1, Math.round(Number(perViewsInput) || 1000));
  const youtubeViews = Math.max(0, Math.round(Number(youtubeViewsInput) || 0));
  const tiktokViews = Math.max(0, Math.round(Number(tiktokViewsInput) || 0));
  const instagramViews = Math.max(0, Math.round(Number(instagramViewsInput) || 0));
  const facebookViews = Math.max(0, Math.round(Number(facebookViewsInput) || 0));
  const totalFormViews =
    youtubeViews + tiktokViews + instagramViews + facebookViews;

  const formCompletedBlocks = Math.floor(totalFormViews / perViews);
  const formRemainder = totalFormViews % perViews;
  const formViewsToNextBlock =
    formRemainder === 0 ? perViews : perViews - formRemainder;
  const formProgressPct = Math.min(
    100,
    Math.round((formRemainder / perViews) * 100),
  );

  const formEstimatedEarnings = useMemo(
    () => computeEarnings(totalFormViews, payAmount, perViews, strictStep),
    [totalFormViews, payAmount, perViews, strictStep],
  );
  const formYoutubeEarnings = useMemo(
    () => computeEarnings(youtubeViews, payAmount, perViews, strictStep),
    [youtubeViews, payAmount, perViews, strictStep],
  );
  const formTiktokEarnings = useMemo(
    () => computeEarnings(tiktokViews, payAmount, perViews, strictStep),
    [tiktokViews, payAmount, perViews, strictStep],
  );
  const formInstagramEarnings = useMemo(
    () => computeEarnings(instagramViews, payAmount, perViews, strictStep),
    [instagramViews, payAmount, perViews, strictStep],
  );
  const formFacebookEarnings = useMemo(
    () => computeEarnings(facebookViews, payAmount, perViews, strictStep),
    [facebookViews, payAmount, perViews, strictStep],
  );

  // Aggregate workspace totals across 4 networks
  const summary = useMemo(() => {
    let totalViews = 0;
    let totalEur = 0;
    let totalUsd = 0;
    let ytViews = 0;
    let ttViews = 0;
    let igViews = 0;
    let fbViews = 0;
    let ytEur = 0;
    let ttEur = 0;
    let igEur = 0;
    let fbEur = 0;
    let ytUsd = 0;
    let ttUsd = 0;
    let igUsd = 0;
    let fbUsd = 0;

    for (const p of payouts) {
      totalViews += p.views;
      ytViews += p.youtubeViews;
      ttViews += p.tiktokViews;
      igViews += p.instagramViews;
      fbViews += p.facebookViews;
      if (p.currency === 'USD') {
        totalUsd += p.estimatedEarnings;
        ytUsd += p.youtubeEarnings;
        ttUsd += p.tiktokEarnings;
        igUsd += p.instagramEarnings;
        fbUsd += p.facebookEarnings;
      } else {
        totalEur += p.estimatedEarnings;
        ytEur += p.youtubeEarnings;
        ttEur += p.tiktokEarnings;
        igEur += p.instagramEarnings;
        fbEur += p.facebookEarnings;
      }
    }

    return {
      totalViews,
      totalEur: Number(totalEur.toFixed(2)),
      totalUsd: Number(totalUsd.toFixed(2)),
      ytViews,
      ttViews,
      igViews,
      fbViews,
      ytEur: Number(ytEur.toFixed(2)),
      ttEur: Number(ttEur.toFixed(2)),
      igEur: Number(igEur.toFixed(2)),
      fbEur: Number(fbEur.toFixed(2)),
      ytUsd: Number(ytUsd.toFixed(2)),
      ttUsd: Number(ttUsd.toFixed(2)),
      igUsd: Number(igUsd.toFixed(2)),
      fbUsd: Number(fbUsd.toFixed(2)),
    };
  }, [payouts]);

  // Build 4-network chart dataset
  const chartPoints = useMemo<ChartPoint[]>(() => {
    if (payouts.length === 0) {
      return [
        {
          id: 'preview',
          label: clipTitle.trim() ? clipTitle.trim().slice(0, 14) : 'Tu vídeo actual',
          fullTitle: clipTitle.trim() || 'Vista previa del vídeo actual',
          youtube: chartMetric === 'views' ? youtubeViews : formYoutubeEarnings,
          tiktok: chartMetric === 'views' ? tiktokViews : formTiktokEarnings,
          instagram: chartMetric === 'views' ? instagramViews : formInstagramEarnings,
          facebook: chartMetric === 'views' ? facebookViews : formFacebookEarnings,
          youtubeViews,
          tiktokViews,
          instagramViews,
          facebookViews,
          youtubeEarnings: formYoutubeEarnings,
          tiktokEarnings: formTiktokEarnings,
          instagramEarnings: formInstagramEarnings,
          facebookEarnings: formFacebookEarnings,
          totalViews: totalFormViews,
          totalEarnings: formEstimatedEarnings,
          currency,
          isPreview: true,
        },
      ];
    }

    return [...payouts]
      .slice(0, 10)
      .reverse()
      .map((p) => ({
        id: String(p.id),
        label: p.clipTitle.length > 14 ? `${p.clipTitle.slice(0, 13)}…` : p.clipTitle,
        fullTitle: p.clipTitle,
        youtube: chartMetric === 'views' ? p.youtubeViews : p.youtubeEarnings,
        tiktok: chartMetric === 'views' ? p.tiktokViews : p.tiktokEarnings,
        instagram: chartMetric === 'views' ? p.instagramViews : p.instagramEarnings,
        facebook: chartMetric === 'views' ? p.facebookViews : p.facebookEarnings,
        youtubeViews: p.youtubeViews,
        tiktokViews: p.tiktokViews,
        instagramViews: p.instagramViews,
        facebookViews: p.facebookViews,
        youtubeEarnings: p.youtubeEarnings,
        tiktokEarnings: p.tiktokEarnings,
        instagramEarnings: p.instagramEarnings,
        facebookEarnings: p.facebookEarnings,
        totalViews: p.views,
        totalEarnings: p.estimatedEarnings,
        currency: p.currency,
      }));
  }, [
    payouts,
    chartMetric,
    clipTitle,
    youtubeViews,
    tiktokViews,
    instagramViews,
    facebookViews,
    formYoutubeEarnings,
    formTiktokEarnings,
    formInstagramEarnings,
    formFacebookEarnings,
    totalFormViews,
    formEstimatedEarnings,
    currency,
  ]);

  const chartMaxVal = useMemo(() => {
    let max = 0;
    for (const pt of chartPoints) {
      max = Math.max(max, pt.youtube, pt.tiktok, pt.instagram, pt.facebook);
    }
    return max > 0 ? max : 100;
  }, [chartPoints]);

  const activePoint =
    hoveredBarIdx !== null && chartPoints[hoveredBarIdx]
      ? chartPoints[hoveredBarIdx]
      : chartPoints[chartPoints.length - 1] ?? null;

  const totalByNetwork = useMemo(() => {
    const usePreview = payouts.length === 0;
    const ytV = usePreview ? youtubeViews : summary.ytViews;
    const ttV = usePreview ? tiktokViews : summary.ttViews;
    const igV = usePreview ? instagramViews : summary.igViews;
    const fbV = usePreview ? facebookViews : summary.fbViews;

    const ytE = usePreview ? formYoutubeEarnings : summary.ytEur + summary.ytUsd;
    const ttE = usePreview ? formTiktokEarnings : summary.ttEur + summary.ttUsd;
    const igE = usePreview ? formInstagramEarnings : summary.igEur + summary.igUsd;
    const fbE = usePreview ? formFacebookEarnings : summary.fbEur + summary.fbUsd;

    const ytVal = chartMetric === 'views' ? ytV : ytE;
    const ttVal = chartMetric === 'views' ? ttV : ttE;
    const igVal = chartMetric === 'views' ? igV : igE;
    const fbVal = chartMetric === 'views' ? fbV : fbE;
    const sumVal = ytVal + ttVal + igVal + fbVal;
    const maxVal = Math.max(ytVal, ttVal, igVal, fbVal, 1);

    return {
      sumVal,
      maxVal,
      currency: usePreview
        ? currency
        : summary.totalUsd > 0 && summary.totalEur === 0
          ? ('USD' as PayoutCurrency)
          : ('EUR' as PayoutCurrency),
      items: [
        {
          key: 'youtube' as NetworkKey,
          value: ytVal,
          views: ytV,
          earnings: ytE,
          pct: sumVal > 0 ? Math.round((ytVal / sumVal) * 100) : 0,
        },
        {
          key: 'tiktok' as NetworkKey,
          value: ttVal,
          views: ttV,
          earnings: ttE,
          pct: sumVal > 0 ? Math.round((ttVal / sumVal) * 100) : 0,
        },
        {
          key: 'instagram' as NetworkKey,
          value: igVal,
          views: igV,
          earnings: igE,
          pct: sumVal > 0 ? Math.round((igVal / sumVal) * 100) : 0,
        },
        {
          key: 'facebook' as NetworkKey,
          value: fbVal,
          views: fbV,
          earnings: fbE,
          pct: sumVal > 0 ? Math.round((fbVal / sumVal) * 100) : 0,
        },
      ],
    };
  }, [
    payouts.length,
    youtubeViews,
    tiktokViews,
    instagramViews,
    facebookViews,
    formYoutubeEarnings,
    formTiktokEarnings,
    formInstagramEarnings,
    formFacebookEarnings,
    summary,
    chartMetric,
    currency,
  ]);

  const resetForm = () => {
    setEditingId(null);
    setClipTitle('');
    setScriptId('');
    setNotes('');
    setYoutubeUrl('');
    setYoutubeViewsInput('0');
    setTiktokUrl('');
    setTiktokViewsInput('0');
    setInstagramUrl('');
    setInstagramViewsInput('0');
    setFacebookUrl('');
    setFacebookViewsInput('0');
    setError(null);
  };

  const handleSelectScript = (selectedScriptId: string) => {
    setScriptId(selectedScriptId);
    if (!selectedScriptId) return;
    const matched = scripts.find((s) => String(s.id) === selectedScriptId);
    if (matched) {
      const label = (matched.viralTitle || matched.sourceTitle || '').trim();
      if (!clipTitle.trim() && label) {
        setClipTitle(label.slice(0, 120));
      }
      const pub = publications.find((p) => p.scriptId === matched.id);
      if (pub?.results) {
        const ytRes = pub.results.find((r) => r.provider === 'youtube');
        const ttRes = pub.results.find((r) => r.provider === 'tiktok');
        const igRes = pub.results.find((r) => r.provider === 'instagram');
        if (ytRes?.externalUrl && !youtubeUrl.trim()) {
          setYoutubeUrl(ytRes.externalUrl);
        }
        if (ttRes?.externalUrl && !tiktokUrl.trim()) {
          setTiktokUrl(ttRes.externalUrl);
        }
        if (igRes?.externalUrl && !instagramUrl.trim()) {
          setInstagramUrl(igRes.externalUrl);
        }
      }
    }
  };

  const handleImportPublication = (pubIdStr: string) => {
    if (!pubIdStr) return;
    const pub = publications.find((p) => String(p.id) === pubIdStr);
    if (!pub) return;
    setClipTitle(pub.title.slice(0, 120));
    if (pub.scriptId) setScriptId(String(pub.scriptId));
    const ytRes = pub.results.find((r) => r.provider === 'youtube');
    const ttRes = pub.results.find((r) => r.provider === 'tiktok');
    const igRes = pub.results.find((r) => r.provider === 'instagram');
    if (ytRes?.externalUrl) setYoutubeUrl(ytRes.externalUrl);
    if (ttRes?.externalUrl) setTiktokUrl(ttRes.externalUrl);
    if (igRes?.externalUrl) setInstagramUrl(igRes.externalUrl);
    setNotice('Enlaces importados desde tu publicación.');
  };

  const handleStartEdit = (p: ClipPayoutDTO) => {
    setEditingId(p.id);
    setClipTitle(p.clipTitle);
    setScriptId(p.scriptId ? String(p.scriptId) : '');
    setNotes(p.notes ?? '');
    setCurrency(p.currency);
    setPayAmountInput(String(p.payAmount));
    setPerViewsInput(String(p.perViews));
    setStrictStep(p.strictStep);
    setYoutubeUrl(p.youtubeUrl ?? '');
    setYoutubeViewsInput(String(p.youtubeViews));
    setTiktokUrl(p.tiktokUrl ?? '');
    setTiktokViewsInput(String(p.tiktokViews));
    setInstagramUrl(p.instagramUrl ?? '');
    setInstagramViewsInput(String(p.instagramViews));
    setFacebookUrl(p.facebookUrl ?? '');
    setFacebookViewsInput(String(p.facebookViews));
    setError(null);
    setNotice(`Editando "${p.clipTitle}"`);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenQuickRate = (p: ClipPayoutDTO) => {
    if (quickRateId === p.id) {
      setQuickRateId(null);
      return;
    }
    setQuickRateId(p.id);
    setQuickPayInput(String(p.payAmount));
    setQuickPerInput(String(p.perViews));
    setQuickCurrency(p.currency);
    setQuickStrict(p.strictStep);
  };

  const handleSaveQuickRate = async (payoutId: number) => {
    const amt = Number(quickPayInput);
    const pv = Math.round(Number(quickPerInput));
    if (!Number.isFinite(amt) || amt <= 0) {
      setError('Introduce un importe válido mayor que 0.');
      return;
    }
    if (!Number.isFinite(pv) || pv < 1) {
      setError('El bloque de visitas debe ser al menos 1.');
      return;
    }
    setSavingQuickRate(true);
    setError(null);
    try {
      const res = await authFetch(
        `/api/workspaces/${workspaceId}/payouts/${payoutId}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            payAmount: amt,
            perViews: pv,
            currency: quickCurrency,
            strictStep: quickStrict,
          }),
        },
      );
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        throw new Error(data.error || 'No se pudo actualizar la tarifa.');
      }
      setQuickRateId(null);
      setNotice('Tarifa actualizada.');
      await onPayoutsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error guardando tarifa.');
    } finally {
      setSavingQuickRate(false);
    }
  };

  const handleFetchYoutubeViews = async () => {
    const trimmed = youtubeUrl.trim();
    if (!trimmed) {
      setError('Pega primero un enlace de YouTube o YouTube Shorts.');
      return;
    }
    setError(null);
    setNotice(null);
    setFetchingYt(true);
    try {
      const res = await authFetch(
        `/api/workspaces/${workspaceId}/payouts/fetch-youtube-views`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: trimmed }),
        },
      );
      const data = (await res.json()) as {
        views?: number;
        title?: string | null;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'No se pudieron obtener las visitas de YouTube.');
      }
      if (typeof data.views === 'number') {
        setYoutubeViewsInput(String(data.views));
      }
      if (data.title && !clipTitle.trim()) {
        setClipTitle(data.title.slice(0, 120));
      }
      setNotice(
        `YouTube actualizado: ${formatViews(data.views ?? 0)} visitas detectadas.`,
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Error leyendo visitas de YouTube.',
      );
    } finally {
      setFetchingYt(false);
    }
  };

  const handleRefreshRowYoutube = async (p: ClipPayoutDTO) => {
    if (!p.youtubeUrl) return;
    setRefreshingRowId(p.id);
    setError(null);
    setNotice(null);
    try {
      const fetchRes = await authFetch(
        `/api/workspaces/${workspaceId}/payouts/fetch-youtube-views`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: p.youtubeUrl }),
        },
      );
      const fetchData = (await fetchRes.json()) as {
        views?: number;
        error?: string;
      };
      if (!fetchRes.ok || typeof fetchData.views !== 'number') {
        throw new Error(
          fetchData.error || 'No se pudieron actualizar las visitas de YouTube.',
        );
      }

      const patchRes = await authFetch(
        `/api/workspaces/${workspaceId}/payouts/${p.id}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ youtubeViews: fetchData.views }),
        },
      );
      if (!patchRes.ok) {
        const patchData = (await patchRes.json()) as { error?: string };
        throw new Error(patchData.error || 'No se pudo guardar el nuevo contador.');
      }
      setNotice(
        `YouTube de "${p.clipTitle}" actualizado a ${formatViews(fetchData.views)} visitas.`,
      );
      await onPayoutsChanged();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Error actualizando YouTube.',
      );
    } finally {
      setRefreshingRowId(null);
    }
  };

  const handleQuickBumpRowNetwork = async (
    p: ClipPayoutDTO,
    network: NetworkKey,
    delta: number,
  ) => {
    const key = `${p.id}-${network}`;
    setBumpingRowKey(key);
    setError(null);
    try {
      const field =
        network === 'youtube'
          ? 'youtubeViews'
          : network === 'tiktok'
            ? 'tiktokViews'
            : network === 'instagram'
              ? 'instagramViews'
              : 'facebookViews';
      const currentVal =
        network === 'youtube'
          ? p.youtubeViews
          : network === 'tiktok'
            ? p.tiktokViews
            : network === 'instagram'
              ? p.instagramViews
              : p.facebookViews;
      const res = await authFetch(
        `/api/workspaces/${workspaceId}/payouts/${p.id}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ [field]: currentVal + delta }),
        },
      );
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        throw new Error(data.error || 'No se pudieron actualizar las visitas.');
      }
      await onPayoutsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al sumar visitas.');
    } finally {
      setBumpingRowKey(null);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const trimmedTitle = clipTitle.trim();
    if (!trimmedTitle) {
      setError('Escribe el nombre del vídeo.');
      return;
    }
    if (payAmount <= 0) {
      setError('Introduce cuánto te pagan (mayor que 0).');
      return;
    }
    if (perViews < 1) {
      setError('El bloque de visitas debe ser al menos 1.');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        clipTitle: trimmedTitle,
        scriptId: scriptId ? Number(scriptId) : null,
        platform: 'all',
        views: totalFormViews,
        payAmount,
        perViews,
        strictStep,
        currency,
        youtubeUrl: youtubeUrl.trim() || null,
        youtubeViews,
        tiktokUrl: tiktokUrl.trim() || null,
        tiktokViews,
        instagramUrl: instagramUrl.trim() || null,
        instagramViews,
        facebookUrl: facebookUrl.trim() || null,
        facebookViews,
        notes: notes.trim() || null,
      };

      const url = editingId
        ? `/api/workspaces/${workspaceId}/payouts/${editingId}`
        : `/api/workspaces/${workspaceId}/payouts`;
      const method = editingId ? 'PATCH' : 'POST';

      const res = await authFetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'No se pudo guardar el registro.');
      }

      setNotice(
        editingId
          ? `Cambios guardados en "${trimmedTitle}".`
          : `Vídeo "${trimmedTitle}" guardado en Ganancias.`,
      );
      resetForm();
      await onPayoutsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error guardando el vídeo.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (payoutId: number) => {
    setDeletingId(payoutId);
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch(
        `/api/workspaces/${workspaceId}/payouts/${payoutId}`,
        { method: 'DELETE' },
      );
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        throw new Error(data.error || 'No se pudo eliminar el vídeo.');
      }
      if (editingId === payoutId) resetForm();
      await onPayoutsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error eliminando el vídeo.');
    } finally {
      setDeletingId(null);
    }
  };

  const safeYtPreviewUrl = getSafeExternalUrl(youtubeUrl);
  const safeTtPreviewUrl = getSafeExternalUrl(tiktokUrl);
  const safeIgPreviewUrl = getSafeExternalUrl(instagramUrl);
  const safeFbPreviewUrl = getSafeExternalUrl(facebookUrl);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <p className="text-[11px] font-mono uppercase tracking-[0.18em] text-orange-400">
            Workspace · {workspaceName}
          </p>
          <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-zinc-50 mt-1">
            Ganancias por Vídeo
          </h2>
          <p className="text-sm text-zinc-400 mt-1 max-w-2xl">
            Cada vídeo que publiques desde la web aparece aquí automáticamente. Lee visitas en directo de tus cuentas conectadas (YouTube, TikTok, Instagram y tu Página de Facebook vinculada) y ajusta solo cuánto te pagan.
          </p>
        </div>
        {editingId && (
          <button
            type="button"
            onClick={resetForm}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-xs font-medium text-zinc-200 cursor-pointer self-start sm:self-auto"
          >
            <X className="w-3.5 h-3.5" />
            Cancelar edición
          </button>
        )}
      </div>

      {/* Connected Accounts Auto-Sync Bar */}
      <section className="bg-[#111115] border border-zinc-800/90 rounded-xl p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-zinc-100">
                Sincronización automática con tus cuentas
              </span>
              {(
                [
                  { key: 'youtube', connected: connectedProviders.has('youtube') },
                  { key: 'tiktok', connected: connectedProviders.has('tiktok') },
                  { key: 'instagram', connected: connectedProviders.has('instagram') },
                  {
                    key: 'facebook',
                    connected:
                      providerStatuses.find((s) => s.provider === 'facebook')
                        ?.connected ?? connectedProviders.has('instagram'),
                  },
                ] as const
              ).map((net) => {
                const meta = NETWORK_META[net.key];
                return (
                  <span
                    key={net.key}
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-mono border ${
                      net.connected
                        ? 'bg-zinc-900 border-zinc-700 text-zinc-200'
                        : 'bg-[#09090b] border-zinc-800/80 text-zinc-500'
                    }`}
                  >
                    <span
                      className="w-1.5 h-1.5 rounded-full inline-block"
                      style={{
                        backgroundColor: net.connected ? meta.color : '#52525b',
                      }}
                    />
                    {meta.label}
                  </span>
                );
              })}
            </div>
            <p className="text-[11px] text-zinc-500">
              Si vinculas tu Instagram a tu Página de Facebook con token de Meta (<span className="font-mono text-zinc-400">EAA...</span>) y activas compartir Reels en Facebook, aquí también se leen tus visitas de Facebook.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={syncingAccounts || syncImportingExternal}
              onClick={() => void runAccountSync(false, false)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 disabled:opacity-50 text-zinc-950 font-semibold text-xs transition-colors cursor-pointer"
            >
              {syncingAccounts ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              Sincronizar visitas ahora
            </button>
            <button
              type="button"
              disabled={syncingAccounts || syncImportingExternal}
              onClick={() => void runAccountSync(true, false)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#09090b] hover:bg-zinc-900 border border-zinc-700 disabled:opacity-50 text-zinc-200 font-medium text-xs transition-colors cursor-pointer"
            >
              {syncImportingExternal ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <CloudDownload className="w-3.5 h-3.5 text-orange-400" />
              )}
              Importar vídeos de mis cuentas
            </button>
          </div>
        </div>

        {providerStatuses.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2 pt-2 border-t border-zinc-800/70">
            {providerStatuses.map((st) => {
              const meta = NETWORK_META[st.provider];
              return (
                <div
                  key={st.provider}
                  className="rounded-lg bg-[#09090b] border border-zinc-800/80 px-2.5 py-2 text-[11px] space-y-0.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className={`font-mono font-semibold ${meta.textClass}`}>
                      {meta.label}
                    </span>
                    <span
                      className={`font-mono text-[10px] ${
                        st.ok
                          ? 'text-emerald-400'
                          : st.connected
                            ? 'text-amber-400'
                            : 'text-zinc-500'
                      }`}
                    >
                      {st.ok
                        ? `${st.fetchedCount} leídos`
                        : st.connected
                          ? 'Revisar permisos'
                          : 'Sin conectar'}
                    </span>
                  </div>
                  <p className="text-zinc-500 leading-snug">{st.note}</p>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Global KPI Strip (6 cards: Total Cobrable + Total Visitas + 4 networks) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
        {/* Total Earnings */}
        <div className="col-span-2 sm:col-span-1 bg-[#111115] border border-emerald-500/30 rounded-xl p-4 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-mono uppercase tracking-wider text-emerald-400">
              Total Cobrable
            </span>
            <Coins className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="mt-2 space-y-0.5">
            {(summary.totalEur > 0 || summary.totalUsd === 0) && (
              <p className="text-xl sm:text-2xl font-mono font-semibold text-emerald-400 tabular-nums">
                {formatMoney(summary.totalEur, 'EUR')}
              </p>
            )}
            {summary.totalUsd > 0 && (
              <p className="text-base font-mono font-semibold text-emerald-300 tabular-nums">
                {formatMoney(summary.totalUsd, 'USD')}
              </p>
            )}
          </div>
          <p className="text-[11px] text-zinc-500 mt-1 font-mono">
            {payouts.length} {payouts.length === 1 ? 'vídeo' : 'vídeos'}
          </p>
        </div>

        {/* Total Views */}
        <div className="bg-[#111115] border border-zinc-800/90 rounded-xl p-4 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
              Visitas Totales
            </span>
            <Eye className="w-4 h-4 text-orange-400" />
          </div>
          <p className="text-xl sm:text-2xl font-mono font-semibold text-zinc-50 tabular-nums mt-2">
            {formatViews(summary.totalViews)}
          </p>
          <p className="text-[11px] text-zinc-500 mt-1 font-mono">
            Las 4 redes
          </p>
        </div>

        {/* Per-Network KPI Cards */}
        {(
          [
            { key: 'youtube', views: summary.ytViews, eur: summary.ytEur, usd: summary.ytUsd },
            { key: 'tiktok', views: summary.ttViews, eur: summary.ttEur, usd: summary.ttUsd },
            { key: 'instagram', views: summary.igViews, eur: summary.igEur, usd: summary.igUsd },
            { key: 'facebook', views: summary.fbViews, eur: summary.fbEur, usd: summary.fbUsd },
          ] as const
        ).map((n) => {
          const meta = NETWORK_META[n.key];
          return (
            <div
              key={n.key}
              className="bg-[#111115] border border-zinc-800/90 rounded-xl p-4 flex flex-col justify-between relative overflow-hidden"
            >
              <div
                className="absolute top-0 inset-x-0 h-[2px]"
                style={{ backgroundColor: meta.color }}
              />
              <div className="flex items-center justify-between">
                <span
                  className={`text-[11px] font-mono uppercase tracking-wider ${meta.textClass}`}
                >
                  {meta.label}
                </span>
                <span className="text-[10px] font-mono text-zinc-500">
                  {summary.totalViews > 0
                    ? `${Math.round((n.views / summary.totalViews) * 100)}%`
                    : '0%'}
                </span>
              </div>
              <p className="text-lg sm:text-xl font-mono font-semibold text-zinc-100 tabular-nums mt-2">
                {formatViews(n.views)}
              </p>
              <p className="text-[11px] text-zinc-500 mt-1 font-mono tabular-nums">
                {formatMoney(n.eur, 'EUR')}
                {n.usd > 0 ? ` · ${formatMoney(n.usd, 'USD')}` : ''}
              </p>
            </div>
          );
        })}
      </div>

      {/* 4-Network Comparison Chart */}
      <section className="bg-[#111115] border border-zinc-800/90 rounded-xl p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-orange-500/10 border border-orange-500/25 flex items-center justify-center">
              <BarChart3 className="w-4 h-4 text-orange-400" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-zinc-100">
                Comparativa de redes (YouTube · TikTok · Instagram · Facebook)
              </h3>
              <p className="text-xs text-zinc-500">
                {payouts.length === 0
                  ? 'Vista previa en directo con los datos que escribas abajo'
                  : 'Pasa el cursor o pulsa una barra para ver el detalle exacto'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-zinc-800 bg-[#09090b] p-0.5">
              <button
                type="button"
                onClick={() => setChartMetric('views')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  chartMetric === 'views'
                    ? 'bg-zinc-800 text-zinc-50'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                Visitas
              </button>
              <button
                type="button"
                onClick={() => setChartMetric('earnings')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  chartMetric === 'earnings'
                    ? 'bg-zinc-800 text-zinc-50'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                Ganancias
              </button>
            </div>

            <div className="inline-flex rounded-lg border border-zinc-800 bg-[#09090b] p-0.5">
              <button
                type="button"
                onClick={() => setChartMode('per_video')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  chartMode === 'per_video'
                    ? 'bg-orange-500/20 text-orange-300 border border-orange-500/35'
                    : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
                }`}
              >
                Por vídeo
              </button>
              <button
                type="button"
                onClick={() => setChartMode('totals')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  chartMode === 'totals'
                    ? 'bg-orange-500/20 text-orange-300 border border-orange-500/35'
                    : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
                }`}
              >
                Totales por red
              </button>
            </div>
          </div>
        </div>

        {/* Legend + Active Hover Readout */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg bg-[#09090b] border border-zinc-800/80 text-xs">
          <div className="flex flex-wrap items-center gap-4">
            {(Object.keys(NETWORK_META) as NetworkKey[]).map((key) => (
              <span
                key={key}
                className="inline-flex items-center gap-1.5 font-mono text-zinc-300"
              >
                <span
                  className="w-2.5 h-2.5 rounded-sm inline-block"
                  style={{ backgroundColor: NETWORK_META[key].color }}
                />
                {NETWORK_META[key].label}
              </span>
            ))}
          </div>

          {chartMode === 'per_video' && activePoint && (
            <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 font-mono text-[11px] tabular-nums">
              <span className="text-zinc-200 font-semibold truncate max-w-[180px]">
                {activePoint.fullTitle}
              </span>
              <span className="text-red-400">
                YT:{' '}
                {chartMetric === 'views'
                  ? formatViews(activePoint.youtubeViews)
                  : formatMoney(activePoint.youtubeEarnings, activePoint.currency)}
              </span>
              <span className="text-cyan-400">
                TT:{' '}
                {chartMetric === 'views'
                  ? formatViews(activePoint.tiktokViews)
                  : formatMoney(activePoint.tiktokEarnings, activePoint.currency)}
              </span>
              <span className="text-pink-400">
                IG:{' '}
                {chartMetric === 'views'
                  ? formatViews(activePoint.instagramViews)
                  : formatMoney(activePoint.instagramEarnings, activePoint.currency)}
              </span>
              <span className="text-blue-400">
                FB:{' '}
                {chartMetric === 'views'
                  ? formatViews(activePoint.facebookViews)
                  : formatMoney(activePoint.facebookEarnings, activePoint.currency)}
              </span>
              <span className="text-emerald-400 font-semibold">
                Total:{' '}
                {chartMetric === 'views'
                  ? formatViews(activePoint.totalViews)
                  : formatMoney(activePoint.totalEarnings, activePoint.currency)}
              </span>
            </div>
          )}
        </div>

        {chartMode === 'per_video' ? (
          <div className="w-full overflow-x-auto pb-1">
            <svg
              viewBox={`0 0 ${Math.max(660, chartPoints.length * 116 + 68)} 245`}
              className="w-full min-w-[540px] h-[245px] select-none"
              role="img"
              aria-label="Gráfica comparativa de YouTube, TikTok, Instagram y Facebook por vídeo"
            >
              {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
                const y = 195 - ratio * 165;
                const val = chartMaxVal * ratio;
                const formatted =
                  chartMetric === 'views'
                    ? formatCompact(val)
                    : `${currency === 'USD' ? '$' : '€'}${val.toFixed(val >= 10 ? 0 : 2)}`;
                return (
                  <g key={ratio}>
                    <line
                      x1={56}
                      y1={y}
                      x2={Math.max(660, chartPoints.length * 116 + 68) - 12}
                      y2={y}
                      stroke="#27272a"
                      strokeDasharray={ratio === 0 ? undefined : '3 4'}
                      strokeWidth={1}
                    />
                    <text
                      x={48}
                      y={y + 4}
                      textAnchor="end"
                      fill="#71717a"
                      fontSize="10"
                      fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    >
                      {formatted}
                    </text>
                  </g>
                );
              })}

              {chartPoints.map((pt, idx) => {
                const totalWidth = Math.max(660, chartPoints.length * 116 + 68) - 72;
                const groupWidth = totalWidth / Math.max(1, chartPoints.length);
                const groupCenterX = 60 + idx * groupWidth + groupWidth / 2;
                const barWidth = Math.min(18, Math.max(10, Math.floor((groupWidth - 28) / 4)));
                const gap = 3;
                const clusterWidth = barWidth * 4 + gap * 3;
                const startX = groupCenterX - clusterWidth / 2;
                const isHovered = hoveredBarIdx === idx;

                const bars = [
                  { key: 'youtube', val: pt.youtube, color: '#ef4444' },
                  { key: 'tiktok', val: pt.tiktok, color: '#22d3ee' },
                  { key: 'instagram', val: pt.instagram, color: '#ec4899' },
                  { key: 'facebook', val: pt.facebook, color: '#3b82f6' },
                ];

                return (
                  <g
                    key={pt.id}
                    className="cursor-pointer"
                    onMouseEnter={() => setHoveredBarIdx(idx)}
                    onMouseLeave={() => setHoveredBarIdx(null)}
                    onClick={() => setHoveredBarIdx(idx)}
                  >
                    <rect
                      x={groupCenterX - groupWidth / 2 + 4}
                      y={22}
                      width={Math.max(10, groupWidth - 8)}
                      height={173}
                      rx={6}
                      fill={isHovered ? '#18181b' : 'transparent'}
                    />

                    {bars.map((b, bIdx) => {
                      const height =
                        b.val > 0 ? Math.max(4, (b.val / chartMaxVal) * 165) : 2;
                      const x = startX + bIdx * (barWidth + gap);
                      const y = 195 - height;
                      return (
                        <rect
                          key={b.key}
                          x={x}
                          y={y}
                          width={barWidth}
                          height={height}
                          rx={3}
                          fill={b.color}
                          opacity={b.val > 0 ? (isHovered ? 1 : 0.88) : 0.18}
                        />
                      );
                    })}

                    <text
                      x={groupCenterX}
                      y={216}
                      textAnchor="middle"
                      fill={isHovered ? '#fafafa' : '#a1a1aa'}
                      fontSize="11"
                      fontFamily="ui-sans-serif, system-ui, sans-serif"
                    >
                      {pt.label}
                    </text>
                    <text
                      x={groupCenterX}
                      y={232}
                      textAnchor="middle"
                      fill="#71717a"
                      fontSize="10"
                      fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    >
                      {chartMetric === 'views'
                        ? formatCompact(pt.totalViews)
                        : formatMoney(pt.totalEarnings, pt.currency)}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        ) : (
          <div className="space-y-3.5 py-2">
            {totalByNetwork.items.map((item) => {
              const meta = NETWORK_META[item.key];
              const widthPct = Math.max(
                item.value > 0 ? 3 : 0,
                Math.round((item.value / totalByNetwork.maxVal) * 100),
              );
              return (
                <div key={item.key} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2">
                      <span
                        className="w-2.5 h-2.5 rounded-sm inline-block"
                        style={{ backgroundColor: meta.color }}
                      />
                      <span className="font-medium text-zinc-100">
                        {meta.label}
                      </span>
                      <span className="font-mono text-[11px] text-zinc-500">
                        ({item.pct}% del total)
                      </span>
                    </div>
                    <div className="font-mono tabular-nums text-zinc-200 flex items-center gap-3">
                      <span>{formatViews(item.views)} vis.</span>
                      <span className="text-emerald-400">
                        {formatMoney(item.earnings, totalByNetwork.currency)}
                      </span>
                    </div>
                  </div>
                  <div className="h-7 w-full rounded-md bg-[#09090b] border border-zinc-800/80 overflow-hidden p-1">
                    <div
                      className="h-full rounded-sm transition-all duration-300"
                      style={{
                        width: `${widthPct}%`,
                        backgroundColor: meta.color,
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Main Video Earnings Editor Form */}
      <form
        onSubmit={handleSave}
        className="bg-[#111115] border border-zinc-800/90 rounded-xl p-5 space-y-5"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-zinc-800/80">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-orange-500/10 border border-orange-500/25 flex items-center justify-center">
              <TrendingUp className="w-4 h-4 text-orange-400" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-zinc-100">
                {editingId ? 'Editar vídeo y tarifas' : 'Añadir vídeo manualmente o simular'}
              </h3>
              <p className="text-xs text-zinc-500">
                Edita cuánto te pagan por cada 500 o 1.000 visitas y controla los enlaces y visitas de las 4 redes
              </p>
            </div>
          </div>

          {publications.length > 0 && !editingId && (
            <div className="flex items-center gap-2">
              <label
                htmlFor="import-pub-select"
                className="text-[11px] font-mono text-zinc-500 whitespace-nowrap"
              >
                Importar publicación:
              </label>
              <select
                id="import-pub-select"
                defaultValue=""
                onChange={(e) => {
                  handleImportPublication(e.target.value);
                  e.target.value = '';
                }}
                className="bg-[#09090b] border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs text-zinc-200 focus:outline-none focus:border-orange-500/60 max-w-[220px]"
              >
                <option value="">Elegir publicado…</option>
                {publications.map((pub) => (
                  <option key={pub.id} value={String(pub.id)}>
                    {pub.title}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Row 1: Video Details */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="md:col-span-2">
            <label
              htmlFor="payout-video-title"
              className="block text-[11px] font-mono uppercase tracking-wider text-zinc-400 mb-1.5"
            >
              Nombre del vídeo *
            </label>
            <input
              id="payout-video-title"
              type="text"
              value={clipTitle}
              onChange={(e) => setClipTitle(e.target.value)}
              maxLength={120}
              placeholder="Ej: Clip #12 — Reacción viral en directo"
              className="w-full bg-[#09090b] border border-zinc-800 rounded-lg px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-orange-500/70"
            />
          </div>

          <div>
            <label
              htmlFor="payout-script-select"
              className="block text-[11px] font-mono uppercase tracking-wider text-zinc-400 mb-1.5"
            >
              Vincular guión (opcional)
            </label>
            <select
              id="payout-script-select"
              value={scriptId}
              onChange={(e) => handleSelectScript(e.target.value)}
              className="w-full bg-[#09090b] border border-zinc-800 rounded-lg px-3 py-2.5 text-sm text-zinc-200 focus:outline-none focus:border-orange-500/70"
            >
              <option value="">Sin vincular</option>
              {scripts.map((s) => (
                <option key={s.id} value={String(s.id)}>
                  {s.viralTitle || s.sourceTitle}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <label
              htmlFor="payout-notes"
              className="block text-[11px] font-mono uppercase tracking-wider text-zinc-400 mb-1.5"
            >
              Detalles sobre este vídeo (cliente, campaña, acuerdos, fecha...)
            </label>
            <input
              id="payout-notes"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={500}
              placeholder="Ej: Campaña abril · Pago por cada 1.000 visitas acumuladas · Pendiente de factura"
              className="w-full bg-[#09090b] border border-zinc-800 rounded-lg px-3.5 py-2 text-sm text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-orange-500/70"
            />
          </div>
        </div>

        {/* Row 2: Rate & Strict Step Rules */}
        <div className="rounded-xl bg-[#09090b] border border-zinc-800/90 p-4 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-zinc-100">
                Tarifa y regla de cobro por visitas
              </p>
              <p className="text-[11px] text-zinc-500">
                Elige cuánto te pagan y cada cuántas visitas se desbloquea el cobro
              </p>
            </div>
            <div className="inline-flex rounded-lg border border-zinc-800 bg-[#111115] p-0.5 self-start sm:self-auto">
              {(['EUR', 'USD'] as PayoutCurrency[]).map((cur) => (
                <button
                  key={cur}
                  type="button"
                  onClick={() => setCurrency(cur)}
                  className={`px-3 py-1 rounded-md text-xs font-mono font-medium transition-colors cursor-pointer ${
                    currency === cur
                      ? 'bg-orange-500 text-zinc-950'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {cur === 'EUR' ? 'EUR (€)' : 'USD ($)'}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
            <div className="md:col-span-3">
              <label
                htmlFor="payout-amount"
                className="block text-[11px] font-mono uppercase tracking-wider text-zinc-400 mb-1.5"
              >
                Me pagan ({currency === 'USD' ? '$' : '€'})
              </label>
              <input
                id="payout-amount"
                type="number"
                step="0.01"
                min="0.01"
                value={payAmountInput}
                onChange={(e) => setPayAmountInput(e.target.value)}
                className="w-full bg-[#111115] border border-zinc-700 rounded-lg px-3.5 py-2.5 text-base font-mono font-semibold text-zinc-50 tabular-nums focus:outline-none focus:border-orange-500"
              />
            </div>

            <div className="md:col-span-4">
              <label
                htmlFor="payout-per-views"
                className="block text-[11px] font-mono uppercase tracking-wider text-zinc-400 mb-1.5"
              >
                Cada cuántas visitas
              </label>
              <input
                id="payout-per-views"
                type="number"
                min="1"
                step="1"
                value={perViewsInput}
                onChange={(e) => setPerViewsInput(e.target.value)}
                className="w-full bg-[#111115] border border-zinc-700 rounded-lg px-3.5 py-2.5 text-base font-mono font-semibold text-zinc-50 tabular-nums focus:outline-none focus:border-orange-500"
              />
            </div>

            <div className="md:col-span-5">
              <span className="block text-[11px] font-mono uppercase tracking-wider text-zinc-400 mb-1.5">
                Modo de cálculo
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setStrictStep(true)}
                  className={`flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                    strictStep
                      ? 'bg-orange-500/15 border-orange-500/60 text-orange-300'
                      : 'bg-[#111115] border-zinc-800 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <Lock className="w-3.5 h-3.5 shrink-0" />
                  Bloques completos
                </button>
                <button
                  type="button"
                  onClick={() => setStrictStep(false)}
                  className={`flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                    !strictStep
                      ? 'bg-orange-500/15 border-orange-500/60 text-orange-300'
                      : 'bg-[#111115] border-zinc-800 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <Unlock className="w-3.5 h-3.5 shrink-0" />
                  Proporcional
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <span className="text-[11px] font-mono text-zinc-500 mr-1">
              Bloque rápido:
            </span>
            {PER_VIEWS_PRESETS.map((preset) => {
              const isSelected = perViews === preset.value;
              return (
                <button
                  key={preset.value}
                  type="button"
                  onClick={() => setPerViewsInput(String(preset.value))}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-mono transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-orange-500 text-zinc-950 border-orange-400 font-semibold'
                      : preset.highlight
                        ? 'bg-[#15151c] border-orange-500/40 text-zinc-100 hover:border-orange-400'
                        : 'bg-[#111115] border-zinc-800 text-zinc-400 hover:text-zinc-100 hover:border-zinc-700'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          <p className="text-[11px] text-zinc-400 bg-[#111115] border border-zinc-800/80 rounded-lg px-3 py-2">
            {strictStep ? (
              <>
                <span className="text-orange-400 font-semibold">Regla activa (bloques completos):</span>{' '}
                Si te pagan <span className="font-mono text-zinc-200">{formatMoney(payAmount, currency)}</span> por cada{' '}
                <span className="font-mono text-zinc-200">{formatViews(perViews)}</span> visitas, solo cobras cuando llegas al bloque completo (ej. con{' '}
                <span className="font-mono text-zinc-200">{formatViews(Math.floor(perViews / 2))}</span> visitas cobras{' '}
                <span className="font-mono text-zinc-200">{formatMoney(0, currency)}</span>).
              </>
            ) : (
              <>
                <span className="text-orange-400 font-semibold">Regla activa (proporcional):</span>{' '}
                Cobras la parte proporcional aunque no completes el bloque de{' '}
                <span className="font-mono text-zinc-200">{formatViews(perViews)}</span> visitas.
              </>
            )}
          </p>
        </div>

        {/* Row 3: Per-Network Links & Views (YouTube, TikTok, Instagram, Facebook) */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-zinc-100">
              Enlaces y visitas por red
            </span>
            <span className="text-[11px] font-mono text-zinc-500">
              Total combinado: {formatViews(totalFormViews)} visitas
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3.5">
            {/* YouTube */}
            <div className="rounded-xl bg-[#09090b] border border-zinc-800/90 p-3.5 space-y-3 relative overflow-hidden">
              <div className="absolute top-0 inset-x-0 h-[2px] bg-red-500" />
              <div className="flex items-center justify-between">
                <span className="text-xs font-mono uppercase tracking-wider font-semibold text-red-400">
                  YouTube
                </span>
                {safeYtPreviewUrl && (
                  <a
                    href={safeYtPreviewUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-red-300"
                  >
                    Abrir
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>

              <div>
                <label htmlFor="yt-url-input" className="block text-[11px] text-zinc-500 mb-1">
                  Enlace del vídeo
                </label>
                <div className="flex gap-1.5">
                  <input
                    id="yt-url-input"
                    type="url"
                    value={youtubeUrl}
                    onChange={(e) => setYoutubeUrl(e.target.value)}
                    placeholder={NETWORK_META.youtube.placeholder}
                    className="flex-1 min-w-0 bg-[#111115] border border-zinc-800 rounded-lg px-2.5 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-red-500/60"
                  />
                  <button
                    type="button"
                    onClick={handleFetchYoutubeViews}
                    disabled={fetchingYt || !youtubeUrl.trim()}
                    title="Leer visitas actuales directamente desde YouTube"
                    className="px-2 py-2 rounded-lg bg-red-500/15 border border-red-500/35 hover:bg-red-500/25 disabled:opacity-40 text-[11px] font-medium text-red-300 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    {fetchingYt ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor="yt-views-input" className="block text-[11px] text-zinc-500 mb-1">
                  Visitas en YouTube
                </label>
                <input
                  id="yt-views-input"
                  type="number"
                  min="0"
                  step="1"
                  value={youtubeViewsInput}
                  onChange={(e) => setYoutubeViewsInput(e.target.value)}
                  className="w-full bg-[#111115] border border-zinc-800 rounded-lg px-3 py-2 text-sm font-mono font-semibold text-zinc-100 tabular-nums focus:outline-none focus:border-red-500/60"
                />
                <div className="flex items-center gap-1 mt-2">
                  {QUICK_ADD_VIEWS.map((delta) => (
                    <button
                      key={delta}
                      type="button"
                      onClick={() => setYoutubeViewsInput(String(youtubeViews + delta))}
                      className="px-1.5 py-1 rounded bg-[#111115] border border-zinc-800 hover:border-red-500/40 text-[10px] font-mono text-zinc-400 hover:text-zinc-100 cursor-pointer"
                    >
                      +{formatCompact(delta)}
                    </button>
                  ))}
                  <span className="ml-auto text-[11px] font-mono text-zinc-500 tabular-nums">
                    {formatMoney(formYoutubeEarnings, currency)}
                  </span>
                </div>
              </div>
            </div>

            {/* TikTok */}
            <div className="rounded-xl bg-[#09090b] border border-zinc-800/90 p-3.5 space-y-3 relative overflow-hidden">
              <div className="absolute top-0 inset-x-0 h-[2px] bg-cyan-400" />
              <div className="flex items-center justify-between">
                <span className="text-xs font-mono uppercase tracking-wider font-semibold text-cyan-400">
                  TikTok
                </span>
                {safeTtPreviewUrl && (
                  <a
                    href={safeTtPreviewUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-cyan-300"
                  >
                    Abrir
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>

              <div>
                <label htmlFor="tt-url-input" className="block text-[11px] text-zinc-500 mb-1">
                  Enlace del vídeo
                </label>
                <input
                  id="tt-url-input"
                  type="url"
                  value={tiktokUrl}
                  onChange={(e) => setTiktokUrl(e.target.value)}
                  placeholder={NETWORK_META.tiktok.placeholder}
                  className="w-full bg-[#111115] border border-zinc-800 rounded-lg px-2.5 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-cyan-400/60"
                />
              </div>

              <div>
                <label htmlFor="tt-views-input" className="block text-[11px] text-zinc-500 mb-1">
                  Visitas en TikTok
                </label>
                <input
                  id="tt-views-input"
                  type="number"
                  min="0"
                  step="1"
                  value={tiktokViewsInput}
                  onChange={(e) => setTiktokViewsInput(e.target.value)}
                  className="w-full bg-[#111115] border border-zinc-800 rounded-lg px-3 py-2 text-sm font-mono font-semibold text-zinc-100 tabular-nums focus:outline-none focus:border-cyan-400/60"
                />
                <div className="flex items-center gap-1 mt-2">
                  {QUICK_ADD_VIEWS.map((delta) => (
                    <button
                      key={delta}
                      type="button"
                      onClick={() => setTiktokViewsInput(String(tiktokViews + delta))}
                      className="px-1.5 py-1 rounded bg-[#111115] border border-zinc-800 hover:border-cyan-400/40 text-[10px] font-mono text-zinc-400 hover:text-zinc-100 cursor-pointer"
                    >
                      +{formatCompact(delta)}
                    </button>
                  ))}
                  <span className="ml-auto text-[11px] font-mono text-zinc-500 tabular-nums">
                    {formatMoney(formTiktokEarnings, currency)}
                  </span>
                </div>
              </div>
            </div>

            {/* Instagram */}
            <div className="rounded-xl bg-[#09090b] border border-zinc-800/90 p-3.5 space-y-3 relative overflow-hidden">
              <div className="absolute top-0 inset-x-0 h-[2px] bg-pink-500" />
              <div className="flex items-center justify-between">
                <span className="text-xs font-mono uppercase tracking-wider font-semibold text-pink-400">
                  Instagram
                </span>
                {safeIgPreviewUrl && (
                  <a
                    href={safeIgPreviewUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-pink-300"
                  >
                    Abrir
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>

              <div>
                <label htmlFor="ig-url-input" className="block text-[11px] text-zinc-500 mb-1">
                  Enlace del Reel
                </label>
                <input
                  id="ig-url-input"
                  type="url"
                  value={instagramUrl}
                  onChange={(e) => setInstagramUrl(e.target.value)}
                  placeholder={NETWORK_META.instagram.placeholder}
                  className="w-full bg-[#111115] border border-zinc-800 rounded-lg px-2.5 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-pink-500/60"
                />
              </div>

              <div>
                <label htmlFor="ig-views-input" className="block text-[11px] text-zinc-500 mb-1">
                  Visitas en Instagram
                </label>
                <input
                  id="ig-views-input"
                  type="number"
                  min="0"
                  step="1"
                  value={instagramViewsInput}
                  onChange={(e) => setInstagramViewsInput(e.target.value)}
                  className="w-full bg-[#111115] border border-zinc-800 rounded-lg px-3 py-2 text-sm font-mono font-semibold text-zinc-100 tabular-nums focus:outline-none focus:border-pink-500/60"
                />
                <div className="flex items-center gap-1 mt-2">
                  {QUICK_ADD_VIEWS.map((delta) => (
                    <button
                      key={delta}
                      type="button"
                      onClick={() => setInstagramViewsInput(String(instagramViews + delta))}
                      className="px-1.5 py-1 rounded bg-[#111115] border border-zinc-800 hover:border-pink-500/40 text-[10px] font-mono text-zinc-400 hover:text-zinc-100 cursor-pointer"
                    >
                      +{formatCompact(delta)}
                    </button>
                  ))}
                  <span className="ml-auto text-[11px] font-mono text-zinc-500 tabular-nums">
                    {formatMoney(formInstagramEarnings, currency)}
                  </span>
                </div>
              </div>
            </div>

            {/* Facebook */}
            <div className="rounded-xl bg-[#09090b] border border-zinc-800/90 p-3.5 space-y-3 relative overflow-hidden">
              <div className="absolute top-0 inset-x-0 h-[2px] bg-blue-500" />
              <div className="flex items-center justify-between">
                <span className="text-xs font-mono uppercase tracking-wider font-semibold text-blue-400">
                  Facebook
                </span>
                {safeFbPreviewUrl && (
                  <a
                    href={safeFbPreviewUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-blue-300"
                  >
                    Abrir
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>

              <div>
                <label htmlFor="fb-url-input" className="block text-[11px] text-zinc-500 mb-1">
                  Enlace del Reel / Vídeo
                </label>
                <input
                  id="fb-url-input"
                  type="url"
                  value={facebookUrl}
                  onChange={(e) => setFacebookUrl(e.target.value)}
                  placeholder={NETWORK_META.facebook.placeholder}
                  className="w-full bg-[#111115] border border-zinc-800 rounded-lg px-2.5 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-blue-500/60"
                />
              </div>

              <div>
                <label htmlFor="fb-views-input" className="block text-[11px] text-zinc-500 mb-1">
                  Visitas en Facebook
                </label>
                <input
                  id="fb-views-input"
                  type="number"
                  min="0"
                  step="1"
                  value={facebookViewsInput}
                  onChange={(e) => setFacebookViewsInput(e.target.value)}
                  className="w-full bg-[#111115] border border-zinc-800 rounded-lg px-3 py-2 text-sm font-mono font-semibold text-zinc-100 tabular-nums focus:outline-none focus:border-blue-500/60"
                />
                <div className="flex items-center gap-1 mt-2">
                  {QUICK_ADD_VIEWS.map((delta) => (
                    <button
                      key={delta}
                      type="button"
                      onClick={() => setFacebookViewsInput(String(facebookViews + delta))}
                      className="px-1.5 py-1 rounded bg-[#111115] border border-zinc-800 hover:border-blue-500/40 text-[10px] font-mono text-zinc-400 hover:text-zinc-100 cursor-pointer"
                    >
                      +{formatCompact(delta)}
                    </button>
                  ))}
                  <span className="ml-auto text-[11px] font-mono text-zinc-500 tabular-nums">
                    {formatMoney(formFacebookEarnings, currency)}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Live Payout Result & Next Block Progress */}
        <div className="rounded-xl bg-[#09090b] border border-emerald-500/30 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
              <span className="text-zinc-400">
                Total vídeo: <strong className="text-zinc-100">{formatViews(totalFormViews)}</strong> visitas
              </span>
              <span className="text-zinc-700">·</span>
              <span className="text-zinc-400">
                Bloques de {formatViews(perViews)}:{' '}
                <strong className="text-orange-400">{formCompletedBlocks}</strong>
              </span>
              <span className="text-zinc-700">·</span>
              <span className="text-zinc-400">
                Tarifa: {formatMoney(payAmount, currency)} / {formatViews(perViews)}
              </span>
            </div>

            {strictStep && (
              <div className="space-y-1.5 max-w-xl">
                <div className="h-2 w-full rounded-sm bg-zinc-900 border border-zinc-800 overflow-hidden">
                  <div
                    className="h-full bg-orange-500 transition-all duration-300"
                    style={{ width: `${formProgressPct}%` }}
                  />
                </div>
                <p className="text-[11px] font-mono text-zinc-400">
                  Faltan{' '}
                  <span className="text-orange-300 font-semibold">
                    {formatViews(formViewsToNextBlock)} visitas
                  </span>{' '}
                  para cobrar el bloque #{formCompletedBlocks + 1} (
                  +{formatMoney(payAmount, currency)})
                </p>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between lg:justify-end gap-5">
            <div className="text-left lg:text-right">
              <p className="text-[11px] font-mono uppercase tracking-wider text-zinc-500">
                Cobras por este vídeo
              </p>
              <p className="text-3xl font-mono font-bold text-emerald-400 tabular-nums">
                {formatMoney(formEstimatedEarnings, currency)}
              </p>
            </div>

            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-3 rounded-lg bg-orange-500 hover:bg-orange-400 disabled:opacity-50 text-zinc-950 font-semibold text-sm transition-colors cursor-pointer shrink-0"
            >
              {saving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : editingId ? (
                <Save className="w-4 h-4" />
              ) : (
                <Plus className="w-4 h-4" />
              )}
              {editingId ? 'Guardar cambios' : 'Guardar vídeo'}
            </button>
          </div>
        </div>

        {error && (
          <div className="rounded-lg bg-red-500/10 border border-red-500/35 px-3.5 py-2.5 text-xs text-red-300">
            {error}
          </div>
        )}
        {notice && (
          <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/35 px-3.5 py-2.5 text-xs text-emerald-300 flex items-center gap-2">
            <Check className="w-3.5 h-3.5 shrink-0" />
            {notice}
          </div>
        )}
      </form>

      {/* Saved Videos List */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Film className="w-4 h-4 text-orange-400" />
            <h3 className="text-sm font-semibold text-zinc-100">
              Tus vídeos en Ganancias ({payouts.length})
            </h3>
          </div>
          <span className="text-[11px] font-mono text-zinc-500">
            Pulsa la tarifa para cambiar lo que te pagan en 1 clic
          </span>
        </div>

        {payouts.length === 0 ? (
          <div className="bg-[#111115] border border-zinc-800/90 rounded-xl p-8 text-center space-y-2">
            <p className="text-sm font-medium text-zinc-300">
              Todavía no tienes vídeos registrados en Ganancias.
            </p>
            <p className="text-xs text-zinc-500 max-w-md mx-auto">
              Cuando publiques desde la pestaña Publicar aparecerán aquí automáticamente, o pulsa <strong className="text-zinc-300">Importar vídeos de mis cuentas</strong> arriba para traer los que ya subiste.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {payouts.map((p) => {
              const remainder = p.views % p.perViews;
              const pctToNext = Math.min(
                100,
                Math.round((remainder / p.perViews) * 100),
              );
              const isEditingThis = editingId === p.id;
              const isQuickRateOpen = quickRateId === p.id;
              const networkRows: Array<{
                key: NetworkKey;
                url: string | null;
                views: number;
                earnings: number;
              }> = [
                {
                  key: 'youtube',
                  url: getSafeExternalUrl(p.youtubeUrl),
                  views: p.youtubeViews,
                  earnings: p.youtubeEarnings,
                },
                {
                  key: 'tiktok',
                  url: getSafeExternalUrl(p.tiktokUrl),
                  views: p.tiktokViews,
                  earnings: p.tiktokEarnings,
                },
                {
                  key: 'instagram',
                  url: getSafeExternalUrl(p.instagramUrl),
                  views: p.instagramViews,
                  earnings: p.instagramEarnings,
                },
                {
                  key: 'facebook',
                  url: getSafeExternalUrl(p.facebookUrl),
                  views: p.facebookViews,
                  earnings: p.facebookEarnings,
                },
              ];

              return (
                <article
                  key={p.id}
                  className={`bg-[#111115] border rounded-xl p-4 sm:p-5 space-y-4 transition-colors ${
                    isEditingThis
                      ? 'border-orange-500/70'
                      : 'border-zinc-800/90 hover:border-zinc-700'
                  }`}
                >
                  {/* Top Row: Title + Quick Rate Button + Big Earnings */}
                  <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="text-base font-semibold text-zinc-50 break-words">
                          {p.clipTitle}
                        </h4>
                        <button
                          type="button"
                          onClick={() => handleOpenQuickRate(p)}
                          title="Cambiar cuánto te pagan por este vídeo"
                          className={`inline-flex items-center gap-1.5 text-[11px] font-mono px-2.5 py-1 rounded border transition-colors cursor-pointer ${
                            isQuickRateOpen
                              ? 'bg-orange-500 text-zinc-950 border-orange-400 font-semibold'
                              : 'bg-zinc-900 border-zinc-700 hover:border-orange-500/60 text-zinc-200'
                          }`}
                        >
                          <Coins className="w-3 h-3" />
                          {formatMoney(p.payAmount, p.currency)} / {formatViews(p.perViews)} vis.
                        </button>
                        <span
                          className={`text-[11px] font-mono px-2 py-0.5 rounded border ${
                            p.strictStep
                              ? 'bg-orange-500/10 border-orange-500/30 text-orange-300'
                              : 'bg-zinc-900 border-zinc-800 text-zinc-400'
                          }`}
                        >
                          {p.strictStep ? 'Bloques completos' : 'Proporcional'}
                        </span>
                      </div>
                      {p.notes && (
                        <p className="text-xs text-zinc-400 leading-relaxed">
                          {p.notes}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center justify-between md:justify-end gap-4 shrink-0">
                      <div className="text-left md:text-right">
                        <p className="text-2xl font-mono font-bold text-emerald-400 tabular-nums">
                          {formatMoney(p.estimatedEarnings, p.currency)}
                        </p>
                        <p className="text-[11px] font-mono text-zinc-400 tabular-nums">
                          {formatViews(p.views)} visitas · {p.completedBlocks}{' '}
                          {p.completedBlocks === 1 ? 'bloque' : 'bloques'}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleStartEdit(p)}
                          title="Editar vídeo completo"
                          className="p-2 rounded-lg border border-zinc-800 bg-[#09090b] hover:border-orange-500/50 hover:text-orange-300 text-zinc-400 transition-colors cursor-pointer"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(p.id)}
                          disabled={deletingId === p.id}
                          title="Eliminar vídeo"
                          className="p-2 rounded-lg border border-zinc-800 bg-[#09090b] hover:border-red-500/50 hover:text-red-400 text-zinc-400 transition-colors cursor-pointer disabled:opacity-40"
                        >
                          {deletingId === p.id ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <Trash2 className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Inline Quick Rate Editor (just type what you get paid!) */}
                  {isQuickRateOpen && (
                    <div className="rounded-lg bg-[#09090b] border border-orange-500/40 p-3 flex flex-wrap items-end gap-2.5">
                      <div>
                        <label className="block text-[10px] font-mono uppercase text-zinc-400 mb-1">
                          Me pagan
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          value={quickPayInput}
                          onChange={(e) => setQuickPayInput(e.target.value)}
                          className="w-24 bg-[#111115] border border-zinc-700 rounded-md px-2.5 py-1.5 text-xs font-mono text-zinc-100 tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-mono uppercase text-zinc-400 mb-1">
                          Moneda
                        </label>
                        <select
                          value={quickCurrency}
                          onChange={(e) =>
                            setQuickCurrency(e.target.value as PayoutCurrency)
                          }
                          className="bg-[#111115] border border-zinc-700 rounded-md px-2 py-1.5 text-xs font-mono text-zinc-100"
                        >
                          <option value="EUR">EUR (€)</option>
                          <option value="USD">USD ($)</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] font-mono uppercase text-zinc-400 mb-1">
                          Cada cuántas vis.
                        </label>
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            min="1"
                            step="1"
                            value={quickPerInput}
                            onChange={(e) => setQuickPerInput(e.target.value)}
                            className="w-24 bg-[#111115] border border-zinc-700 rounded-md px-2.5 py-1.5 text-xs font-mono text-zinc-100 tabular-nums"
                          />
                          <button
                            type="button"
                            onClick={() => setQuickPerInput('500')}
                            className={`px-2 py-1.5 rounded-md border text-[11px] font-mono cursor-pointer ${
                              quickPerInput === '500'
                                ? 'bg-orange-500 text-zinc-950 border-orange-400 font-semibold'
                                : 'bg-[#111115] border-zinc-700 text-zinc-300'
                            }`}
                          >
                            500
                          </button>
                          <button
                            type="button"
                            onClick={() => setQuickPerInput('1000')}
                            className={`px-2 py-1.5 rounded-md border text-[11px] font-mono cursor-pointer ${
                              quickPerInput === '1000'
                                ? 'bg-orange-500 text-zinc-950 border-orange-400 font-semibold'
                                : 'bg-[#111115] border-zinc-700 text-zinc-300'
                            }`}
                          >
                            1.000
                          </button>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setQuickStrict((s) => !s)}
                        className={`px-2.5 py-1.5 rounded-md border text-[11px] font-mono cursor-pointer ${
                          quickStrict
                            ? 'bg-orange-500/15 border-orange-500/50 text-orange-300'
                            : 'bg-[#111115] border-zinc-700 text-zinc-400'
                        }`}
                      >
                        {quickStrict ? 'Bloques completos' : 'Proporcional'}
                      </button>
                      <button
                        type="button"
                        disabled={savingQuickRate}
                        onClick={() => void handleSaveQuickRate(p.id)}
                        className="ml-auto inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-orange-500 hover:bg-orange-400 text-zinc-950 font-semibold text-xs cursor-pointer disabled:opacity-50"
                      >
                        {savingQuickRate ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Check className="w-3.5 h-3.5" />
                        )}
                        Guardar tarifa
                      </button>
                    </div>
                  )}

                  {/* Next Block Progress Bar */}
                  {p.strictStep && (
                    <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3">
                      <div className="h-1.5 flex-1 rounded-sm bg-[#09090b] border border-zinc-800/90 overflow-hidden">
                        <div
                          className="h-full bg-orange-500/90"
                          style={{ width: `${pctToNext}%` }}
                        />
                      </div>
                      <span className="text-[11px] font-mono text-zinc-400 shrink-0 tabular-nums">
                        Faltan{' '}
                        <span className="text-orange-300">
                          {formatViews(p.viewsToNextBlock)}
                        </span>{' '}
                        vis. para el bloque #{p.completedBlocks + 1}
                      </span>
                    </div>
                  )}

                  {/* Per-Network Links & View Counters (4 networks) */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2.5">
                    {networkRows.map((net) => {
                      const meta = NETWORK_META[net.key];
                      const bumpKey = `${p.id}-${net.key}`;
                      return (
                        <div
                          key={net.key}
                          className="rounded-lg bg-[#09090b] border border-zinc-800/80 px-3 py-2.5 flex flex-col justify-between gap-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className="w-2 h-2 rounded-xs shrink-0"
                                style={{ backgroundColor: meta.color }}
                              />
                              <span className={`text-xs font-semibold ${meta.textClass}`}>
                                {meta.label}
                              </span>
                            </div>

                            <div className="flex items-center gap-1.5">
                              {net.key === 'youtube' && net.url && (
                                <button
                                  type="button"
                                  onClick={() => handleRefreshRowYoutube(p)}
                                  disabled={refreshingRowId === p.id}
                                  title="Actualizar visitas desde YouTube"
                                  className="p-1 rounded border border-zinc-800 hover:border-red-500/40 text-zinc-400 hover:text-red-300 cursor-pointer disabled:opacity-40"
                                >
                                  {refreshingRowId === p.id ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <RefreshCw className="w-3 h-3" />
                                  )}
                                </button>
                              )}
                              {net.url ? (
                                <a
                                  href={net.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-300 hover:text-white bg-zinc-900 border border-zinc-700/80 px-2 py-0.5 rounded transition-colors"
                                >
                                  <Link2 className="w-3 h-3" />
                                  Ver
                                  <ExternalLink className="w-2.5 h-2.5" />
                                </a>
                              ) : (
                                <span className="text-[11px] text-zinc-600 font-mono">
                                  Sin enlace
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center justify-between gap-2">
                            <div>
                              <span className="text-sm font-mono font-semibold text-zinc-100 tabular-nums">
                                {formatViews(net.views)}
                              </span>
                              <span className="text-[11px] text-zinc-500 ml-1">
                                vis.
                              </span>
                            </div>

                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={bumpingRowKey === bumpKey}
                                onClick={() =>
                                  handleQuickBumpRowNetwork(p, net.key, 500)
                                }
                                className="px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-[10px] font-mono text-zinc-400 hover:text-zinc-100 cursor-pointer disabled:opacity-40"
                              >
                                +500
                              </button>
                              <button
                                type="button"
                                disabled={bumpingRowKey === bumpKey}
                                onClick={() =>
                                  handleQuickBumpRowNetwork(p, net.key, 1000)
                                }
                                className="px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-[10px] font-mono text-zinc-400 hover:text-zinc-100 cursor-pointer disabled:opacity-40"
                              >
                                +1K
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

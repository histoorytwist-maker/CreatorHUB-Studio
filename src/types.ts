export type SocialProvider = 'youtube' | 'tiktok' | 'instagram';

export type VideoSourcePlatform = 'youtube' | 'twitch' | 'kick' | 'upload';

export type ScriptFormatTone =
  | 'short_60s'
  | 'long_video'
  | 'educational_history'
  | 'dynamic';

export type ScriptStatus = 'in_review' | 'approved' | 'published' | 'discarded';

export type VideoAspectRatio = '9:16' | '1:1' | '16:9';

export type VideoVisibility = 'public' | 'unlisted' | 'private';

export interface WorkspaceDTO {
  id: number;
  name: string;
  createdAt: string;
  updatedAt: string;
  counts?: {
    connectedAccounts: number;
    inReviewScripts: number;
    approvedScripts: number;
    publications: number;
  };
}

export interface ConnectedAccountDTO {
  id: number;
  workspaceId: number;
  provider: SocialProvider;
  externalAccountId: string;
  accountName: string;
  accountHandle: string | null;
  avatarUrl: string | null;
  connectedAt: string;
  tokenExpiresAt: string | null;
  scopes: string | null;
}

export interface ProviderConfigStatus {
  youtube: boolean;
  tiktok: boolean;
  instagram: boolean;
  zernio?: boolean;
  tiktokMode?: 'sandbox' | 'production' | 'unknown' | 'unconfigured';
  tiktokKeyPrefix?: string | null;
  tiktokKeyMasked?: string | null;
  tiktokHasCustomRedirect?: boolean;
  instagramAppIdMasked?: string | null;
  callbacks: {
    youtube: string;
    tiktok: string;
    instagram: string;
  };
}

export interface ZernioAccountDTO {
  accountId: string;
  provider: SocialProvider;
  accountName: string;
  accountHandle: string | null;
  avatarUrl: string | null;
  isActive: boolean;
}

export interface ScriptDTO {
  id: number;
  workspaceId: number;
  sourcePlatform: VideoSourcePlatform;
  sourceUrl: string;
  sourceVideoId: string;
  sourceTitle: string;
  sourceAuthor: string | null;
  sourceThumbnail: string | null;
  formatTone: ScriptFormatTone;
  durationSeconds: number;
  status: ScriptStatus;
  viralScore: number;
  viralScoreReason: string | null;
  viralTitle: string;
  hook: string;
  body: string;
  cta: string;
  description: string;
  hashtags: string;
  songUrl: string | null;
  songTitle: string | null;
  songThumbnail: string | null;
  songSegmentLabel: string | null;
  songStartSec: number | null;
  songSyncNotes: string | null;
  clipStartSec: number | null;
  clipEndSec: number | null;
  clipSubtitleBlocks: SubtitleBlock[];
  hasClipVideo: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PlatformPublishResult {
  provider: SocialProvider;
  status: 'published' | 'scheduled' | 'failed';
  message: string;
  externalId?: string;
  externalUrl?: string;
}

export interface PublicationDTO {
  id: number;
  workspaceId: number;
  scriptId: number | null;
  title: string;
  description: string;
  hashtags: string;
  videoFilename: string;
  videoMimeType: string;
  videoSizeBytes: number;
  aspectRatio: VideoAspectRatio;
  visibility: VideoVisibility;
  scheduledAt: string | null;
  scheduledByPlatform?: Partial<Record<SocialProvider, string>>;
  targetPlatforms: SocialProvider[];
  results: PlatformPublishResult[];
  status: 'published' | 'scheduled' | 'partial' | 'failed';
  createdAt: string;
}

export interface PeakPostSample {
  title: string;
  publishedAt: string;
  localHour: number;
  metricValue: number;
  metricLabel: string;
  url?: string;
}

export interface AccountBestTimeDTO {
  provider: SocialProvider;
  connected: boolean;
  accountName: string | null;
  accountHandle: string | null;
  analyzedPosts: number;
  bestHour: number | null; // 0-23 in user's local timezone
  bestHourLabel: string | null; // e.g. "19:00"
  suggestedIso: string | null; // next occurrence ISO string
  topPost: PeakPostSample | null;
  hourlyBreakdown: Array<{
    hour: number;
    label: string;
    avgMetric: number;
    postCount: number;
  }>;
  note: string;
}

export type PayoutCurrency = 'EUR' | 'USD';

export interface ClipPayoutDTO {
  id: number;
  workspaceId: number;
  scriptId: number | null;
  clipTitle: string;
  platform: SocialProvider | 'all';
  views: number;
  payAmount: number;
  perViews: number;
  strictStep: boolean;
  currency: PayoutCurrency;
  youtubeUrl: string | null;
  youtubeViews: number;
  tiktokUrl: string | null;
  tiktokViews: number;
  instagramUrl: string | null;
  instagramViews: number;
  facebookUrl: string | null;
  facebookViews: number;
  notes: string | null;
  completedBlocks: number;
  viewsToNextBlock: number;
  youtubeEarnings: number;
  tiktokEarnings: number;
  instagramEarnings: number;
  facebookEarnings: number;
  estimatedEarnings: number;
  createdAt: string;
  updatedAt: string;
}

export type SubtitleStyleId =
  | 'none'
  | 'hormozi_cyan'
  | 'neon_green'
  | 'christmas_dynamic'
  | 'podcast_studio'
  | 'podcast_highlight'
  | 'podcast_editorial'
  | 'lyrics_karaoke'
  | 'lyrics_apple'
  | 'lyrics_gold';

export type ChristmasEmojiKey =
  | 'snowflake'
  | 'santa'
  | 'star'
  | 'heart'
  | 'tree'
  | 'gift';

export interface SubtitleWord {
  word: string;
  startSec: number;
  endSec: number;
}

export interface SubtitleBlock {
  id: string;
  startSec: number;
  endSec: number;
  words: SubtitleWord[];
  emoji: ChristmasEmojiKey;
}

export interface SubtitleTranscriptionResult {
  durationSec: number;
  width: number;
  height: number;
  words: SubtitleWord[];
  blocks: SubtitleBlock[];
}

export interface McpTokenDTO {
  id: number;
  label: string;
  tokenPrefix: string;
  lastUsedAt: string | null;
  createdAt: string;
}

export interface McpOAuthSessionDTO {
  id: number;
  clientId: string;
  clientName: string;
  scope: string;
  lastUsedAt: string | null;
  expiresAt: string;
  createdAt: string;
}

export interface PasskeyDTO {
  id: number;
  deviceName: string;
  deviceType: string;
  backedUp: boolean;
  rpId: string;
  lastUsedAt: string | null;
  createdAt: string;
}

export interface AppSessionUserDTO {
  id: number;
  uid: string;
  email: string;
  displayName: string | null;
  photoUrl: string | null;
  authMethod: 'passkey' | 'gmail_code' | 'google';
  passkeyCount: number;
}

export type ChannelBadgePlatform =
  | 'youtube'
  | 'twitch'
  | 'kick'
  | 'tiktok'
  | 'instagram'
  | 'facebook';

export interface ChannelBadge {
  id: string;
  platform: ChannelBadgePlatform;
  handle: string;
}


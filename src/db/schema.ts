import { relations } from 'drizzle-orm';
import {
  customType,
  doublePrecision,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return 'bytea';
  },
  toDriver(val: Buffer) {
    return val;
  },
  fromDriver(val: unknown) {
    return Buffer.isBuffer(val) ? val : Buffer.from(val as Uint8Array);
  },
});

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name'),
  photoUrl: text('photo_url'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const workspaces = pgTable('workspaces', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const connectedAccounts = pgTable(
  'connected_accounts',
  {
    id: serial('id').primaryKey(),
    workspaceId: integer('workspace_id')
      .references(() => workspaces.id, { onDelete: 'cascade' })
      .notNull(),
    provider: text('provider').notNull(), // 'youtube' | 'tiktok' | 'instagram'
    externalAccountId: text('external_account_id').notNull(),
    accountName: text('account_name').notNull(),
    accountHandle: text('account_handle'),
    avatarUrl: text('avatar_url'),
    accessToken: text('access_token').notNull(),
    refreshToken: text('refresh_token'),
    tokenExpiresAt: timestamp('token_expires_at'),
    scopes: text('scopes'),
    connectedAt: timestamp('connected_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('connected_accounts_workspace_provider_idx').on(
      table.workspaceId,
      table.provider,
    ),
  ],
);

export const scripts = pgTable('scripts', {
  id: serial('id').primaryKey(),
  workspaceId: integer('workspace_id')
    .references(() => workspaces.id, { onDelete: 'cascade' })
    .notNull(),
  sourcePlatform: text('source_platform').notNull().default('youtube'), // 'youtube' | 'twitch' | 'kick'
  sourceUrl: text('source_url').notNull(),
  sourceVideoId: text('source_video_id').notNull(),
  sourceTitle: text('source_title').notNull(),
  sourceAuthor: text('source_author'),
  sourceThumbnail: text('source_thumbnail'),
  formatTone: text('format_tone').notNull(), // 'short_60s' | 'long_video' | 'educational_history' | 'dynamic'
  durationSeconds: integer('duration_seconds').notNull().default(60),
  status: text('status').notNull().default('in_review'), // 'in_review' | 'approved' | 'published' | 'discarded'
  viralScore: integer('viral_score').notNull().default(75), // 1..100
  viralScoreReason: text('viral_score_reason'),
  viralTitle: text('viral_title').notNull(),
  hook: text('hook').notNull(),
  body: text('body').notNull(),
  cta: text('cta').notNull(),
  description: text('description').notNull(),
  hashtags: text('hashtags').notNull(),
  songUrl: text('song_url'),
  songTitle: text('song_title'),
  songThumbnail: text('song_thumbnail'),
  songSegmentLabel: text('song_segment_label'),
  songStartSec: integer('song_start_sec'),
  songSyncNotes: text('song_sync_notes'),
  clipStartSec: integer('clip_start_sec'),
  clipEndSec: integer('clip_end_sec'),
  clipSubtitleBlocksJson: text('clip_subtitle_blocks_json'),
  clipVideoKey: text('clip_video_key'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const clipVideoBlobs = pgTable('clip_video_blobs', {
  clipKey: text('clip_key').primaryKey(),
  workspaceId: integer('workspace_id')
    .references(() => workspaces.id, { onDelete: 'cascade' })
    .notNull(),
  data: bytea('data').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const publications = pgTable('publications', {
  id: serial('id').primaryKey(),
  workspaceId: integer('workspace_id')
    .references(() => workspaces.id, { onDelete: 'cascade' })
    .notNull(),
  scriptId: integer('script_id').references(() => scripts.id, {
    onDelete: 'set null',
  }),
  title: text('title').notNull(),
  description: text('description').notNull(),
  hashtags: text('hashtags').notNull(),
  videoFilename: text('video_filename').notNull(),
  videoMimeType: text('video_mime_type').notNull(),
  videoSizeBytes: integer('video_size_bytes').notNull(),
  aspectRatio: text('aspect_ratio').notNull(), // '9:16' | '16:9'
  visibility: text('visibility').notNull(), // 'public' | 'unlisted' | 'private'
  scheduledAt: timestamp('scheduled_at'),
  scheduledByPlatformJson: text('scheduled_by_platform_json'),
  targetPlatforms: text('target_platforms').notNull(), // JSON array of providers
  resultsJson: text('results_json').notNull(), // JSON map of per-platform outcome
  status: text('status').notNull(), // 'published' | 'scheduled' | 'partial' | 'failed'
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const clipPayouts = pgTable('clip_payouts', {
  id: serial('id').primaryKey(),
  workspaceId: integer('workspace_id')
    .references(() => workspaces.id, { onDelete: 'cascade' })
    .notNull(),
  scriptId: integer('script_id').references(() => scripts.id, {
    onDelete: 'set null',
  }),
  clipTitle: text('clip_title').notNull(),
  platform: text('platform').notNull().default('all'), // 'youtube' | 'tiktok' | 'instagram' | 'all'
  views: integer('views').notNull(),
  payAmount: doublePrecision('pay_amount').notNull(),
  perViews: integer('per_views').notNull(),
  strictStep: integer('strict_step').notNull().default(1), // 1 = solo bloques completos (floor), 0 = proporcional
  currency: text('currency').notNull().default('EUR'), // 'EUR' | 'USD'
  youtubeUrl: text('youtube_url'),
  youtubeViews: integer('youtube_views').notNull().default(0),
  tiktokUrl: text('tiktok_url'),
  tiktokViews: integer('tiktok_views').notNull().default(0),
  instagramUrl: text('instagram_url'),
  instagramViews: integer('instagram_views').notNull().default(0),
  facebookUrl: text('facebook_url'),
  facebookViews: integer('facebook_views').notNull().default(0),
  notes: text('notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const mcpTokens = pgTable('mcp_tokens', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  label: text('label').notNull(),
  tokenPrefix: text('token_prefix').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  lastUsedAt: timestamp('last_used_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const emailOtpCodes = pgTable('email_otp_codes', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  email: text('email').notNull(),
  codeSalt: text('code_salt').notNull(),
  codeHash: text('code_hash').notNull(),
  attempts: integer('attempts').notNull().default(0),
  expiresAt: timestamp('expires_at').notNull(),
  consumedAt: timestamp('consumed_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const otpVerifiedSessions = pgTable('otp_verified_sessions', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: timestamp('expires_at').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const oauthStates = pgTable('oauth_states', {
  id: serial('id').primaryKey(),
  state: text('state').notNull().unique(),
  nonceHash: text('nonce_hash').notNull(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  workspaceId: integer('workspace_id')
    .references(() => workspaces.id, { onDelete: 'cascade' })
    .notNull(),
  provider: text('provider').notNull(),
  codeVerifier: text('code_verifier'),
  expiresAt: timestamp('expires_at').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const mcpOAuthClients = pgTable('mcp_oauth_clients', {
  id: serial('id').primaryKey(),
  clientId: text('client_id').notNull().unique(),
  clientSecretHash: text('client_secret_hash'),
  clientName: text('client_name').notNull(),
  redirectUrisJson: text('redirect_uris_json').notNull(),
  tokenEndpointAuthMethod: text('token_endpoint_auth_method')
    .notNull()
    .default('none'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const mcpOAuthCodes = pgTable('mcp_oauth_codes', {
  id: serial('id').primaryKey(),
  codeHash: text('code_hash').notNull().unique(),
  clientId: text('client_id').notNull(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  redirectUri: text('redirect_uri').notNull(),
  codeChallenge: text('code_challenge').notNull(),
  codeChallengeMethod: text('code_challenge_method').notNull().default('S256'),
  scope: text('scope').notNull().default('mcp:tools'),
  resource: text('resource'),
  expiresAt: timestamp('expires_at').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const mcpOAuthTokens = pgTable('mcp_oauth_tokens', {
  id: serial('id').primaryKey(),
  clientId: text('client_id').notNull(),
  clientName: text('client_name').notNull(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  accessTokenHash: text('access_token_hash').notNull().unique(),
  refreshTokenHash: text('refresh_token_hash').notNull().unique(),
  scope: text('scope').notNull().default('mcp:tools'),
  resource: text('resource'),
  expiresAt: timestamp('expires_at').notNull(),
  refreshExpiresAt: timestamp('refresh_expires_at').notNull(),
  lastUsedAt: timestamp('last_used_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const appSessions = pgTable('app_sessions', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  authMethod: text('auth_method').notNull().default('gmail_code'), // 'passkey' | 'gmail_code' | 'google'
  deviceLabel: text('device_label'),
  lastUsedAt: timestamp('last_used_at'),
  expiresAt: timestamp('expires_at').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const userPasskeys = pgTable('user_passkeys', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  credentialId: text('credential_id').notNull().unique(),
  publicKeyBase64: text('public_key_base64').notNull(),
  counter: integer('counter').notNull().default(0),
  deviceType: text('device_type').notNull().default('singleDevice'),
  backedUp: integer('backed_up').notNull().default(0),
  transportsJson: text('transports_json'),
  rpId: text('rp_id').notNull(),
  deviceName: text('device_name').notNull(),
  lastUsedAt: timestamp('last_used_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const webauthnChallenges = pgTable('webauthn_challenges', {
  id: serial('id').primaryKey(),
  challengeId: text('challenge_id').notNull().unique(),
  challenge: text('challenge').notNull(),
  purpose: text('purpose').notNull(), // 'register' | 'authenticate'
  userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }),
  rpId: text('rp_id').notNull(),
  origin: text('origin').notNull(),
  expiresAt: timestamp('expires_at').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const passwordlessEmailCodes = pgTable('passwordless_email_codes', {
  id: serial('id').primaryKey(),
  email: text('email').notNull(),
  codeSalt: text('code_salt').notNull(),
  codeHash: text('code_hash').notNull(),
  magicTokenHash: text('magic_token_hash').notNull().unique(),
  attempts: integer('attempts').notNull().default(0),
  expiresAt: timestamp('expires_at').notNull(),
  consumedAt: timestamp('consumed_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const usersRelations = relations(users, ({ many }) => ({
  workspaces: many(workspaces),
  mcpTokens: many(mcpTokens),
  emailOtpCodes: many(emailOtpCodes),
  otpVerifiedSessions: many(otpVerifiedSessions),
  appSessions: many(appSessions),
  userPasskeys: many(userPasskeys),
}));

export const workspacesRelations = relations(workspaces, ({ one, many }) => ({
  owner: one(users, {
    fields: [workspaces.userId],
    references: [users.id],
  }),
  connectedAccounts: many(connectedAccounts),
  scripts: many(scripts),
  publications: many(publications),
  clipPayouts: many(clipPayouts),
}));

export const connectedAccountsRelations = relations(
  connectedAccounts,
  ({ one }) => ({
    workspace: one(workspaces, {
      fields: [connectedAccounts.workspaceId],
      references: [workspaces.id],
    }),
  }),
);

export const scriptsRelations = relations(scripts, ({ one, many }) => ({
  workspace: one(workspaces, {
    fields: [scripts.workspaceId],
    references: [workspaces.id],
  }),
  publications: many(publications),
}));

export const publicationsRelations = relations(publications, ({ one }) => ({
  workspace: one(workspaces, {
    fields: [publications.workspaceId],
    references: [workspaces.id],
  }),
  script: one(scripts, {
    fields: [publications.scriptId],
    references: [scripts.id],
  }),
}));

export const clipPayoutsRelations = relations(clipPayouts, ({ one }) => ({
  workspace: one(workspaces, {
    fields: [clipPayouts.workspaceId],
    references: [workspaces.id],
  }),
  script: one(scripts, {
    fields: [clipPayouts.scriptId],
    references: [scripts.id],
  }),
}));

export const mcpTokensRelations = relations(mcpTokens, ({ one }) => ({
  user: one(users, {
    fields: [mcpTokens.userId],
    references: [users.id],
  }),
}));

export const emailOtpCodesRelations = relations(emailOtpCodes, ({ one }) => ({
  user: one(users, {
    fields: [emailOtpCodes.userId],
    references: [users.id],
  }),
}));

export const otpVerifiedSessionsRelations = relations(
  otpVerifiedSessions,
  ({ one }) => ({
    user: one(users, {
      fields: [otpVerifiedSessions.userId],
      references: [users.id],
    }),
  }),
);

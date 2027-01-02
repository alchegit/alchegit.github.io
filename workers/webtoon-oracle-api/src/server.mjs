import crypto from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, readFile, rename, stat, unlink } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import multer from "multer";
import oracledb from "oracledb";
import {
  STORYHEAVEN_EPISODE_LIMITS,
  STORYHEAVEN_REACTIONS,
  STORYHEAVEN_REVIEW_LIMITS,
  STORYHEAVEN_STORY_LIMITS,
  STORYHEAVEN_NICKNAME_LIMITS,
  createStoryHeavenGuestPreview,
  detectStoryHeavenTextThreat,
  normalizeStoryHeavenNickname,
  parseStoryHeavenAiReview,
  storyHeavenAiReviewMessages,
  storyHeavenRoundSchedule,
  temporaryStoryHeavenNickname,
  validateStoryHeavenEpisode,
  validateStoryHeavenPacket,
  validateStoryHeavenNickname
} from "./storyheaven.mjs";
import {
  STORYHEAVEN_CONTINUATION_POLICY,
  createStoryHeavenSerialService
} from "./serial-service.mjs";
import { createStoryHeavenCoverService } from "./story-cover.mjs";
import { demandService } from "./interactive-demand.mjs";
import { choiceStatsService, loadChoiceCatalog } from "./choice-stats.mjs";
import { hasCommentProfanity, publicCommentBody, createCommentModerationService } from "./comment-moderation.mjs";

const commentModeration = createCommentModerationService({ withConnection, withTransaction, randomId });

await loadDotEnv();

const contentLimits = Object.freeze({
  title: 60,
  story: 3000,
  panelMin: 1,
  panelMax: 20,
  panel: Object.freeze({
    id: 120,
    beat: 180,
    camera: 40,
    line: 80,
    sfx: 16,
    phase: 40,
    note: 180,
    imageKey: 200,
    imageName: 120
  }),
  projectJsonBytes: 1536 * 1024,
  jobRequestBytes: 768 * 1024,
  jobResultBytes: 512 * 1024,
  regionMaskBytes: 256 * 1024,
  errorMessage: 1000,
  uploadMetadata: Object.freeze({
    originalName: 120,
    source: 60,
    note: 500
  })
});

const generationCosts = Object.freeze({
  draft_generation: 3,
  episode_generation: 3,
  panel_generation: 0,
  panel_regenerate: 1
});

const uploadMimeTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
const storyHeavenReportCategories = new Set([
  "plagiarism",
  "rights",
  "impersonation",
  "personal_info",
  "hate_safety",
  "spam",
  "other"
]);

const STORYHEAVEN_COMMENT_LIMITS = Object.freeze({
  min: 2,
  max: 500,
  rootPageSize: 20,
  maxUrls: 1,
  rateLimitPerMinute: 12
});

const config = {
  host: process.env.HOST || "127.0.0.1",
  port: Number(process.env.PORT || 8088),
  publicBaseUrl: trimTrailingSlash(process.env.PUBLIC_BASE_URL || ""),
  allowedOrigins: splitCsv(requiredEnv("ALLOWED_ORIGINS")),
  workerToken: requiredStrongSecret("WEBTOON_WORKER_TOKEN"),
  adminUserId: process.env.ADMIN_USER_ID || "admin",
  adminEmail: normalizeEmail(requiredEnv("ADMIN_GOOGLE_EMAIL")),
  adminDisplayName: process.env.ADMIN_DISPLAY_NAME || "NeoKIM",
  adminOnlyCreation: parseBoolean(process.env.ADMIN_ONLY_CREATION, true),
  supabaseUrl: trimTrailingSlash(requiredEnv("SUPABASE_URL")),
  supabasePublishableKey: requiredEnv("SUPABASE_PUBLISHABLE_KEY"),
  supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY || "",
  securityHashSecret: requiredStrongSecret("SECURITY_HASH_SECRET"),
  securityRetentionDays: clampInt(process.env.SECURITY_RETENTION_DAYS, 7, 90, 30),
  adminPlanFile: process.env.WEBTOON_ADMIN_PLAN_FILE || "",
  oracleUser: requiredEnv("ORACLE_USER"),
  oraclePassword: requiredEnv("ORACLE_PASSWORD"),
  oracleConnectString: requiredEnv("ORACLE_CONNECT_STRING"),
  poolMin: Number(process.env.ORACLE_POOL_MIN || 1),
  poolMax: Number(process.env.ORACLE_POOL_MAX || 4),
  assetDir: path.resolve(process.env.WEBTOON_ASSET_DIR || "./data/assets"),
  tmpDir: path.resolve(process.env.WEBTOON_TMP_DIR || "./data/tmp"),
  maxUploadMb: Number(process.env.MAX_UPLOAD_MB || 12),
  rateLimitWindowMs: clampInt(process.env.RATE_LIMIT_WINDOW_MS, 10_000, 600_000, 60_000),
  rateLimitPerWindow: clampInt(process.env.RATE_LIMIT_PER_WINDOW, 10, 300, 60),
  readRateLimitPerWindow: clampInt(process.env.READ_RATE_LIMIT_PER_WINDOW, 30, 1200, 240),
  profileRateLimitPerWindow: clampInt(process.env.PROFILE_RATE_LIMIT_PER_WINDOW, 10, 300, 30),
  creationRateLimitPerWindow: clampInt(process.env.CREATION_RATE_LIMIT_PER_WINDOW, 1, 30, 10),
  adminRateLimitPerWindow: clampInt(process.env.ADMIN_RATE_LIMIT_PER_WINDOW, 5, 120, 30),
  adminReadRateLimitPerWindow: clampInt(process.env.ADMIN_READ_RATE_LIMIT_PER_WINDOW, 30, 600, 120),
  storyHeavenAiReviewMode: String(process.env.STORYHEAVEN_AI_REVIEW_MODE || "http").trim().toLowerCase(),
  storyHeavenAiReviewUrl: trimTrailingSlash(process.env.STORYHEAVEN_AI_REVIEW_URL || ""),
  storyHeavenAiReviewApiKey: process.env.STORYHEAVEN_AI_REVIEW_API_KEY || "",
  storyHeavenAiReviewModel: process.env.STORYHEAVEN_AI_REVIEW_MODEL || "",
  storyHeavenAiReviewProvider: process.env.STORYHEAVEN_AI_REVIEW_PROVIDER || "openai-compatible",
  storyHeavenAiReviewEstimateMinutes: clampInt(
    process.env.STORYHEAVEN_AI_REVIEW_ESTIMATE_MINUTES,
    1,
    120,
    STORYHEAVEN_REVIEW_LIMITS.estimatedMinutes
  ),
  storyHeavenAiReviewTimeoutMs: clampInt(process.env.STORYHEAVEN_AI_REVIEW_TIMEOUT_MS, 5_000, 120_000, 45_000),
  storyHeavenAiReviewPollMs: clampInt(process.env.STORYHEAVEN_AI_REVIEW_POLL_MS, 2_000, 300_000, 10_000),
  storyHeavenAiReviewMaxAttempts: clampInt(
    process.env.STORYHEAVEN_AI_REVIEW_MAX_ATTEMPTS,
    1,
    10,
    STORYHEAVEN_REVIEW_LIMITS.maxAttempts
  ),
  storyHeavenAiReviewRetryMinutes: clampInt(
    process.env.STORYHEAVEN_AI_REVIEW_RETRY_MINUTES,
    1,
    60,
    STORYHEAVEN_REVIEW_LIMITS.retryMinutes
  ),
  storyHeavenAiReviewWorkerBatchSize: clampInt(
    process.env.STORYHEAVEN_AI_REVIEW_WORKER_BATCH_SIZE,
    1,
    STORYHEAVEN_EPISODE_LIMITS.reviewBatchMax,
    STORYHEAVEN_EPISODE_LIMITS.reviewBatchMax
  ),
  storyHeavenAiReviewLeaseSeconds: clampInt(
    process.env.STORYHEAVEN_AI_REVIEW_LEASE_SECONDS,
    60,
    1800,
    900
  ),
  storyHeavenSerialEngineEnabled: parseBoolean(process.env.STORYHEAVEN_SERIAL_ENGINE_ENABLED, false),
  storyHeavenSerialPollMs: clampInt(process.env.STORYHEAVEN_SERIAL_POLL_MS, 10_000, 600_000, 60_000),
  storyHeavenSerialLeaseSeconds: clampInt(process.env.STORYHEAVEN_SERIAL_LEASE_SECONDS, 60, 1800, 900),
  storyHeavenSerialRetryMinutes: clampInt(process.env.STORYHEAVEN_SERIAL_RETRY_MINUTES, 1, 60, 3),
  storyHeavenSerialMaxAttempts: clampInt(process.env.STORYHEAVEN_SERIAL_MAX_ATTEMPTS, 1, 10, 3)
};

if (!new Set(["disabled", "http", "external-worker"]).has(config.storyHeavenAiReviewMode)) {
  throw new Error("STORYHEAVEN_AI_REVIEW_MODE must be disabled, http, or external-worker.");
}

const storyHeavenInternalReviewEnabled = Boolean(
  config.storyHeavenAiReviewMode === "http" &&
  config.storyHeavenAiReviewUrl && config.storyHeavenAiReviewModel
);
const storyHeavenExternalReviewEnabled = config.storyHeavenAiReviewMode === "external-worker";
const storyHeavenAiReviewConfigured = storyHeavenInternalReviewEnabled || storyHeavenExternalReviewEnabled;

if (!config.allowedOrigins.length) {
  throw new Error("ALLOWED_ORIGINS must contain at least one trusted origin");
}

oracledb.fetchAsString = [
  oracledb.CLOB,
  oracledb.DATE
];
oracledb.outFormat = oracledb.OUT_FORMAT_OBJECT;
const oracleSessionConfigured = new WeakSet();

await mkdir(config.assetDir, { recursive: true });
await mkdir(config.tmpDir, { recursive: true });

const pool = await oracledb.createPool({
  user: config.oracleUser,
  password: config.oraclePassword,
  connectString: config.oracleConnectString,
  poolMin: config.poolMin,
  poolMax: config.poolMax,
  poolIncrement: 1
});

const storyHeavenCoverService = createStoryHeavenCoverService({
  withConnection,
  withTransaction,
  assetDir: config.assetDir
});
const storyHeavenSerialService = createStoryHeavenSerialService({
  withConnection,
  withTransaction,
  clob: (value) => ({ val: String(value ?? ""), type: oracledb.CLOB }),
  clobJson,
  leaseSeconds: config.storyHeavenSerialLeaseSeconds,
  retryMinutes: config.storyHeavenSerialRetryMinutes,
  maxAttempts: config.storyHeavenSerialMaxAttempts
});
let storyHeavenSerialEmergencyPaused = (await storyHeavenSerialService.getSystemState()).paused;
const interactiveCatalog = await readFile(new URL("../play/catalog.json",import.meta.url),"utf8")
  .catch(()=>readFile(new URL("../../../storyheaven/play/catalog.json",import.meta.url),"utf8"))
  .then(JSON.parse).catch(()=>{ console.warn("[storyheaven] interactive publication catalog unavailable");return []; });
const demand = demandService({
  withConnection, withTransaction,
  catalog:interactiveCatalog,
  clob: val => ({val,type:oracledb.CLOB}),
  paused: () => storyHeavenSerialEmergencyPaused || !config.storyHeavenSerialEngineEnabled
});
const choiceBooks = await loadChoiceCatalog(interactiveCatalog,new URL("../play/",import.meta.url))
  .catch(()=>loadChoiceCatalog(interactiveCatalog,new URL("../../../storyheaven/play/",import.meta.url)))
  .catch(()=>{console.warn("[storyheaven] choice catalog unavailable");return new Map()});
const choiceStats = choiceStatsService({
  books:choiceBooks,publishedEpisode:demand.publishedEpisode,withConnection,withTransaction,secret:config.securityHashSecret
});
let storyHeavenSerialPauseRetryTimer = null;

async function processStoryHeavenSerialDue() {
  const processed = await storyHeavenSerialService.processDue();
  try {
    const covers = await storyHeavenCoverService.ensureEligibleCovers();
    return { ...processed, covers };
  } catch (error) {
    console.error("[storyheaven] cover sweep failed", error?.message || error);
    return { ...processed, covers: { generated: [], failed: [], sweepError: "story_cover_sweep_failed" } };
  }
}

const upload = multer({
  dest: config.tmpDir,
  fileFilter(_req, file, callback) {
    if (uploadMimeTypes.has(file.mimetype)) {
      callback(null, true);
      return;
    }
    callback(httpError("unsupported_image_type", 415));
  },
  limits: {
    fileSize: config.maxUploadMb * 1024 * 1024,
    files: 1
  }
});

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", "loopback");
app.set("query parser", "simple");
app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
app.use(cors({
  origin(origin, callback) {
    if (!origin || config.allowedOrigins.includes(origin)) {
      callback(null, true);
      return;
    }
    callback(httpError("origin_not_allowed", 403));
  },
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Authorization", "Content-Type", "X-Webtoon-Worker-Token"],
  credentials: false,
  maxAge: 600,
  optionsSuccessStatus: 204
}));
app.use("/api/storyheaven", express.json({ limit: "512kb" }));
app.use(express.json({ limit: "2mb" }));
app.use("/api/webtoon", createApiRateLimiter({
  name: "webtoon",
  keyPrefix: "webtoon",
  skipMutation: null
}));
app.use("/api/webtoon", (_req, res, next) => {
  res.set("Cache-Control", "no-store, max-age=0");
  next();
});
app.use("/api/storyheaven", createApiRateLimiter({
  name: "storyheaven",
  keyPrefix: "storyheaven",
  skipMutation: isSerialEmergencyPauseRequest
}));
app.use("/api/storyheaven", (_req, res, next) => {
  res.set("Cache-Control", "no-store, max-age=0");
  next();
});
app.use("/api/admin", createApiRateLimiter({
  name: "admin",
  keyPrefix: "admin",
  includeProfileBucket: false
}));
app.use("/api/admin", (_req, res, next) => {
  res.set("Cache-Control", "no-store, max-age=0");
  next();
});
app.use("/assets/webtoon", express.static(config.assetDir, {
  immutable: true,
  maxAge: "30d"
}));

const creationRateLimiter = createRateLimiter({
  name: "creation_user",
  limit: config.creationRateLimitPerWindow,
  windowMs: config.rateLimitWindowMs,
  keyResolver: (req) => `user:${req.user?.id || "unknown"}`
});

const commentRateLimiter = createRateLimiter({
  name: "storyheaven_comment_user",
  limit: STORYHEAVEN_COMMENT_LIMITS.rateLimitPerMinute,
  windowMs: 60_000,
  keyResolver: (req) => `comment:${req.user?.id || "unknown"}`
});

const adminReadRateLimiter = createRateLimiter({
  name: "admin_user_read",
  limit: config.adminReadRateLimitPerWindow,
  windowMs: config.rateLimitWindowMs,
  keyResolver: (req) => `admin-read:${req.user?.id || "unknown"}`
});

const adminMutationRateLimiter = createRateLimiter({
  name: "admin_user_mutation",
  limit: config.adminRateLimitPerWindow,
  windowMs: config.rateLimitWindowMs,
  keyResolver: (req) => `admin-mutation:${req.user?.id || "unknown"}`
});

const assetUploadRateLimiter = createRateLimiter({
  name: "asset_upload_user",
  limit: config.adminRateLimitPerWindow,
  windowMs: config.rateLimitWindowMs,
  keyResolver: (req) => `asset:${req.user?.id || "unknown"}`
});

app.get("/health", async (_req, res, next) => {
  try {
    const result = await withConnection((connection) => connection.execute("select 1 as ok from dual"));
    if (result.rows?.[0]?.OK !== 1) {
      throw new Error("health_check_failed");
    }
    res.set("Cache-Control", "no-store, max-age=0").json({ ok: true });
  } catch (error) {
    next(error);
  }
});

app.get("/api/webtoon/profile", requireUser, async (req, res, next) => {
  try {
    const profile = await ensureUserProfile(req.user, req);
    res.json(withCreationCapability(profile, req.user));
  } catch (error) {
    next(error);
  }
});

const respondDemand = handler => async (req,res,next) => {
  res.set("Cache-Control","private, no-store");
  try { res.json(await handler(req)); } catch (error) { next(error); }
};
let interactivePoll = {at:0,books:[],issue:null};
app.get("/api/storyheaven/operator/interactive/status",requireUser,requireAdminAccount,adminRateLimiter,
  respondDemand(()=>({
    enabled:config.storyHeavenSerialEngineEnabled && storyHeavenExternalReviewEnabled,
    paused:storyHeavenSerialEmergencyPaused,
    secondsSincePoll:interactivePoll.at ? Math.max(0,Math.floor((Date.now()-interactivePoll.at)/1000)) : null,
    issue:interactivePoll.issue,books:interactivePoll.books
  })));
app.get("/api/storyheaven/interactive", optionalUser,
  respondDemand(req=>demand.list(req.user?.id)));
app.get("/api/storyheaven/interactive/publications",
  respondDemand(()=>demand.publications()));
app.get("/api/storyheaven/interactive/:id/episodes/:num",
  respondDemand(req=>demand.publishedEpisode(req.params.id,Number(req.params.num))));
const choicePath="/api/storyheaven/interactive/:id/choices/:version/:episode/:fork/:size";
const choicePoint=({id,version,episode,fork,size})=>({id,version:Number(version),episode:Number(episode),fork,size:Number(size)});
app.get(choicePath,respondDemand(req=>choiceStats.summary(choicePoint(req.params))));
app.post(choicePath,requireUser,requireJsonBody,respondDemand(req=>choiceStats.record(choicePoint(req.params),req.user.id,req.body)));
app.post("/api/storyheaven/interactive/:id", requireUser, requireJsonBody,
  respondDemand(req=>demand.request(req.params.id,req.user.id,req.body)));
app.post("/api/storyheaven/interactive/:id/read", requireUser, requireJsonBody,
  respondDemand(req=>demand.record(req.params.id,req.user.id,req.body)));
app.get("/api/storyheaven/operator/interactive/:id/:base/metrics",requireUser,requireAdminAccount,adminRateLimiter,
  respondDemand(req=>demand.metrics(req.params.id,Number(req.params.base))));
app.get("/api/storyheaven/operator/interactive/:id/:base/choices/:version",requireUser,requireAdminAccount,adminRateLimiter,
  respondDemand(req=>choiceStats.report(req.params.id,Number(req.params.version),Number(req.params.base))));
app.get("/api/storyheaven/operator/interactive",requireUser,requireAdminAccount,adminRateLimiter,
  respondDemand(()=>demand.list(null,true)));
app.post("/api/storyheaven/operator/interactive/:id",requireUser,requireAdminAccount,adminRateLimiter,requireJsonBody,
  respondDemand(req=>demand.manage(req.params.id,req.body)));
app.get("/api/storyheaven/operator/interactive/:id/:base",requireUser,requireAdminAccount,adminRateLimiter,
  respondDemand(req=>req.query.review==="1" ? demand.review(req.params.id,Number(req.params.base)) :
    demand.drafts(req.params.id,Number(req.params.base))));
app.post("/api/storyheaven/worker/interactive/claim",requireWorker,requireJsonBody,
  respondDemand(async req=>{
    interactivePoll={
      at:Date.now(),issue:req.body?.issue==="catalog_unavailable" ? "catalog_unavailable" : null,
      books:Array.isArray(req.body?.books) ? req.body.books.filter(b=>typeof b?.id==="string" && Number.isInteger(b.released))
        .map(({id,released})=>({id,released})) : []
    };
    if(interactivePoll.issue || storyHeavenSerialEmergencyPaused || !config.storyHeavenSerialEngineEnabled)
      return {job:null,parts:[]};
    const job=await demand.claim();
    const previous=job&&job.released>5 ? await demand.previousBatch(job.id,job.released) : null;
    return {job,previous,parts:job?await demand.drafts(job.id,job.released):[]};
  }));
app.post("/api/storyheaven/worker/interactive/finish",requireWorker,requireJsonBody,
  respondDemand(req=>demand.finish(req.body)));
app.post("/api/storyheaven/worker/interactive/heartbeat",requireWorker,requireJsonBody,
  respondDemand(async req=>{
    const result=await demand.heartbeat(req.body);
    interactivePoll.at=Date.now();
    return result;
  }));

app.get("/api/storyheaven/feed", optionalUser, async (req, res, next) => {
  try {
    const stories = await listStoryHeavenFeed({
      userId: req.user?.id || null,
      limit: clampInt(req.query.limit, 1, 40, 24),
      genre: boundedString(req.query.genre || "", "genre", 30)
    });
    res.json({
      schemaVersion: "storyheaven-feed/v1",
      season: "founding",
      rankingPolicy: "reader_likes_only",
      stories
    });
  } catch (error) {
    next(error);
  }
});

app.get("/api/storyheaven/discovery", optionalUser, async (_req, res, next) => {
  try {
    res.json(await getStoryHeavenDiscovery());
  } catch (error) {
    next(error);
  }
});

app.get("/api/storyheaven/rounds/current", optionalUser, async (req, res, next) => {
  try {
    const round = await getCurrentStoryHeavenRound(req.user?.id || null);
    res.json({ round });
  } catch (error) {
    next(error);
  }
});

app.get("/api/storyheaven/profile", requireUser, async (req, res, next) => {
  try {
    const profile = await ensureUserProfile(req.user, req);
    res.json({ profile: withCreationCapability(profile, req.user) });
  } catch (error) {
    next(error);
  }
});

app.get("/api/storyheaven/nicknames/availability", optionalUser, async (req, res, next) => {
  try {
    const result = await storyHeavenNicknameAvailability(
      req.query.value,
      req.user?.id || null,
      isAdminIdentity(req.user)
    );
    res.json(result);
  } catch (error) {
    next(error);
  }
});

app.patch("/api/storyheaven/me/nickname", requireUser, requireJsonBody, async (req, res, next) => {
  try {
    await ensureUserProfile(req.user, req);
    const profile = await updateStoryHeavenNickname(req.user, req.body?.nickname, req);
    res.json({ profile: withCreationCapability(profile, req.user) });
  } catch (error) {
    next(error);
  }
});

app.get("/api/storyheaven/me/stories", requireUser, async (req, res, next) => {
  try {
    await ensureUserProfile(req.user, req);
    res.json({ stories: await listMyStoryHeavenStories(req.user.id) });
  } catch (error) {
    next(error);
  }
});

app.get("/api/storyheaven/me/review-statuses", requireUser, async (req, res, next) => {
  try {
    await ensureUserProfile(req.user, req);
    res.set("Cache-Control", "no-store").json({ reviews: await listMyStoryHeavenReviewStatuses(req.user.id) });
  } catch (error) {
    next(error);
  }
});

app.get("/api/storyheaven/stories/:id", optionalUser, async (req, res, next) => {
  try {
    const story = await getStoryHeavenStory(req.params.id, req.user || null);
    res.json({ story });
  } catch (error) {
    next(error);
  }
});

app.post("/api/storyheaven/stories/:id/view", optionalUser, async (req, res, next) => {
  try {
    const view = await recordStoryHeavenStoryView(req.params.id, req.user || null);
    res.set("Cache-Control", "no-store").json(view);
  } catch (error) {
    next(error);
  }
});

app.get("/api/storyheaven/stories/:id/comments", optionalUser, async (req, res, next) => {
  try {
    res.set("Cache-Control", "no-store").json(await listStoryHeavenComments({
      storyIdValue: req.params.id,
      offsetValue: req.query.offset,
      user: req.user || null
    }));
  } catch (error) {
    next(error);
  }
});

app.post("/api/storyheaven/stories/:id/comments", requireUser, commentRateLimiter, requireJsonBody, async (req, res, next) => {
  try {
    const profile = await ensureUserProfile(req.user, req);
    assertActiveStoryHeavenNickname(profile);
    const result = await createStoryHeavenComment({
      storyIdValue: req.params.id,
      user: req.user,
      body: req.body || {}
    });
    res.status(201).json(result);
  } catch (error) {
    next(error);
  }
});

app.get("/api/storyheaven/stories/:id/episodes", optionalUser, async (req, res, next) => {
  try {
    const episodes = await listStoryHeavenEpisodes(req.params.id, req.user || null);
    res.json({ episodes, limits: STORYHEAVEN_EPISODE_LIMITS });
  } catch (error) {
    next(error);
  }
});

app.get("/api/storyheaven/stories/:id/episodes/:episodeNo", optionalUser, async (req, res, next) => {
  try {
    const episode = await getStoryHeavenEpisode(req.params.id, req.params.episodeNo, req.user || null);
    res.set("Cache-Control", "no-store").json({ episode });
  } catch (error) {
    next(error);
  }
});

app.get("/api/storyheaven/stories/:id/episodes/:episodeNo/comments", optionalUser, async (req, res, next) => {
  try {
    res.set("Cache-Control", "no-store").json(await listStoryHeavenComments({
      storyIdValue: req.params.id,
      episodeNoValue: req.params.episodeNo,
      offsetValue: req.query.offset,
      user: req.user || null
    }));
  } catch (error) {
    next(error);
  }
});

app.post("/api/storyheaven/stories/:id/episodes/:episodeNo/comments", requireUser, commentRateLimiter, requireJsonBody, async (req, res, next) => {
  try {
    const profile = await ensureUserProfile(req.user, req);
    assertActiveStoryHeavenNickname(profile);
    const result = await createStoryHeavenComment({
      storyIdValue: req.params.id,
      episodeNoValue: req.params.episodeNo,
      user: req.user,
      body: req.body || {}
    });
    res.status(201).json(result);
  } catch (error) {
    next(error);
  }
});

app.post("/api/storyheaven/stories/:id/episodes/:episodeNo/view", optionalUser, async (req, res, next) => {
  try {
    const view = await recordStoryHeavenEpisodeView(req.params.id, req.params.episodeNo, req.user || null);
    res.set("Cache-Control", "no-store").json(view);
  } catch (error) {
    next(error);
  }
});

app.delete("/api/storyheaven/comments/:id", requireUser, commentRateLimiter, async (req, res, next) => {
  try { res.json(await commentModeration.remove(req.params.id, req.user.id)); }
  catch (error) { next(error); }
});

app.post("/api/storyheaven/comments/:id/report", requireUser, commentRateLimiter, requireJsonBody, async (req, res, next) => {
  try {
    await ensureUserProfile(req.user, req);
    res.status(202).json(await commentModeration.report(req.params.id, req.user.id, req.body?.reason));
  } catch (error) { next(error); }
});

app.get("/api/storyheaven/operator/comment-reports", requireUser, requireAdminAccount, adminRateLimiter, async (_req, res, next) => {
  try { res.set("Cache-Control", "no-store").json(await commentModeration.listReports()); }
  catch (error) { next(error); }
});

app.post("/api/storyheaven/operator/comment-reports/:id", requireUser, requireAdminAccount, adminRateLimiter, requireJsonBody, async (req, res, next) => {
  try { res.json(await commentModeration.resolve(req.params.id, req.user.id, req.body?.action)); }
  catch (error) { next(error); }
});

app.post("/api/storyheaven/stories", requireUser, creationRateLimiter, requireJsonBody, async (req, res, next) => {
  try {
    const profile = await ensureUserProfile(req.user, req);
    assertActiveStoryHeavenNickname(profile);
    const story = await createStoryHeavenDraft(req.user.id, req.body?.packet || req.body || {});
    res.status(201).json({ story, limits: STORYHEAVEN_STORY_LIMITS });
  } catch (error) {
    next(error);
  }
});

app.post("/api/storyheaven/stories/:id/episodes", requireUser, creationRateLimiter, requireJsonBody, async (req, res, next) => {
  try {
    const profile = await ensureUserProfile(req.user, req);
    assertActiveStoryHeavenNickname(profile);
    const episode = await createStoryHeavenEpisode(req.params.id, req.user.id, req.body?.episode || req.body || {}, req);
    res.status(201).json({ episode, limits: STORYHEAVEN_EPISODE_LIMITS });
  } catch (error) {
    next(error);
  }
});

app.post("/api/storyheaven/stories/:id/episodes/batch-draft", requireUser, creationRateLimiter, requireJsonBody, async (req, res, next) => {
  try {
    const profile = await ensureUserProfile(req.user, req);
    assertActiveStoryHeavenNickname(profile);
    const episodes = await saveStoryHeavenEpisodeDraftBatch(
      req.params.id,
      req.user.id,
      req.body?.episodes || [],
      req
    );
    res.json({ episodes, limits: STORYHEAVEN_EPISODE_LIMITS });
  } catch (error) {
    next(error);
  }
});

app.patch("/api/storyheaven/stories/:id/episodes/:episodeNo/draft", requireUser, creationRateLimiter, requireJsonBody, async (req, res, next) => {
  try {
    await ensureUserProfile(req.user, req);
    const episode = await saveStoryHeavenEpisodeDraft(req.params.id, req.params.episodeNo, req.user.id, req.body?.episode || req.body || {}, req);
    res.json({ episode });
  } catch (error) {
    next(error);
  }
});

app.post("/api/storyheaven/stories/:id/episodes/:episodeNo/submit", requireUser, creationRateLimiter, requireJsonBody, async (req, res, next) => {
  try {
    await ensureUserProfile(req.user, req);
    const episode = await submitStoryHeavenEpisode(req.params.id, req.params.episodeNo, req.user, req.body?.episode || req.body || {}, req);
    res.json({ episode });
  } catch (error) {
    next(error);
  }
});

app.put("/api/storyheaven/stories/:id/reading-progress", requireUser, requireJsonBody, async (req, res, next) => {
  try {
    await ensureUserProfile(req.user, req);
    const progress = await saveStoryHeavenReadingProgress(req.params.id, req.user.id, req.body || {});
    res.json({ progress });
  } catch (error) {
    next(error);
  }
});

app.post("/api/storyheaven/stories/:id/episodes/:episodeNo/reactions", requireUser, creationRateLimiter, requireJsonBody, async (req, res, next) => {
  try {
    await ensureUserProfile(req.user, req);
    const reactions = await setStoryHeavenEpisodeReaction(req.params.id, req.params.episodeNo, req.user.id, req.body || {});
    res.json({ reactions });
  } catch (error) {
    next(error);
  }
});

app.post("/api/storyheaven/stories/:id/episodes/:episodeNo/recommendation", requireUser, creationRateLimiter, requireJsonBody, async (req, res, next) => {
  try {
    await ensureUserProfile(req.user, req);
    const recommendation = await setStoryHeavenEpisodeRecommendation(
      req.params.id,
      req.params.episodeNo,
      req.user,
      req.body || {}
    );
    res.json({ recommendation });
  } catch (error) {
    next(error);
  }
});

app.patch("/api/storyheaven/stories/:id/draft", requireUser, creationRateLimiter, requireJsonBody, async (req, res, next) => {
  try {
    await ensureUserProfile(req.user, req);
    const story = await saveStoryHeavenDraft(req.params.id, req.user.id, req.body?.packet || req.body || {});
    res.json({ story });
  } catch (error) {
    next(error);
  }
});

app.post("/api/storyheaven/stories/:id/submit", requireUser, creationRateLimiter, requireJsonBody, async (req, res, next) => {
  try {
    const profile = await ensureUserProfile(req.user, req);
    assertActiveStoryHeavenNickname(profile);
    const result = await submitStoryHeavenStory(req.params.id, req.user, req.body || {}, req);
    res.json(result);
  } catch (error) {
    next(error);
  }
});

app.get("/api/storyheaven/stories/:id/review-status", requireUser, async (req, res, next) => {
  try {
    await ensureUserProfile(req.user, req);
    res.json({ review: await getStoryHeavenReviewStatus(req.params.id, req.user) });
  } catch (error) {
    next(error);
  }
});

app.post("/api/storyheaven/stories/:id/like", requireUser, requireJsonBody, async (req, res, next) => {
  try {
    await ensureUserProfile(req.user, req);
    const result = await setStoryHeavenLike(req.params.id, req.user.id, true, req);
    res.json(result);
  } catch (error) {
    next(error);
  }
});

app.delete("/api/storyheaven/stories/:id/like", requireUser, async (req, res, next) => {
  try {
    await ensureUserProfile(req.user, req);
    const result = await setStoryHeavenLike(req.params.id, req.user.id, false, req);
    res.json(result);
  } catch (error) {
    next(error);
  }
});

app.post("/api/storyheaven/stories/:id/report", requireUser, creationRateLimiter, requireJsonBody, async (req, res, next) => {
  try {
    await ensureUserProfile(req.user, req);
    res.status(201).json(await createStoryHeavenReport(req.params.id, req.user.id, req.body || {}));
  } catch (error) {
    next(error);
  }
});

app.get("/api/storyheaven/me/notifications", requireUser, async (req, res, next) => {
  try {
    await ensureUserProfile(req.user, req);
    res.json({ notifications: await listStoryHeavenNotifications(req.user.id) });
  } catch (error) {
    next(error);
  }
});

app.post("/api/storyheaven/me/notifications/:id/read", requireUser, requireJsonBody, async (req, res, next) => {
  try {
    await ensureUserProfile(req.user, req);
    res.json(await readStoryHeavenNotification(req.params.id, req.user.id));
  } catch (error) {
    next(error);
  }
});

app.post("/api/storyheaven/reports/:id/appeal", requireUser, creationRateLimiter, requireJsonBody, async (req, res, next) => {
  try {
    await ensureUserProfile(req.user, req);
    res.status(201).json(await createStoryHeavenAppeal(req.params.id, req.user.id, req.body || {}));
  } catch (error) {
    next(error);
  }
});

app.post("/api/storyheaven/operator/stories/:id/endorsement", requireUser, requireAdminAccount, adminRateLimiter, requireJsonBody, async (req, res, next) => {
  try {
    await ensureUserProfile(req.user, req);
    const result = await setStoryHeavenEndorsement(req.params.id, req.body || {}, req.user.id);
    res.json(result);
  } catch (error) {
    next(error);
  }
});

app.get("/api/storyheaven/operator/submissions", requireUser, requireAdminAccount, adminRateLimiter, async (_req, res, next) => {
  try {
    res.json({ submissions: await listStoryHeavenSubmissions() });
  } catch (error) {
    next(error);
  }
});

app.get("/api/storyheaven/operator/episodes", requireUser, requireAdminAccount, adminRateLimiter, async (_req, res, next) => {
  try {
    res.json({ episodes: await listStoryHeavenEpisodeSubmissions() });
  } catch (error) {
    next(error);
  }
});

app.post("/api/storyheaven/operator/episodes/:id/review", requireUser, requireAdminAccount, adminRateLimiter, requireJsonBody, async (req, res, next) => {
  try {
    await ensureUserProfile(req.user, req);
    res.json({ episode: await reviewStoryHeavenEpisodeSubmission(req.params.id, req.user.id, req.body || {}) });
  } catch (error) {
    next(error);
  }
});

app.get("/api/storyheaven/operator/reports", requireUser, requireAdminAccount, adminRateLimiter, async (_req, res, next) => {
  try {
    res.json({ reports: await listStoryHeavenReports() });
  } catch (error) {
    next(error);
  }
});

app.post("/api/storyheaven/operator/reports/:id/resolve", requireUser, requireAdminAccount, adminRateLimiter, requireJsonBody, async (req, res, next) => {
  try {
    await ensureUserProfile(req.user, req);
    res.json(await resolveStoryHeavenReport(req.params.id, req.user.id, req.body || {}));
  } catch (error) {
    next(error);
  }
});

app.post("/api/storyheaven/operator/appeals/:id/resolve", requireUser, requireAdminAccount, adminRateLimiter, requireJsonBody, async (req, res, next) => {
  try {
    await ensureUserProfile(req.user, req);
    res.json(await resolveStoryHeavenAppeal(req.params.id, req.user.id, req.body || {}));
  } catch (error) {
    next(error);
  }
});

app.get("/api/storyheaven/operator/rounds/pending", requireUser, requireAdminAccount, adminRateLimiter, async (_req, res, next) => {
  try {
    res.json({ rounds: await listPendingStoryHeavenRounds() });
  } catch (error) {
    next(error);
  }
});

app.get("/api/storyheaven/operator/rounds/:id/audit", requireUser, requireAdminAccount, adminRateLimiter, async (req, res, next) => {
  try {
    res.json(await getStoryHeavenVoteAudit(req.params.id));
  } catch (error) {
    next(error);
  }
});

app.post("/api/storyheaven/operator/votes/:id/invalidate", requireUser, requireAdminAccount, adminRateLimiter, requireJsonBody, async (req, res, next) => {
  try {
    await ensureUserProfile(req.user, req);
    res.json(await invalidateStoryHeavenVote(req.params.id, req.body || {}, req.user.id));
  } catch (error) {
    next(error);
  }
});

app.post("/api/storyheaven/operator/entries/:id/disqualify", requireUser, requireAdminAccount, adminRateLimiter, requireJsonBody, async (req, res, next) => {
  try {
    await ensureUserProfile(req.user, req);
    res.json(await disqualifyStoryHeavenEntry(req.params.id, req.body || {}, req.user.id));
  } catch (error) {
    next(error);
  }
});

app.post("/api/storyheaven/operator/stories/:id/review", requireUser, requireAdminAccount, adminRateLimiter, requireJsonBody, async (req, res, next) => {
  try {
    await ensureUserProfile(req.user, req);
    const story = await reviewStoryHeavenSubmission(req.params.id, req.user.id, req.body || {});
    res.json({ story });
  } catch (error) {
    next(error);
  }
});

app.post("/api/storyheaven/operator/rounds/:id/finalize", requireUser, requireAdminAccount, adminRateLimiter, requireJsonBody, async (req, res, next) => {
  try {
    await ensureUserProfile(req.user, req);
    const result = await finalizeStoryHeavenRound(req.params.id, req.user.id);
    res.json(result);
  } catch (error) {
    next(error);
  }
});

app.get("/api/storyheaven/operator/serial-engine/schedules", requireUser, requireAdminAccount, adminRateLimiter, async (_req, res, next) => {
  try {
    const [schedules, queue, databasePasswordDays] = await Promise.all([
      storyHeavenSerialService.listSchedules(),
      storyHeavenSerialService.getQueueState(),
      withConnection(async (connection) => {
        const result = await connection.execute("select floor(expiry_date - sysdate) as days_left from user_users");
        return result.rows[0]?.DAYS_LEFT ?? null;
      }).catch(() => null)
    ]);
    res.set("Cache-Control", "no-store").json({
      databasePasswordDays,
      enabled: config.storyHeavenSerialEngineEnabled,
      emergencyPaused: storyHeavenSerialEmergencyPaused,
      pollSeconds: Math.max(1, Math.round(config.storyHeavenSerialPollMs / 1_000)),
      schedules,
      queue
    });
  } catch (error) {
    next(error);
  }
});

app.post("/api/storyheaven/operator/serial-engine/system", requireUser, requireAdminAccount, serialSystemRateLimiter, requireJsonBody, async (req, res, next) => {
  try {
    const action = String(req.body?.action || "").trim();
    if (!["pause", "start", "resume"].includes(action)) throw httpError("serial_system_action_invalid", 400);
    if (action !== "pause" && !config.storyHeavenSerialEngineEnabled) throw httpError("serial_engine_disabled", 409);
    if (action === "pause") {
      storyHeavenSerialEmergencyPaused = true;
      await demand.interrupt().catch(error=>console.warn("[storyheaven] interactive pause",error.code));
      await ensureUserProfile(req.user, req).catch((error) => {
        console.warn("[storyheaven] emergency pause audit profile failed", error?.message || error);
      });
      let system;
      try {
        system = await storyHeavenSerialService.setSystemPaused(true);
        clearSerialPausePersistenceRetry();
      } catch (error) {
        console.error("[storyheaven] emergency pause persistence failed", error);
        system = {
          paused: true,
          persisted: false,
          heldJobs: 0,
          interruptedRunningJobs: 0,
          persistenceWarning: "serial_pause_persistence_retrying"
        };
        scheduleSerialPausePersistenceRetry();
      }
      res.status(202).json({ action, system, resumed: null, processed: null });
      return;
    }
    if (storyHeavenSerialEmergencyPaused && action === "resume") throw httpError("serial_system_paused", 409);
    await ensureUserProfile(req.user, req);
    const system = action === "start"
      ? await storyHeavenSerialService.setSystemPaused(false)
      : null;
    if (action === "start") {
      storyHeavenSerialEmergencyPaused = false;
      clearSerialPausePersistenceRetry();
    }
    const resumed = action === "pause" ? null : await storyHeavenSerialService.resumeInterruptedQueues();
    const processed = action === "pause" ? null : await processStoryHeavenSerialDue();
    res.status(202).json({ action, system, resumed, processed });
  } catch (error) {
    next(error);
  }
});

app.post("/api/storyheaven/operator/serial-engine/schedules", requireUser, requireAdminAccount, adminRateLimiter, requireJsonBody, async (req, res, next) => {
  try {
    await ensureUserProfile(req.user, req);
    const schedule = await storyHeavenSerialService.saveSchedule(req.body || {}, req.user.id);
    res.status(201).json({ schedule });
  } catch (error) {
    next(error);
  }
});

app.patch("/api/storyheaven/operator/serial-engine/schedules/:id", requireUser, requireAdminAccount, adminRateLimiter, requireJsonBody, async (req, res, next) => {
  try {
    await ensureUserProfile(req.user, req);
    const schedule = await storyHeavenSerialService.saveSchedule(req.body || {}, req.user.id, req.params.id);
    res.json({ schedule });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/storyheaven/operator/serial-engine/schedules/:id", requireUser, requireAdminAccount, adminRateLimiter, async (req, res, next) => {
  try {
    await ensureUserProfile(req.user, req);
    res.json(await storyHeavenSerialService.archiveSchedule(req.params.id, req.user.id));
  } catch (error) {
    next(error);
  }
});

app.post("/api/storyheaven/operator/serial-engine/schedules/:id/run", requireUser, requireAdminAccount, adminRateLimiter, requireJsonBody, async (req, res, next) => {
  try {
    if (!config.storyHeavenSerialEngineEnabled) throw httpError("serial_engine_disabled", 409);
    if (storyHeavenSerialEmergencyPaused) throw httpError("serial_system_paused", 409);
    await ensureUserProfile(req.user, req);
    res.status(202).json({ run: await storyHeavenSerialService.runSchedule(req.params.id, req.user.id) });
  } catch (error) {
    next(error);
  }
});

app.post("/api/storyheaven/operator/serial-engine/queue/:id/retry", requireUser, requireAdminAccount, adminRateLimiter, requireJsonBody, async (req, res, next) => {
  try {
    if (!config.storyHeavenSerialEngineEnabled) throw httpError("serial_engine_disabled", 409);
    if (storyHeavenSerialEmergencyPaused) throw httpError("serial_system_paused", 409);
    await ensureUserProfile(req.user, req);
    res.status(202).json(await storyHeavenSerialService.retryQueueGroup(req.params.id, {
      force: req.body?.force === true
    }));
  } catch (error) {
    next(error);
  }
});

app.post("/api/storyheaven/operator/serial-engine/process", requireUser, requireAdminAccount, adminRateLimiter, requireJsonBody, async (_req, res, next) => {
  try {
    if (!config.storyHeavenSerialEngineEnabled) throw httpError("serial_engine_disabled", 409);
    res.json(await processStoryHeavenSerialDue());
  } catch (error) {
    next(error);
  }
});

app.get("/api/storyheaven/operator/serial-engine/stories", requireUser, requireAdminAccount, adminRateLimiter, async (req, res, next) => {
  try {
    const [stories, queue] = await Promise.all([
      storyHeavenSerialService.listManagedStories({
        createdFrom: req.query.createdFrom,
        createdTo: req.query.createdTo
      }),
      storyHeavenSerialService.getQueueState()
    ]);
    const queueByStory = new Map((queue.items || []).filter((item) => item.storyId).map((item) => [item.storyId, item]));
    res.json({
      enabled: config.storyHeavenSerialEngineEnabled,
      stories: stories.map((story) => ({ ...story, queue: queueByStory.get(story.id) || null })),
      queue
    });
  } catch (error) {
    next(error);
  }
});

app.patch("/api/storyheaven/operator/serial-engine/stories/bulk-control", requireUser, requireAdminAccount, adminRateLimiter, requireJsonBody, async (req, res, next) => {
  try {
    await ensureUserProfile(req.user, req);
    const result = await storyHeavenSerialService.updateStoryControls(req.body || {}, req.user.id);
    res.json(result);
  } catch (error) {
    next(error);
  }
});

app.patch("/api/storyheaven/operator/serial-engine/stories/:id/control", requireUser, requireAdminAccount, adminRateLimiter, requireJsonBody, async (req, res, next) => {
  try {
    await ensureUserProfile(req.user, req);
    const story = await storyHeavenSerialService.updateStoryControl(req.params.id, req.body || {}, req.user.id);
    res.json({ story });
  } catch (error) {
    next(error);
  }
});

app.post("/api/storyheaven/operator/serial-engine/stories/:id/episodes/:episodeNo/continue", requireUser, requireAdminAccount, adminRateLimiter, requireJsonBody, async (req, res, next) => {
  try {
    if (!config.storyHeavenSerialEngineEnabled) throw httpError("serial_engine_disabled", 409);
    await ensureUserProfile(req.user, req);
    const continuation = await storyHeavenSerialService.requestContinuation(
      req.params.id,
      req.params.episodeNo,
      {
        requestedBy: req.user.id,
        triggerType: "admin_request",
        batchCount: req.body?.batchCount,
        notes: req.body?.notes
      }
    );
    res.status(202).json({ continuation });
  } catch (error) {
    next(error);
  }
});

app.post("/api/storyheaven/operator/serial-engine/stories/:id/episodes/:episodeNo/rewrite", requireUser, requireAdminAccount, adminRateLimiter, requireJsonBody, async (req, res, next) => {
  try {
    if (!config.storyHeavenSerialEngineEnabled) throw httpError("serial_engine_disabled", 409);
    await ensureUserProfile(req.user, req);
    const run = await storyHeavenSerialService.rewriteEpisode(req.params.id, req.params.episodeNo, req.user.id, req.body || {});
    res.status(202).json({ run });
  } catch (error) {
    next(error);
  }
});

app.post("/api/storyheaven/operator/serial-engine/stories/:id/opening-pilot", requireUser, requireAdminAccount, adminRateLimiter, requireJsonBody, async (req, res, next) => {
  try {
    await ensureUserProfile(req.user, req);
    const pilot = await storyHeavenSerialService.resolveOpeningPilot(req.params.id, req.user.id, req.body || {});
    const published = config.storyHeavenSerialEngineEnabled && !storyHeavenSerialEmergencyPaused
      ? await storyHeavenSerialService.publishReady(3)
      : [];
    res.status(202).json({ pilot, published });
  } catch (error) {
    next(error);
  }
});

app.get("/api/storyheaven/operator/serial-engine/stories/:id", requireUser, requireAdminAccount, adminRateLimiter, async (req, res, next) => {
  try {
    res.json(await storyHeavenSerialService.getStoryState(req.params.id));
  } catch (error) {
    next(error);
  }
});

app.post("/api/storyheaven/operator/serial-engine/stories/:id/plan", requireUser, requireAdminAccount, adminRateLimiter, requireJsonBody, async (req, res, next) => {
  try {
    if (!config.storyHeavenSerialEngineEnabled) throw httpError("serial_engine_disabled", 409);
    await ensureUserProfile(req.user, req);
    res.status(202).json({ run: await storyHeavenSerialService.planStory(req.params.id, req.user.id, req.body || {}) });
  } catch (error) {
    next(error);
  }
});

app.post("/api/storyheaven/operator/serial-engine/stories/:id/episodes", requireUser, requireAdminAccount, adminRateLimiter, requireJsonBody, async (req, res, next) => {
  try {
    if (!config.storyHeavenSerialEngineEnabled) throw httpError("serial_engine_disabled", 409);
    await ensureUserProfile(req.user, req);
    res.status(202).json({ run: await storyHeavenSerialService.queueEpisode(req.params.id, req.user.id, req.body || {}) });
  } catch (error) {
    next(error);
  }
});

app.post("/api/storyheaven/operator/serial-engine/queue/:id/cancel", requireUser, requireAdminAccount, adminRateLimiter, requireJsonBody, async (req, res, next) => {
  try {
    if (!config.storyHeavenSerialEngineEnabled) throw httpError("serial_engine_disabled", 409);
    await ensureUserProfile(req.user, req);
    const result = await storyHeavenSerialService.cancelQueueGroup(req.params.id, req.user.id);
    res.status(202).json(result);
  } catch (error) {
    next(error);
  }
});

app.post("/api/storyheaven/operator/serial-engine/queue/:id/hide", requireUser, requireAdminAccount, adminRateLimiter, requireJsonBody, async (req, res, next) => {
  try {
    if (!config.storyHeavenSerialEngineEnabled) throw httpError("serial_engine_disabled", 409);
    await ensureUserProfile(req.user, req);
    const result = await storyHeavenSerialService.hideQueueHistory(req.params.id, req.user.id);
    res.status(202).json(result);
  } catch (error) {
    next(error);
  }
});

app.get("/api/storyheaven/operator/serial-engine/runs/:id", requireUser, requireAdminAccount, adminRateLimiter, async (req, res, next) => {
  try {
    res.json(await storyHeavenSerialService.getRun(req.params.id));
  } catch (error) {
    next(error);
  }
});

app.post("/api/storyheaven/operator/serial-engine/runs/:id/resolve-quality-hold", requireUser, requireAdminAccount, adminRateLimiter, requireJsonBody, async (req, res, next) => {
  try {
    if (req.body?.action === "rewrite" && !config.storyHeavenSerialEngineEnabled) {
      throw httpError("serial_engine_disabled", 409);
    }
    await ensureUserProfile(req.user, req);
    res.status(202).json(await storyHeavenSerialService.resolveQualityHold(req.params.id, req.user.id, req.body || {}));
  } catch (error) {
    next(error);
  }
});

app.post("/api/storyheaven/operator/serial-engine/runs/resolve-quality-holds", requireUser, requireAdminAccount, adminRateLimiter, requireJsonBody, async (req, res, next) => {
  try {
    if (req.body?.action === "rewrite" && !config.storyHeavenSerialEngineEnabled) {
      throw httpError("serial_engine_disabled", 409);
    }
    await ensureUserProfile(req.user, req);
    res.status(202).json(await storyHeavenSerialService.resolveQualityHolds(
      req.body?.runIds,
      req.user.id,
      req.body || {}
    ));
  } catch (error) {
    next(error);
  }
});

app.post("/api/webtoon/acorns/claim", requireUser, async (req, res, next) => {
  try {
    const result = await claimDailyAcorns(req.user, req);
    res.json(result);
  } catch (error) {
    next(error);
  }
});

app.get("/api/webtoon/projects/public/latest", async (_req, res, next) => {
  try {
    const project = await latestPublicProject();
    res.json({ project });
  } catch (error) {
    next(error);
  }
});

app.get("/api/webtoon/projects/:id", optionalUser, async (req, res, next) => {
  try {
    const project = await getProject(req.params.id);
    if (!project) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    if (!project.isPublic && (!req.user || (!isAdminIdentity(req.user) && project.userId !== req.user.id))) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    res.json({ project });
  } catch (error) {
    next(error);
  }
});

app.post("/api/webtoon/projects/:id/view", optionalUser, async (req, res, next) => {
  try {
    const view = await recordWebtoonProjectView(req.params.id, req.user || null);
    res.set("Cache-Control", "no-store").json(view);
  } catch (error) {
    next(error);
  }
});

app.post("/api/webtoon/projects", requireUser, creationRateLimiter, requireCreatorAccount, requireJsonBody, async (req, res, next) => {
  try {
    const project = await upsertProject({ ...req.body, id: req.body?.id || randomId() }, req.user, req);
    res.status(201).json({ project });
  } catch (error) {
    next(error);
  }
});

app.put("/api/webtoon/projects/:id", requireUser, creationRateLimiter, requireCreatorAccount, requireJsonBody, async (req, res, next) => {
  try {
    const project = await upsertProject({ ...req.body, id: req.params.id }, req.user, req);
    res.json({ project });
  } catch (error) {
    next(error);
  }
});

app.post("/api/webtoon/assets/reference", requireUser, assetUploadRateLimiter, requireCreatorAccount, upload.single("image"), async (req, res, next) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: "image_required" });
      return;
    }
    const asset = await registerUploadedAsset(req, req.user);
    res.status(201).json({ asset });
  } catch (error) {
    next(error);
  } finally {
    if (req.file?.path) {
      unlink(req.file.path).catch(() => {});
    }
  }
});

app.post("/api/webtoon/jobs", requireUser, creationRateLimiter, requireCreatorAccount, requireJsonBody, async (req, res, next) => {
  try {
    const result = await createJob(req.body || {}, req.user, req);
    res.status(201).json(result);
  } catch (error) {
    next(error);
  }
});

app.get(["/api/admin/users", "/api/webtoon/admin/users"], requireUser, requireAdminAccount, adminRateLimiter, async (req, res, next) => {
  try {
    const users = await listUsers({
      search: req.query.search,
      limit: clampInt(req.query.limit, 1, 100, 50)
    });
    res.json({ users });
  } catch (error) {
    next(error);
  }
});

app.patch(["/api/admin/users/:id/acorns", "/api/webtoon/admin/users/:id/acorns"], requireUser, requireAdminAccount, adminRateLimiter, requireJsonBody, async (req, res, next) => {
  try {
    const profile = await setUserAcorns(req.params.id, req.body || {}, req.user, req);
    res.json({ profile });
  } catch (error) {
    next(error);
  }
});

app.patch(["/api/admin/users/:id/status", "/api/webtoon/admin/users/:id/status"], requireUser, requireAdminAccount, adminRateLimiter, requireJsonBody, async (req, res, next) => {
  try {
    const result = await setUserStatus(req.params.id, req.body || {}, req.user, req);
    res.json(result);
  } catch (error) {
    next(error);
  }
});

app.get(["/api/admin/security/events", "/api/webtoon/admin/security/events"], requireUser, requireAdminAccount, adminRateLimiter, async (req, res, next) => {
  try {
    const events = await listSecurityEvents(clampInt(req.query.limit, 1, 100, 40));
    res.json({ events, retentionDays: config.securityRetentionDays, rawIpStored: false });
  } catch (error) {
    next(error);
  }
});

app.get("/api/webtoon/admin/plan", requireUser, requireAdminAccount, adminRateLimiter, async (_req, res, next) => {
  try {
    res.json(await loadAdminPlan());
  } catch (error) {
    next(error);
  }
});

app.get("/api/webtoon/jobs/ready", requireWorker, async (req, res, next) => {
  try {
    const limit = clampInt(req.query.limit, 1, 10, 1);
    const jobs = await readyJobs(limit);
    res.json({ jobs });
  } catch (error) {
    next(error);
  }
});

app.get("/api/webtoon/jobs/:id/status", requireUser, async (req, res, next) => {
  try {
    const result = await getJobStatus(req.params.id, req.user);
    if (!result) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    res.json(result);
  } catch (error) {
    next(error);
  }
});

app.post("/api/webtoon/jobs/:id/retry", requireWorker, async (req, res, next) => {
  try {
    const job = await retryFailedJob(req.params.id);
    if (!job) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    res.json({ job });
  } catch (error) {
    next(error);
  }
});

app.patch("/api/webtoon/jobs/:id", requireWorker, async (req, res, next) => {
  try {
    const job = await updateJob(req.params.id, req.body || {});
    if (!job) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    res.json({ job });
  } catch (error) {
    next(error);
  }
});

app.post("/api/webtoon/assets/upload", requireWorker, upload.single("image"), async (req, res, next) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: "image_required" });
      return;
    }
    const asset = await registerUploadedAsset(req);
    res.status(201).json({ asset });
  } catch (error) {
    next(error);
  } finally {
    if (req.file?.path) {
      unlink(req.file.path).catch(() => {});
    }
  }
});

app.post("/api/storyheaven/worker/reviews/claim", requireWorker, requireJsonBody, async (req, res, next) => {
  try {
    if (!storyHeavenExternalReviewEnabled) throw httpError("external_review_worker_disabled", 409);
    const workerId = boundedString(req.body?.workerId, "workerId", 80, { required: true });
    const limit = clampInt(req.body?.limit, 1, config.storyHeavenAiReviewWorkerBatchSize, config.storyHeavenAiReviewWorkerBatchSize);
    res.json(await claimStoryHeavenAiReviewChunk({ workerId, limit }));
  } catch (error) {
    next(error);
  }
});

app.post("/api/storyheaven/worker/serial-engine/claim", requireWorker, requireJsonBody, async (req, res, next) => {
  try {
    if (!config.storyHeavenSerialEngineEnabled) throw httpError("serial_engine_disabled", 409);
    const workerId = boundedString(req.body?.workerId, "workerId", 80, { required: true });
    if (storyHeavenSerialEmergencyPaused) {
      res.json({ leaseId: null, job: null, paused: true });
      return;
    }
    res.json(await storyHeavenSerialService.claimJob({ workerId }));
  } catch (error) {
    next(error);
  }
});

app.post("/api/storyheaven/worker/serial-engine/complete", requireWorker, requireJsonBody, async (req, res, next) => {
  try {
    if (!config.storyHeavenSerialEngineEnabled) throw httpError("serial_engine_disabled", 409);
    if (storyHeavenSerialEmergencyPaused) throw httpError("serial_system_paused", 409);
    const workerId = boundedString(req.body?.workerId, "workerId", 80, { required: true });
    const leaseId = boundedString(req.body?.leaseId, "leaseId", 36, { required: true });
    const jobId = boundedString(req.body?.jobId, "jobId", 36, { required: true });
    const inputHash = boundedString(req.body?.inputHash, "inputHash", 64, { required: true }).toLowerCase();
    if (!/^[a-f0-9]{64}$/u.test(inputHash)) throw httpError("serial_input_hash_invalid", 400);
    if (!req.body?.result || typeof req.body.result !== "object" || Array.isArray(req.body.result)) {
      throw httpError("serial_result_invalid", 400);
    }
    const model = boundedString(req.body?.model || "codex-cli", "model", 160, { required: true });
    res.json(await storyHeavenSerialService.completeJob({
      workerId, leaseId, jobId, inputHash, result: req.body.result, model,
      usage: req.body?.usage
    }));
  } catch (error) {
    next(error);
  }
});

app.post("/api/storyheaven/worker/serial-engine/heartbeat", requireWorker, requireJsonBody, async (req, res, next) => {
  try {
    if (storyHeavenSerialEmergencyPaused || !config.storyHeavenSerialEngineEnabled) return res.json({ renewed: false });
    res.json(await storyHeavenSerialService.renewJobLease({
      workerId: boundedString(req.body?.workerId, "workerId", 80, { required: true }),
      leaseId: boundedString(req.body?.leaseId, "leaseId", 36, { required: true }),
      jobId: boundedString(req.body?.jobId, "jobId", 36, { required: true })
    }));
  } catch (error) { next(error); }
});

app.post("/api/storyheaven/worker/serial-engine/fail", requireWorker, requireJsonBody, async (req, res, next) => {
  try {
    if (!config.storyHeavenSerialEngineEnabled) throw httpError("serial_engine_disabled", 409);
    if (storyHeavenSerialEmergencyPaused) throw httpError("serial_system_paused", 409);
    const workerId = boundedString(req.body?.workerId, "workerId", 80, { required: true });
    const leaseId = boundedString(req.body?.leaseId, "leaseId", 36, { required: true });
    const jobId = boundedString(req.body?.jobId, "jobId", 36, { required: true });
    const errorCode = boundedString(req.body?.errorCode || "serial_worker_failed", "errorCode", 100, { required: true });
    res.json(await storyHeavenSerialService.failJob({ workerId, leaseId, jobId, errorCode }));
  } catch (error) {
    next(error);
  }
});

app.post("/api/storyheaven/worker/reviews/complete", requireWorker, requireJsonBody, async (req, res, next) => {
  try {
    if (!storyHeavenExternalReviewEnabled) throw httpError("external_review_worker_disabled", 409);
    const workerId = boundedString(req.body?.workerId, "workerId", 80, { required: true });
    const leaseId = boundedString(req.body?.leaseId, "leaseId", 36, { required: true });
    const results = Array.isArray(req.body?.results) ? req.body.results : [];
    res.json(await completeStoryHeavenAiReviewChunk({ workerId, leaseId, results }));
  } catch (error) {
    next(error);
  }
});

app.post("/api/storyheaven/worker/reviews/fail", requireWorker, requireJsonBody, async (req, res, next) => {
  try {
    if (!storyHeavenExternalReviewEnabled) throw httpError("external_review_worker_disabled", 409);
    const workerId = boundedString(req.body?.workerId, "workerId", 80, { required: true });
    const leaseId = boundedString(req.body?.leaseId, "leaseId", 36, { required: true });
    const errorCode = boundedString(req.body?.errorCode || "codex_review_failed", "errorCode", 80, { required: true });
    res.json(await failStoryHeavenAiReviewChunk({ workerId, leaseId, errorCode }));
  } catch (error) {
    next(error);
  }
});

app.use((_req, res) => {
  res.status(404).json({ error: "not_found" });
});

app.use((error, _req, res, _next) => {
  const isUploadError = error instanceof multer.MulterError;
  const isUploadLimit = error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE";
  const status = isUploadLimit ? 413 : isUploadError ? 400 : error.status || 500;
  const message = isUploadLimit
    ? "image_too_large"
    : isUploadError
      ? "invalid_upload"
      : status >= 500
        ? "server_error"
        : error.message;
  if (status >= 500) {
    console.error(error);
  }
  res.status(status).json({ error: message, ...(Array.isArray(error.details) ? { details: error.details } : {}) });
});

const server = app.listen(config.port, config.host, () => {
  console.log(`[webtoon-oracle-api] listening on ${config.host}:${config.port}`);
  if (!storyHeavenAiReviewConfigured) {
    console.warn("[storyheaven] AI review provider is not configured; submitted batches remain private in provider_pending");
  } else if (storyHeavenExternalReviewEnabled) {
    console.log("[storyheaven] external AI review worker mode enabled");
  }
  console.log(`[storyheaven] serial engine ${config.storyHeavenSerialEngineEnabled ? "enabled" : "disabled"}`);
});

let storyHeavenReviewWorkerBusy = false;
const storyHeavenReviewTimer = setInterval(() => {
  processNextStoryHeavenAiReview().catch((error) => {
    console.error("[storyheaven] AI review worker failed", error?.message || error);
  });
}, config.storyHeavenAiReviewPollMs);
storyHeavenReviewTimer.unref();
setTimeout(() => processNextStoryHeavenAiReview().catch(() => {}), 1_000).unref();

const storyHeavenSerialTimer = config.storyHeavenSerialEngineEnabled
  ? setInterval(() => {
    if (storyHeavenSerialEmergencyPaused) return;
    processStoryHeavenSerialDue().catch((error) => {
      console.error("[storyheaven] serial scheduler failed", error?.message || error);
    });
  }, config.storyHeavenSerialPollMs)
  : null;
storyHeavenSerialTimer?.unref();
if (storyHeavenSerialTimer) {
  setTimeout(() => {
    if (!storyHeavenSerialEmergencyPaused) processStoryHeavenSerialDue().catch(() => {});
  }, 2_000).unref();
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, async () => {
    clearSerialPausePersistenceRetry();
    clearInterval(storyHeavenReviewTimer);
    if (storyHeavenSerialTimer) clearInterval(storyHeavenSerialTimer);
    server.close();
    await pool.close(5).catch(() => {});
    process.exit(0);
  });
}

async function requireUser(req, res, next) {
  let user;
  try {
    const token = bearerToken(req);
    if (!token) {
      res.status(401).json({ error: "google_login_required" });
      return;
    }

    user = await verifySupabaseGoogleUser(token);
    const status = await existingAccountStatus(user.id);
    if (status === "banned") {
      await recordSecurityEvent({
        req,
        userId: user.id,
        eventType: "banned_access",
        severity: "high"
      }).catch(() => {});
      res.status(403).json({ error: "account_banned" });
      return;
    }

    req.user = user;
    next();
  } catch (error) {
    if (user || ![401, 403].includes(error.status)) {
      const code = user ? "account_lookup_unavailable" : "auth_service_unavailable";
      console.error("[account]", code, error.code || error.name);
      return res.status(503).json({ error: code });
    }
    await recordSecurityEvent({
      req,
      eventType: "auth_failed",
      severity: "warn",
      details: { code: error.message }
    }).catch(() => {});
    res.status(error.status || 401).json({ error: error.message || "invalid_auth_token" });
  }
}

async function optionalUser(req, res, next) {
  if (!bearerToken(req)) {
    next();
    return;
  }
  await requireUser(req, res, next);
}

function requireAdminAccount(req, res, next) {
  if (req.user && isAdminIdentity(req.user)) {
    next();
    return;
  }
  res.status(403).json({ error: "admin_account_required" });
}

function requireCreatorAccount(req, res, next) {
  if (canCreate(req.user)) {
    next();
    return;
  }
  recordSecurityEvent({
    req,
    userId: req.user?.id,
    eventType: "blocked_creation_attempt",
    severity: "warn"
  }).catch(() => {});
  res.status(403).json({ error: "development_in_progress" });
}

function requireJsonBody(req, res, next) {
  if (req.is("application/json")) {
    next();
    return;
  }
  res.status(415).json({ error: "json_content_type_required" });
}

function requireWorker(req, res, next) {
  const workerOk = constantTokenEquals(req.get("X-Webtoon-Worker-Token"), config.workerToken);
  if (workerOk) {
    next();
    return;
  }
  res.status(401).json({ error: "worker_token_required" });
}

async function ensureAdminProfile() {
  return withTransaction(async (connection) => {
    const existing = await connection.execute(
      `select user_id, email, display_name, is_admin, acorns, guide_completed
         from webtoon_profiles
        where user_id = :user_id
        for update`,
      { user_id: config.adminUserId }
    );

    if (!existing.rows.length) {
      await connection.execute(
        `insert into webtoon_profiles (
          user_id, email, display_name, is_admin, account_type,
          nickname, nickname_normalized, nickname_status, nickname_changed_at,
          acorns, guide_completed, profile_json
        ) values (
          :user_id, :email, :display_name, 'Y', 'admin',
          :nickname, :nickname_normalized, 'active', systimestamp,
          20, 'N', :profile_json
        )`,
        {
          user_id: config.adminUserId,
          email: config.adminEmail,
          display_name: config.adminDisplayName,
          nickname: "시스템 보관함",
          nickname_normalized: normalizeStoryHeavenNickname("시스템 보관함"),
          profile_json: clobJson({ source: "oracle-api-bootstrap" })
        }
      );

      await connection.execute(
        `insert into webtoon_acorn_ledger (
          id, user_id, delta, balance_after, reason, metadata_json
        ) values (
          :id, :user_id, 20, 20, 'signup_bonus', :metadata_json
        )`,
        {
          id: randomId(),
          user_id: config.adminUserId,
          metadata_json: clobJson({ source: "oracle-api-bootstrap" })
        }
      );
    }

    const profile = await connection.execute(
      `select user_id, email, display_name, is_admin, acorns, guide_completed
         from webtoon_profiles
        where user_id = :user_id`,
      { user_id: config.adminUserId }
    );

    return mapProfile(profile.rows[0]);
  });
}

async function ensureUserProfile(user, req) {
  const admin = isAdminIdentity(user);
  const ipHash = hashClientIp(req);
  const userAgent = classifyUserAgent(req.get("user-agent"));

  return withTransaction(async (connection) => {
    const existingResult = await connection.execute(
      `select user_id, email, display_name, is_admin, account_type, nickname,
              nickname_normalized, nickname_status, nickname_changed_at, acorns, account_status,
              banned_at, ban_reason, last_seen_at, login_count, last_ip_hash,
              last_user_agent, guide_completed, created_at, updated_at
         from webtoon_profiles
        where user_id = :user_id
        for update`,
      { user_id: user.id }
    );

    const existing = existingResult.rows[0];
    if (!existing) {
      const startingAcorns = admin ? 0 : 20;
      const storyHeavenIdentity = await allocateInitialStoryHeavenIdentity(connection, user.id, admin, user.displayName);
      await connection.execute(
        `insert into webtoon_profiles (
          user_id, email, display_name, is_admin, account_type,
          nickname, nickname_normalized, nickname_status, nickname_changed_at,
          acorns, account_status,
          last_seen_at, login_count, last_ip_hash, last_user_agent,
          guide_completed, profile_json
        ) values (
          :user_id, :email, :display_name, :is_admin, :account_type,
          :nickname, :nickname_normalized, :nickname_status, systimestamp,
          :acorns, 'active',
          systimestamp, 1, :last_ip_hash, :last_user_agent,
          'N', :profile_json
        )`,
        {
          user_id: user.id,
          email: user.email,
          display_name: user.displayName,
          is_admin: admin ? "Y" : "N",
          account_type: admin ? "admin" : "human",
          nickname: storyHeavenIdentity.nickname,
          nickname_normalized: storyHeavenIdentity.normalized,
          nickname_status: storyHeavenIdentity.status,
          acorns: startingAcorns,
          last_ip_hash: ipHash,
          last_user_agent: userAgent,
          profile_json: clobJson({ source: "supabase-google", provider: "google" })
        }
      );

      if (!admin) {
        await connection.execute(
          `insert into webtoon_acorn_ledger (
            id, user_id, delta, balance_after, reason, metadata_json
          ) values (
            :id, :user_id, 20, 20, 'signup_bonus', :metadata_json
          )`,
          {
            id: randomId(),
            user_id: user.id,
            metadata_json: clobJson({ source: "google_signup" })
          }
        );
      }

      await insertSecurityEvent(connection, {
        req,
        userId: user.id,
        eventType: "google_account_created",
        severity: "info"
      });
    } else {
      const lastSeenAt = existing.LAST_SEEN_AT ? new Date(existing.LAST_SEEN_AT).getTime() : 0;
      const isNewSession = !lastSeenAt
        || Date.now() - lastSeenAt > 30 * 60 * 1000
        || existing.LAST_IP_HASH !== ipHash;

      await connection.execute(
        `update webtoon_profiles
            set email = :email,
                display_name = :display_name,
                is_admin = :is_admin,
                account_type = :account_type,
                account_status = case when :is_admin = 'Y' then 'active' else account_status end,
                banned_at = case when :is_admin = 'Y' then null else banned_at end,
                ban_reason = case when :is_admin = 'Y' then null else ban_reason end,
                last_seen_at = systimestamp,
                login_count = login_count + :login_increment,
                last_ip_hash = :last_ip_hash,
                last_user_agent = :last_user_agent
          where user_id = :user_id`,
        {
          user_id: user.id,
          email: user.email,
          display_name: user.displayName,
          is_admin: admin ? "Y" : "N",
          account_type: admin ? "admin" : "human",
          login_increment: isNewSession ? 1 : 0,
          last_ip_hash: ipHash,
          last_user_agent: userAgent
        }
      );

      if (isNewSession) {
        await insertSecurityEvent(connection, {
          req,
          userId: user.id,
          eventType: "google_login",
          severity: "info"
        });
      }

      if (!existing.NICKNAME || !existing.NICKNAME_NORMALIZED) {
        const storyHeavenIdentity = await allocateInitialStoryHeavenIdentity(connection, user.id, admin, user.displayName);
        await connection.execute(
          `update webtoon_profiles
              set nickname = :nickname,
                  nickname_normalized = :nickname_normalized,
                  nickname_status = :nickname_status,
                  nickname_changed_at = systimestamp
            where user_id = :user_id`,
          {
            user_id: user.id,
            nickname: storyHeavenIdentity.nickname,
            nickname_normalized: storyHeavenIdentity.normalized,
            nickname_status: storyHeavenIdentity.status
          }
        );
      }
    }

    const profile = await connection.execute(
      `select user_id, email, display_name, is_admin, account_type, nickname,
              nickname_normalized, nickname_status, nickname_changed_at, acorns, account_status,
              banned_at, ban_reason, last_seen_at, login_count, last_ip_hash,
              last_user_agent, guide_completed, created_at, updated_at
         from webtoon_profiles
        where user_id = :user_id`,
      { user_id: user.id }
    );
    return mapProfile(profile.rows[0]);
  });
}

async function allocateInitialStoryHeavenIdentity(connection, userId, isAdmin, displayName) {
  const preferred = isAdmin
    ? validateStoryHeavenNickname(displayName || config.adminDisplayName, { allowReserved: true })
    : null;
  if (preferred?.ok && !(await isStoryHeavenNicknameUnavailable(connection, preferred.normalized, userId, isAdmin))) {
    return { nickname: preferred.nickname, normalized: preferred.normalized, status: "active" };
  }

  for (let attempt = 0; attempt < 20; attempt += 1) {
    const nickname = temporaryStoryHeavenNickname(userId, attempt);
    const normalized = normalizeStoryHeavenNickname(nickname);
    if (!(await isStoryHeavenNicknameUnavailable(connection, normalized, userId))) {
      return { nickname, normalized, status: isAdmin ? "active" : "temporary" };
    }
  }
  throw httpError("nickname_allocation_failed", 503);
}

async function storyHeavenNicknameAvailability(value, userId = null, allowReserved = false) {
  const validation = validateStoryHeavenNickname(value, { allowReserved });
  if (!validation.ok) {
    return { available: false, reason: validation.error, limits: STORYHEAVEN_NICKNAME_LIMITS };
  }
  const unavailable = await withConnection((connection) => (
    isStoryHeavenNicknameUnavailable(connection, validation.normalized, userId, allowReserved)
  ));
  return {
    available: !unavailable,
    reason: unavailable ? "nickname_unavailable" : null,
    nickname: validation.nickname,
    limits: STORYHEAVEN_NICKNAME_LIMITS
  };
}

async function isStoryHeavenNicknameUnavailable(connection, normalized, userId = null, allowReserved = false) {
  const result = await connection.execute(
    `select (
       (select count(*) from webtoon_profiles
         where nickname_normalized = :nickname_normalized
           and (:user_id is null or user_id <> :user_id))
       + case when :allow_reserved = 'Y' then 0 else
           (select count(*) from storyheaven_reserved_names
             where nickname_normalized = :nickname_normalized)
         end
       + (select count(*) from storyheaven_nickname_history
           where nickname_normalized = :nickname_normalized
             and reserved_until > systimestamp
             and (:user_id is null or user_id <> :user_id))
     ) as unavailable_count
     from dual`,
    { nickname_normalized: normalized, user_id: userId, allow_reserved: allowReserved ? "Y" : "N" }
  );
  return Number(result.rows?.[0]?.UNAVAILABLE_COUNT || 0) > 0;
}

async function updateStoryHeavenNickname(user, value, req) {
  const allowReserved = isAdminIdentity(user);
  const validation = validateStoryHeavenNickname(value, { allowReserved });
  if (!validation.ok) {
    throw httpError(validation.error, 400);
  }

  try {
    return await withTransaction(async (connection) => {
      const result = await connection.execute(
        `select user_id, email, display_name, is_admin, account_type, nickname,
                nickname_normalized, nickname_status, nickname_changed_at, acorns,
                account_status, guide_completed
           from webtoon_profiles
          where user_id = :user_id
          for update`,
        { user_id: user.id }
      );
      const current = result.rows[0];
      if (!current) {
        throw httpError("profile_not_found", 404);
      }
      if (current.NICKNAME_NORMALIZED === validation.normalized) {
        return mapProfile(current);
      }

      const changedAt = current.NICKNAME_CHANGED_AT ? new Date(current.NICKNAME_CHANGED_AT).getTime() : 0;
      const cooldownMs = STORYHEAVEN_NICKNAME_LIMITS.cooldownDays * 24 * 60 * 60 * 1000;
      if (!allowReserved && current.NICKNAME_STATUS === "active" && changedAt && Date.now() - changedAt < cooldownMs) {
        const error = httpError("nickname_change_cooldown", 409);
        error.details = [{
          availableAt: new Date(changedAt + cooldownMs).toISOString(),
          cooldownDays: STORYHEAVEN_NICKNAME_LIMITS.cooldownDays
        }];
        throw error;
      }

      if (await isStoryHeavenNicknameUnavailable(connection, validation.normalized, user.id, allowReserved)) {
        throw httpError("nickname_unavailable", 409);
      }

      if (current.NICKNAME && current.NICKNAME_NORMALIZED) {
        await connection.execute(
          `insert into storyheaven_nickname_history (
             id, user_id, nickname, nickname_normalized, change_source, reserved_until
           ) values (
             :id, :user_id, :nickname, :nickname_normalized, 'user',
             systimestamp + numtodsinterval(:hold_days, 'DAY')
           )`,
          {
            id: randomId(),
            user_id: user.id,
            nickname: current.NICKNAME,
            nickname_normalized: current.NICKNAME_NORMALIZED,
            hold_days: STORYHEAVEN_NICKNAME_LIMITS.historyHoldDays
          }
        );
      }

      await connection.execute(
        `update webtoon_profiles
            set nickname = :nickname,
                nickname_normalized = :nickname_normalized,
                nickname_status = 'active',
                nickname_changed_at = systimestamp
          where user_id = :user_id`,
        {
          user_id: user.id,
          nickname: validation.nickname,
          nickname_normalized: validation.normalized
        }
      );
      await insertSecurityEvent(connection, {
        req,
        userId: user.id,
        eventType: "storyheaven_nickname_changed",
        severity: "info"
      });

      const updated = await connection.execute(
        `select user_id, email, display_name, is_admin, account_type, nickname,
                nickname_normalized, nickname_status, nickname_changed_at, acorns,
                account_status, guide_completed
           from webtoon_profiles
          where user_id = :user_id`,
        { user_id: user.id }
      );
      return mapProfile(updated.rows[0]);
    });
  } catch (error) {
    if (String(error?.message || "").includes("ORA-00001")) {
      throw httpError("nickname_unavailable", 409);
    }
    throw error;
  }
}

async function listStoryHeavenFeed({ userId = null, limit = 24, genre = "" } = {}) {
  return withConnection(async (connection) => {
    const result = await connection.execute(
      `select * from (
         select s.id, s.slug, s.title, s.logline, s.public_synopsis, s.genre,
                s.secondary_genre, s.genres_json, s.tags_json, s.content_rating, s.rating_detail, s.content_origin,
                s.competition_eligible, s.ai_disclosure_version, s.cover_path,
                s.published_at, s.view_count, p.nickname, p.display_name, p.account_type,
                (select count(*) from storyheaven_episodes episode_count
                  where episode_count.story_id = s.id and episode_count.episode_status = 'published') as episode_count,
                (select max(latest_episode.published_at) from storyheaven_episodes latest_episode
                  where latest_episode.story_id = s.id and latest_episode.episode_status = 'published') as latest_episode_at,
                (select count(*) from storyheaven_likes likes where likes.story_id = s.id) as like_count,
                (select count(*)
                   from storyheaven_votes weekly_votes
                   join storyheaven_rounds weekly_round on weekly_round.id = weekly_votes.round_id
                  where weekly_votes.story_id = s.id
                    and weekly_votes.active = 'Y'
                    and weekly_round.round_status in ('open', 'auditing', 'tie_pending')) as weekly_vote_count,
                (select max(weekly_round.id)
                   from storyheaven_entries weekly_entry
                   join storyheaven_rounds weekly_round on weekly_round.id = weekly_entry.round_id
                  where weekly_entry.story_id = s.id
                    and weekly_entry.entry_status in ('candidate', 'winner', 'runner_up')
                    and weekly_round.round_status in ('open', 'auditing', 'tie_pending')) as weekly_round_id,
                case when exists (
                  select 1
                    from storyheaven_votes weekly_mine
                    join storyheaven_rounds weekly_round on weekly_round.id = weekly_mine.round_id
                   where weekly_mine.story_id = s.id
                     and weekly_mine.voter_user_id = :viewer_user_id
                     and weekly_mine.active = 'Y'
                     and weekly_round.round_status in ('open', 'auditing', 'tie_pending')
                ) then 'Y' else 'N' end as weekly_voted_by_me,
                case when exists (
                  select 1 from storyheaven_likes mine
                   where mine.story_id = s.id and mine.user_id = :viewer_user_id
                ) then 'Y' else 'N' end as liked_by_me,
                nvl(e.endorsement_level, 0) as endorsement_level,
                e.public_reason as endorsement_reason
           from storyheaven_stories s
           join webtoon_profiles p on p.user_id = s.author_user_id
           left join storyheaven_endorsements e on e.story_id = s.id
          where s.story_status = 'published'
            and not exists (
              select 1
                from storyheaven_serial_story_controls reader_control
               where reader_control.story_id = s.id
                 and reader_control.visibility <> 'public'
            )
            and (
              :genre_filter is null
              or s.genre = :genre_filter
              or s.secondary_genre = :genre_filter
              or exists (
                select 1
                  from json_table(
                    s.genres_json,
                    '$[*]' columns (genre_value varchar2(30 char) path '$')
                  ) genre_item
                 where genre_item.genre_value = :genre_filter
              )
            )
          order by weekly_vote_count desc, nvl(e.endorsement_level, 0) desc, like_count desc, s.published_at desc
       ) where rownum <= ${clampInt(limit, 1, 40, 24)}`,
      { viewer_user_id: userId, genre_filter: genre || null }
    );
    return result.rows.map(mapStoryHeavenStory);
  });
}

async function getStoryHeavenDiscovery() {
  return withConnection(async (connection) => {
    const genreRows = await connection.execute(
      `select s.genre, s.secondary_genre, s.genres_json
         from storyheaven_stories s
        where s.story_status = 'published'
          and not exists (
            select 1
              from storyheaven_serial_story_controls reader_control
             where reader_control.story_id = s.id
               and reader_control.visibility <> 'public'
          )`
    );
    const rankingRows = await connection.execute(
      `select s.id, s.title, s.genre, s.cover_path, s.view_count, s.published_at,
                p.nickname, p.display_name,
                count(distinct e.id) as episode_count,
                max(e.published_at) as latest_episode_at,
                nvl(sum(case when v.updated_at >= systimestamp - numtodsinterval(1, 'DAY') then 1 else 0 end), 0) as daily_count,
                nvl(sum(case when v.updated_at >= systimestamp - numtodsinterval(7, 'DAY') then 1 else 0 end), 0) as weekly_count,
                nvl(sum(case when v.updated_at >= systimestamp - numtodsinterval(30, 'DAY') then 1 else 0 end), 0) as monthly_count,
                nvl(sum(case when v.updated_at >= systimestamp - numtodsinterval(365, 'DAY') then 1 else 0 end), 0) as yearly_count
           from storyheaven_stories s
           join webtoon_profiles p on p.user_id = s.author_user_id
           left join storyheaven_episodes e
             on e.story_id = s.id and e.episode_status = 'published'
          left join storyheaven_episode_votes v
             on v.episode_id = e.id and v.vote_type = 'recommend'
          where s.story_status = 'published'
            and not exists (
              select 1
                from storyheaven_serial_story_controls reader_control
               where reader_control.story_id = s.id
                 and reader_control.visibility <> 'public'
            )
          group by s.id, s.title, s.genre, s.cover_path, s.view_count, s.published_at,
                   p.nickname, p.display_name`
    );

    const genreCounts = new Map();
    genreRows.rows.forEach((row) => {
      const stored = parseJson(row.GENRES_JSON, []);
      const values = Array.isArray(stored) && stored.length
        ? stored
        : [row.GENRE, row.SECONDARY_GENRE];
      [...new Set(values.map((value) => String(value || "").trim()).filter(Boolean))]
        .forEach((value) => genreCounts.set(value, (genreCounts.get(value) || 0) + 1));
    });

    const rankingSource = rankingRows.rows.map((row) => ({
      id: row.ID,
      title: row.TITLE,
      genre: row.GENRE || "이야기",
      coverPath: row.COVER_PATH || "",
      author: row.NICKNAME || row.DISPLAY_NAME || "이야기씨앗",
      episodeCount: Number(row.EPISODE_COUNT || 0),
      viewCount: Number(row.VIEW_COUNT || 0),
      latestEpisodeAt: row.LATEST_EPISODE_AT || null,
      publishedAt: row.PUBLISHED_AT || null,
      counts: {
        daily: Number(row.DAILY_COUNT || 0),
        weekly: Number(row.WEEKLY_COUNT || 0),
        monthly: Number(row.MONTHLY_COUNT || 0),
        yearly: Number(row.YEARLY_COUNT || 0)
      }
    }));

    const periods = Object.fromEntries([
      ["daily", "최근 1일"],
      ["weekly", "최근 7일"],
      ["monthly", "최근 30일"],
      ["yearly", "최근 365일"]
    ].map(([key, label]) => [key, {
      label,
      items: [...rankingSource]
        .sort((a, b) => (
          b.counts[key] - a.counts[key]
          || b.viewCount - a.viewCount
          || new Date(b.latestEpisodeAt || b.publishedAt || 0) - new Date(a.latestEpisodeAt || a.publishedAt || 0)
          || a.title.localeCompare(b.title, "ko")
        ))
        .slice(0, 5)
        .map(({ counts, ...story }) => ({ ...story, recommendationCount: counts[key] }))
    }]));

    return {
      schemaVersion: "storyheaven-discovery/v1",
      rankingMetric: "published_episode_current_recommendations",
      genres: [...genreCounts.entries()]
        .map(([name, storyCount]) => ({ name, storyCount }))
        .sort((a, b) => b.storyCount - a.storyCount || a.name.localeCompare(b.name, "ko")),
      periods
    };
  });
}

async function getCurrentStoryHeavenRound(userId) {
  return withTransaction(async (connection) => {
    const schedule = storyHeavenRoundSchedule(new Date());
    const weekly = await ensureStoryHeavenRound(connection, schedule);
    const runoffResult = await connection.execute(
      `select * from (
         select id, round_key, round_type, parent_round_id, starts_at,
                submission_cutoff_at, voting_ends_at, audit_deadline_at,
                result_at, round_status, winner_story_id, results_json
           from storyheaven_rounds
          where round_type = 'runoff'
            and round_status in ('open', 'auditing')
          order by starts_at desc
       ) where rownum = 1`,
      {}
    );
    const row = runoffResult.rows[0] || weekly;
    const entries = await connection.execute(
      `select e.id, e.story_id, e.entry_status, e.eligibility_score,
              e.final_rank, e.vote_count_snapshot,
              s.title, s.logline, s.genre, s.cover_path,
              p.nickname, p.display_name,
              (select count(*) from storyheaven_votes votes
                where votes.round_id = e.round_id
                  and votes.story_id = e.story_id
                  and votes.active = 'Y') as vote_count,
              case when exists (
                select 1 from storyheaven_votes mine
                 where mine.round_id = e.round_id
                   and mine.story_id = e.story_id
                   and mine.voter_user_id = :viewer_user_id
                   and mine.active = 'Y'
              ) then 'Y' else 'N' end as voted_by_me
         from storyheaven_entries e
         join storyheaven_stories s on s.id = e.story_id
         join webtoon_profiles p on p.user_id = e.author_user_id
        where e.round_id = :round_id
          and e.entry_status <> 'disqualified'
        order by vote_count desc, e.approved_at asc`,
      { round_id: row.ID, viewer_user_id: userId }
    );
    return mapStoryHeavenRound(row, entries.rows);
  });
}

async function ensureStoryHeavenRound(connection, schedule) {
  await connection.execute(
    `update storyheaven_vote_audit
        set signal_hash = null
      where signal_hash is not null and signal_expires_at < systimestamp`
  );
  await connection.execute(
    `update storyheaven_rounds
        set round_status = 'open', updated_at = systimestamp
      where round_status = 'scheduled'
        and starts_at <= systimestamp
        and voting_ends_at > systimestamp`
  );
  await connection.execute(
    `update storyheaven_rounds
        set round_status = 'auditing', updated_at = systimestamp
      where round_status = 'open' and voting_ends_at <= systimestamp`
  );
  await connection.execute(
    `merge into storyheaven_rounds target
     using (select :round_key round_key from dual) source
        on (target.round_key = source.round_key)
     when not matched then insert (
       id, round_key, round_type, starts_at, submission_cutoff_at,
       voting_ends_at, audit_deadline_at, result_at, round_status
     ) values (
       :id, :round_key, 'weekly',
       to_timestamp_tz(:starts_at, 'YYYY-MM-DD"T"HH24:MI:SS.FF3TZH:TZM'),
       to_timestamp_tz(:submission_cutoff_at, 'YYYY-MM-DD"T"HH24:MI:SS.FF3TZH:TZM'),
       to_timestamp_tz(:voting_ends_at, 'YYYY-MM-DD"T"HH24:MI:SS.FF3TZH:TZM'),
       to_timestamp_tz(:audit_deadline_at, 'YYYY-MM-DD"T"HH24:MI:SS.FF3TZH:TZM'),
       to_timestamp_tz(:result_at, 'YYYY-MM-DD"T"HH24:MI:SS.FF3TZH:TZM'),
       :round_status
     )`,
    {
      id: randomId(),
      round_key: schedule.roundKey,
      starts_at: oracleTimestampString(schedule.startsAt),
      submission_cutoff_at: oracleTimestampString(schedule.submissionCutoffAt),
      voting_ends_at: oracleTimestampString(schedule.votingEndsAt),
      audit_deadline_at: oracleTimestampString(schedule.auditDeadlineAt),
      result_at: oracleTimestampString(schedule.resultAt),
      round_status: schedule.status
    }
  );
  const result = await connection.execute(
    `select id, round_key, round_type, parent_round_id, starts_at,
            submission_cutoff_at, voting_ends_at, audit_deadline_at,
            result_at, round_status, winner_story_id, results_json
       from storyheaven_rounds where round_key = :round_key`,
    { round_key: schedule.roundKey }
  );
  return result.rows[0];
}

async function listPendingStoryHeavenRounds() {
  return withConnection(async (connection) => {
    const result = await connection.execute(
      `select id, round_key, round_type, parent_round_id, starts_at,
              submission_cutoff_at, voting_ends_at, audit_deadline_at,
              result_at, round_status, winner_story_id, results_json
         from storyheaven_rounds
        where round_status in ('auditing', 'tie_pending')
        order by voting_ends_at asc`
    );
    return result.rows.map((row) => mapStoryHeavenRound(row));
  });
}

async function getStoryHeavenVoteAudit(roundIdValue) {
  const roundId = boundedString(roundIdValue, "roundId", 36, { required: true });
  return withConnection(async (connection) => {
    const exists = await connection.execute(
      `select id from storyheaven_rounds where id = :round_id`,
      { round_id: roundId }
    );
    if (!exists.rows.length) throw httpError("round_not_found", 404);
    const totals = await connection.execute(
      `select count(case when active = 'Y' then 1 end) as active_votes,
              count(case when active = 'N' then 1 end) as canceled_votes,
              count(distinct voter_user_id) as voter_count
         from storyheaven_votes where round_id = :round_id`,
      { round_id: roundId }
    );
    const clusters = await connection.execute(
      `select * from (
         select substr(signal_hash, 1, 12) as cluster_key,
                count(distinct voter_user_id) as account_count,
                count(*) as event_count
           from storyheaven_vote_audit
          where round_id = :round_id
            and signal_hash is not null
            and signal_expires_at >= systimestamp
            and event_type in ('cast', 'restore')
          group by signal_hash
         having count(distinct voter_user_id) >= 5
          order by account_count desc
       ) where rownum <= 20`,
      { round_id: roundId }
    );
    const entries = await connection.execute(
      `select e.id, e.story_id, e.entry_status, e.eligibility_score,
              e.disqualification_reason, e.disqualified_at,
              s.title, p.nickname, p.display_name,
              count(case when v.active = 'Y' then 1 end) as vote_count
         from storyheaven_entries e
         join storyheaven_stories s on s.id = e.story_id
         join webtoon_profiles p on p.user_id = e.author_user_id
         left join storyheaven_votes v
           on v.round_id = e.round_id and v.story_id = e.story_id
        where e.round_id = :round_id
        group by e.id, e.story_id, e.entry_status, e.eligibility_score,
                 e.disqualification_reason, e.disqualified_at,
                 s.title, p.nickname, p.display_name, e.approved_at
        order by vote_count desc, e.approved_at asc`,
      { round_id: roundId }
    );
    const votes = await connection.execute(
      `select * from (
         select v.id, v.story_id, v.voter_user_id, v.active, v.cast_at,
                v.canceled_at, v.invalidated_at, v.invalidation_reason,
                s.title
           from storyheaven_votes v
           join storyheaven_stories s on s.id = v.story_id
          where v.round_id = :round_id
          order by v.cast_at desc
       ) where rownum <= 200`,
      { round_id: roundId }
    );
    return {
      roundId,
      activeVotes: Number(totals.rows[0].ACTIVE_VOTES || 0),
      canceledVotes: Number(totals.rows[0].CANCELED_VOTES || 0),
      voterCount: Number(totals.rows[0].VOTER_COUNT || 0),
      riskClusters: clusters.rows.map((row) => ({
        clusterKey: row.CLUSTER_KEY,
        accountCount: Number(row.ACCOUNT_COUNT || 0),
        eventCount: Number(row.EVENT_COUNT || 0),
        automaticPenalty: false
      })),
      entries: entries.rows.map((row) => ({
        entryId: row.ID,
        storyId: row.STORY_ID,
        title: row.TITLE,
        author: row.NICKNAME || row.DISPLAY_NAME || "이야기씨앗",
        status: row.ENTRY_STATUS,
        eligibilityScore: Number(row.ELIGIBILITY_SCORE || 0),
        voteCount: Number(row.VOTE_COUNT || 0),
        disqualificationReason: row.DISQUALIFICATION_REASON || "",
        disqualifiedAt: row.DISQUALIFIED_AT || null
      })),
      votes: votes.rows.map((row) => ({
        voteId: row.ID,
        storyId: row.STORY_ID,
        storyTitle: row.TITLE,
        voterKey: anonymousStoryHeavenVoterKey(row.VOTER_USER_ID),
        status: row.INVALIDATED_AT ? "invalidated" : row.ACTIVE === "Y" ? "active" : "canceled",
        castAt: row.CAST_AT,
        canceledAt: row.CANCELED_AT || null,
        invalidatedAt: row.INVALIDATED_AT || null,
        invalidationReason: row.INVALIDATION_REASON || ""
      })),
      caution: "A shared network is not proof of abuse. Review account timing and behavior before taking action.",
      signalRetentionDays: config.securityRetentionDays
    };
  });
}

async function invalidateStoryHeavenVote(voteIdValue, input, adminUserId) {
  const voteId = boundedString(voteIdValue, "voteId", 36, { required: true });
  const reason = requireStoryHeavenModerationReason(input?.reason);
  return withTransaction(async (connection) => {
    const locked = await connection.execute(
      `select v.id, v.round_id, v.story_id, v.voter_user_id, v.active,
              v.invalidated_at, r.round_status
         from storyheaven_votes v
         join storyheaven_rounds r on r.id = v.round_id
        where v.id = :vote_id for update`,
      { vote_id: voteId }
    );
    if (!locked.rows.length) throw httpError("vote_not_found", 404);
    const vote = locked.rows[0];
    if (vote.ROUND_STATUS !== "auditing") throw httpError("round_not_in_audit", 409);
    if (vote.INVALIDATED_AT) throw httpError("vote_already_invalidated", 409);

    await connection.execute(
      `update storyheaven_votes
          set active = 'N', canceled_at = systimestamp,
              invalidated_at = systimestamp, invalidated_by = :admin_user_id,
              invalidation_reason = :reason
        where id = :vote_id`,
      { vote_id: voteId, admin_user_id: adminUserId, reason }
    );
    await connection.execute(
      `delete from storyheaven_likes
        where story_id = :story_id and user_id = :voter_user_id`,
      { story_id: vote.STORY_ID, voter_user_id: vote.VOTER_USER_ID }
    );
    await connection.execute(
      `insert into storyheaven_vote_audit (
        id, vote_id, round_id, story_id, voter_user_id, actor_user_id,
        event_type, details_json
      ) values (
        :id, :vote_id, :round_id, :story_id, :voter_user_id, :actor_user_id,
        'invalidate', :details_json
      )`,
      {
        id: randomId(),
        vote_id: voteId,
        round_id: vote.ROUND_ID,
        story_id: vote.STORY_ID,
        voter_user_id: vote.VOTER_USER_ID,
        actor_user_id: adminUserId,
        details_json: clobJson({ reason, previousActive: vote.ACTIVE === "Y" })
      }
    );
    await insertStoryHeavenActivity(connection, {
      storyId: vote.STORY_ID,
      actorUserId: adminUserId,
      type: "weekly_vote_invalidated",
      details: { roundId: vote.ROUND_ID, voteId, reason }
    });
    const count = await connection.execute(
      `select count(*) as vote_count from storyheaven_votes
        where round_id = :round_id and story_id = :story_id and active = 'Y'`,
      { round_id: vote.ROUND_ID, story_id: vote.STORY_ID }
    );
    return {
      voteId,
      roundId: vote.ROUND_ID,
      storyId: vote.STORY_ID,
      status: "invalidated",
      voteCount: Number(count.rows[0].VOTE_COUNT || 0)
    };
  });
}

async function disqualifyStoryHeavenEntry(entryIdValue, input, adminUserId) {
  const entryId = boundedString(entryIdValue, "entryId", 36, { required: true });
  const reason = requireStoryHeavenModerationReason(input?.reason);
  return withTransaction(async (connection) => {
    const locked = await connection.execute(
      `select e.id, e.round_id, e.story_id, e.entry_status, r.round_status
         from storyheaven_entries e
         join storyheaven_rounds r on r.id = e.round_id
        where e.id = :entry_id for update`,
      { entry_id: entryId }
    );
    if (!locked.rows.length) throw httpError("entry_not_found", 404);
    const entry = locked.rows[0];
    if (entry.ROUND_STATUS !== "auditing") throw httpError("round_not_in_audit", 409);
    if (entry.ENTRY_STATUS === "disqualified") throw httpError("entry_already_disqualified", 409);
    if (entry.ENTRY_STATUS !== "candidate") throw httpError("entry_not_disqualifiable", 409);

    const activeVotes = await connection.execute(
      `select id, voter_user_id from storyheaven_votes
        where round_id = :round_id and story_id = :story_id and active = 'Y'`,
      { round_id: entry.ROUND_ID, story_id: entry.STORY_ID }
    );
    await connection.execute(
      `update storyheaven_entries
          set entry_status = 'disqualified', disqualification_reason = :reason,
              disqualified_at = systimestamp, disqualified_by = :admin_user_id,
              updated_at = systimestamp
        where id = :entry_id`,
      { entry_id: entryId, admin_user_id: adminUserId, reason }
    );

    for (const vote of activeVotes.rows) {
      await connection.execute(
        `update storyheaven_votes
            set active = 'N', canceled_at = systimestamp,
                invalidated_at = systimestamp, invalidated_by = :admin_user_id,
                invalidation_reason = :reason
          where id = :vote_id`,
        { vote_id: vote.ID, admin_user_id: adminUserId, reason }
      );
      await connection.execute(
        `delete from storyheaven_likes
          where story_id = :story_id and user_id = :voter_user_id`,
        { story_id: entry.STORY_ID, voter_user_id: vote.VOTER_USER_ID }
      );
      await connection.execute(
        `insert into storyheaven_vote_audit (
          id, vote_id, round_id, story_id, voter_user_id, actor_user_id,
          event_type, details_json
        ) values (
          :id, :vote_id, :round_id, :story_id, :voter_user_id, :actor_user_id,
          'invalidate', :details_json
        )`,
        {
          id: randomId(),
          vote_id: vote.ID,
          round_id: entry.ROUND_ID,
          story_id: entry.STORY_ID,
          voter_user_id: vote.VOTER_USER_ID,
          actor_user_id: adminUserId,
          details_json: clobJson({ reason, cause: "entry_disqualified", entryId })
        }
      );
    }
    await insertStoryHeavenActivity(connection, {
      storyId: entry.STORY_ID,
      actorUserId: adminUserId,
      type: "weekly_entry_disqualified",
      details: { roundId: entry.ROUND_ID, entryId, reason, invalidatedVotes: activeVotes.rows.length }
    });
    return {
      entryId,
      roundId: entry.ROUND_ID,
      storyId: entry.STORY_ID,
      status: "disqualified",
      invalidatedVotes: activeVotes.rows.length,
      succession: "recalculated_when_round_is_finalized"
    };
  });
}

function requireStoryHeavenModerationReason(value) {
  const reason = boundedString(value, "reason", 500, { required: true });
  if (reason.length < 10) throw httpError("moderation_reason_too_short", 400);
  return reason;
}

function anonymousStoryHeavenVoterKey(userId) {
  const digest = crypto
    .createHmac("sha256", config.securityHashSecret)
    .update(`storyheaven-voter:${String(userId || "")}`)
    .digest("hex")
    .slice(0, 10)
    .toUpperCase();
  return `V-${digest}`;
}

async function createStoryHeavenReport(storyIdValue, reporterUserId, input) {
  const storyId = boundedString(storyIdValue, "storyId", 36, { required: true });
  const category = boundedString(input?.category, "category", 30, { required: true });
  if (!storyHeavenReportCategories.has(category)) throw httpError("invalid_report_category", 400);
  const details = boundedString(input?.details, "details", 1000, { required: true });
  if (details.length < 20) throw httpError("report_details_too_short", 400);
  const referenceUrl = optionalHttpsUrl(input?.referenceUrl, "referenceUrl", 1000);

  try {
    return await withTransaction(async (connection) => {
      const story = await connection.execute(
        `select id, author_user_id from storyheaven_stories
          where id = :story_id and story_status = 'published'`,
        { story_id: storyId }
      );
      if (!story.rows.length) throw httpError("story_not_found", 404);
      if (story.rows[0].AUTHOR_USER_ID === reporterUserId) throw httpError("author_cannot_report_own_story", 403);

      const reportId = randomId();
      await connection.execute(
        `insert into storyheaven_reports (
          id, story_id, reporter_user_id, report_category, report_details, reference_url
        ) values (
          :id, :story_id, :reporter_user_id, :report_category, :report_details, :reference_url
        )`,
        {
          id: reportId,
          story_id: storyId,
          reporter_user_id: reporterUserId,
          report_category: category,
          report_details: details,
          reference_url: referenceUrl
        }
      );
      await insertStoryHeavenActivity(connection, {
        storyId,
        actorUserId: reporterUserId,
        type: "report_submitted",
        details: { reportId, category, hasReference: Boolean(referenceUrl) }
      });
      return { reportId, storyId, category, status: "pending" };
    });
  } catch (error) {
    if (String(error?.message || "").includes("ORA-00001")) {
      throw httpError("report_already_submitted", 409);
    }
    throw error;
  }
}

async function listStoryHeavenNotifications(userId) {
  return withConnection(async (connection) => {
    const result = await connection.execute(
      `select * from (
         select n.id, n.story_id, n.report_id, n.notification_type,
                n.title, n.message, n.action_path, n.read_at, n.created_at,
                r.report_status, r.resolved_at,
                a.id as appeal_id, a.appeal_status,
                case when r.report_status = 'resolved_action'
                           and a.id is null
                           and r.resolved_at >= systimestamp - numtodsinterval(7, 'DAY')
                     then 'Y' else 'N' end as can_appeal
           from storyheaven_notifications n
           left join storyheaven_reports r on r.id = n.report_id
           left join storyheaven_appeals a on a.report_id = n.report_id
          where n.user_id = :user_id
          order by n.created_at desc
       ) where rownum <= 50`,
      { user_id: userId }
    );
    return result.rows.map((row) => ({
      id: row.ID,
      storyId: row.STORY_ID || null,
      reportId: row.REPORT_ID || null,
      type: row.NOTIFICATION_TYPE,
      title: row.TITLE,
      message: row.MESSAGE,
      actionPath: row.ACTION_PATH || "",
      read: Boolean(row.READ_AT),
      createdAt: row.CREATED_AT,
      canAppeal: row.CAN_APPEAL === "Y",
      appeal: row.APPEAL_ID ? { id: row.APPEAL_ID, status: row.APPEAL_STATUS } : null
    }));
  });
}

async function readStoryHeavenNotification(notificationIdValue, userId) {
  const notificationId = boundedString(notificationIdValue, "notificationId", 36, { required: true });
  return withTransaction(async (connection) => {
    const result = await connection.execute(
      `update storyheaven_notifications set read_at = nvl(read_at, systimestamp)
        where id = :notification_id and user_id = :user_id`,
      { notification_id: notificationId, user_id: userId }
    );
    if (!result.rowsAffected) throw httpError("notification_not_found", 404);
    return { notificationId, read: true };
  });
}

async function createStoryHeavenAppeal(reportIdValue, appellantUserId, input) {
  const reportId = boundedString(reportIdValue, "reportId", 36, { required: true });
  const reason = boundedString(input?.reason, "reason", 1000, { required: true });
  if (reason.length < 20) throw httpError("appeal_reason_too_short", 400);

  try {
    return await withTransaction(async (connection) => {
      const report = await connection.execute(
        `select r.id, r.story_id, r.report_status, r.resolved_at, r.resolved_by,
                s.author_user_id
           from storyheaven_reports r
           join storyheaven_stories s on s.id = r.story_id
          where r.id = :report_id for update`,
        { report_id: reportId }
      );
      if (!report.rows.length) throw httpError("report_not_found", 404);
      const row = report.rows[0];
      if (row.AUTHOR_USER_ID !== appellantUserId) throw httpError("appeal_owner_required", 403);
      if (row.REPORT_STATUS !== "resolved_action") throw httpError("report_not_appealable", 409);
      if (!row.RESOLVED_AT || Date.now() - new Date(row.RESOLVED_AT).getTime() > 7 * 24 * 60 * 60 * 1000) {
        throw httpError("appeal_window_closed", 409);
      }

      const appealId = randomId();
      await connection.execute(
        `insert into storyheaven_appeals (
          id, report_id, story_id, appellant_user_id, appeal_reason
        ) values (
          :id, :report_id, :story_id, :appellant_user_id, :appeal_reason
        )`,
        {
          id: appealId,
          report_id: reportId,
          story_id: row.STORY_ID,
          appellant_user_id: appellantUserId,
          appeal_reason: reason
        }
      );
      if (row.RESOLVED_BY) {
        await insertStoryHeavenNotification(connection, {
          userId: row.RESOLVED_BY,
          storyId: row.STORY_ID,
          reportId,
          type: "appeal_received",
          title: "이의제기가 접수되었습니다",
          message: "신고 판정에 대한 작성자 이의제기가 도착했습니다. 운영 화면에서 근거를 다시 확인해주세요.",
          actionPath: "/storyheaven/operator/"
        });
      }
      await insertStoryHeavenActivity(connection, {
        storyId: row.STORY_ID,
        actorUserId: appellantUserId,
        type: "report_appealed",
        details: { reportId, appealId }
      });
      return { appealId, reportId, status: "pending" };
    });
  } catch (error) {
    if (String(error?.message || "").includes("ORA-00001")) {
      throw httpError("appeal_already_submitted", 409);
    }
    throw error;
  }
}

async function listStoryHeavenReports() {
  return withConnection(async (connection) => {
    const result = await connection.execute(
      `select r.id, r.story_id, r.reporter_user_id, r.report_category,
              r.report_details, r.reference_url, r.report_status,
              r.resolution_note, r.resolved_at, r.created_at,
              s.title, s.author_user_id, p.nickname, p.display_name,
              a.id as appeal_id, a.appeal_reason, a.appeal_status,
              a.resolution_note as appeal_resolution, a.created_at as appeal_created_at
         from storyheaven_reports r
         join storyheaven_stories s on s.id = r.story_id
         join webtoon_profiles p on p.user_id = s.author_user_id
         left join storyheaven_appeals a on a.report_id = r.id
        order by case r.report_status when 'pending' then 0 when 'reviewing' then 1 else 2 end,
                 r.created_at asc`,
      {}
    );
    return result.rows.map((row) => ({
      id: row.ID,
      storyId: row.STORY_ID,
      storyTitle: row.TITLE,
      author: row.NICKNAME || row.DISPLAY_NAME || "이야기씨앗",
      reporterKey: anonymousStoryHeavenVoterKey(row.REPORTER_USER_ID),
      category: row.REPORT_CATEGORY,
      details: row.REPORT_DETAILS,
      referenceUrl: row.REFERENCE_URL || "",
      status: row.REPORT_STATUS,
      resolution: row.RESOLUTION_NOTE || "",
      resolvedAt: row.RESOLVED_AT || null,
      createdAt: row.CREATED_AT,
      appeal: row.APPEAL_ID ? {
        id: row.APPEAL_ID,
        reason: row.APPEAL_REASON,
        status: row.APPEAL_STATUS,
        resolution: row.APPEAL_RESOLUTION || "",
        createdAt: row.APPEAL_CREATED_AT
      } : null
    }));
  });
}

async function resolveStoryHeavenReport(reportIdValue, adminUserId, input) {
  const reportId = boundedString(reportIdValue, "reportId", 36, { required: true });
  const decision = boundedString(input?.decision, "decision", 30, { required: true });
  if (!new Set(["dismissed", "action_required"]).has(decision)) throw httpError("invalid_report_decision", 400);
  const resolution = boundedString(input?.resolution, "resolution", 1000, { required: true });
  if (resolution.length < 20) throw httpError("report_resolution_too_short", 400);
  const status = decision === "dismissed" ? "dismissed" : "resolved_action";

  return withTransaction(async (connection) => {
    const locked = await connection.execute(
      `select r.id, r.story_id, r.report_status, s.author_user_id
         from storyheaven_reports r
         join storyheaven_stories s on s.id = r.story_id
        where r.id = :report_id for update`,
      { report_id: reportId }
    );
    if (!locked.rows.length) throw httpError("report_not_found", 404);
    const report = locked.rows[0];
    if (!new Set(["pending", "reviewing"]).has(report.REPORT_STATUS)) throw httpError("report_already_resolved", 409);

    await connection.execute(
      `update storyheaven_reports
          set report_status = :report_status, resolution_note = :resolution_note,
              resolved_by = :resolved_by, resolved_at = systimestamp,
              updated_at = systimestamp
        where id = :report_id`,
      {
        report_id: reportId,
        report_status: status,
        resolution_note: resolution,
        resolved_by: adminUserId
      }
    );
    const prefix = status === "dismissed"
      ? "검토 결과 운영 위반을 확인하지 못했습니다."
      : "검토 결과 추가 운영 조치가 필요한 것으로 판정했습니다.";
    await insertStoryHeavenNotification(connection, {
      userId: report.AUTHOR_USER_ID,
      storyId: report.STORY_ID,
      reportId,
      type: "report_result",
      title: "작품 신고 검토 결과",
      message: `${prefix} ${resolution}`.slice(0, 500),
      actionPath: `/storyheaven/my/?report=${encodeURIComponent(reportId)}`
    });
    await insertStoryHeavenActivity(connection, {
      storyId: report.STORY_ID,
      actorUserId: adminUserId,
      type: status === "dismissed" ? "report_dismissed" : "report_action_required",
      details: { reportId, resolution }
    });
    return { reportId, status, authorNotified: true, automaticStoryAction: false };
  });
}

async function resolveStoryHeavenAppeal(appealIdValue, adminUserId, input) {
  const appealId = boundedString(appealIdValue, "appealId", 36, { required: true });
  const decision = boundedString(input?.decision, "decision", 20, { required: true });
  if (!new Set(["upheld", "overturned"]).has(decision)) throw httpError("invalid_appeal_decision", 400);
  const resolution = boundedString(input?.resolution, "resolution", 1000, { required: true });
  if (resolution.length < 20) throw httpError("appeal_resolution_too_short", 400);

  return withTransaction(async (connection) => {
    const locked = await connection.execute(
      `select a.id, a.report_id, a.story_id, a.appellant_user_id, a.appeal_status
         from storyheaven_appeals a where a.id = :appeal_id for update`,
      { appeal_id: appealId }
    );
    if (!locked.rows.length) throw httpError("appeal_not_found", 404);
    const appeal = locked.rows[0];
    if (appeal.APPEAL_STATUS !== "pending") throw httpError("appeal_already_resolved", 409);

    await connection.execute(
      `update storyheaven_appeals
          set appeal_status = :appeal_status, resolution_note = :resolution_note,
              resolved_by = :resolved_by, resolved_at = systimestamp,
              updated_at = systimestamp
        where id = :appeal_id`,
      {
        appeal_id: appealId,
        appeal_status: decision,
        resolution_note: resolution,
        resolved_by: adminUserId
      }
    );
    if (decision === "overturned") {
      await connection.execute(
        `update storyheaven_reports
            set report_status = 'dismissed', resolution_note = :resolution_note,
                resolved_by = :resolved_by, resolved_at = systimestamp,
                updated_at = systimestamp
          where id = :report_id`,
        {
          report_id: appeal.REPORT_ID,
          resolution_note: `이의제기 인용: ${resolution}`.slice(0, 1000),
          resolved_by: adminUserId
        }
      );
    }
    await insertStoryHeavenNotification(connection, {
      userId: appeal.APPELLANT_USER_ID,
      storyId: appeal.STORY_ID,
      reportId: appeal.REPORT_ID,
      type: "appeal_result",
      title: "이의제기 검토 결과",
      message: `${decision === "overturned" ? "이의제기가 받아들여졌습니다." : "기존 판정이 유지되었습니다."} ${resolution}`.slice(0, 500),
      actionPath: `/storyheaven/my/?report=${encodeURIComponent(appeal.REPORT_ID)}`
    });
    await insertStoryHeavenActivity(connection, {
      storyId: appeal.STORY_ID,
      actorUserId: adminUserId,
      type: decision === "overturned" ? "appeal_overturned" : "appeal_upheld",
      details: { reportId: appeal.REPORT_ID, appealId, resolution }
    });
    return { appealId, reportId: appeal.REPORT_ID, status: decision, authorNotified: true };
  });
}

async function insertStoryHeavenNotification(connection, { userId, storyId = null, reportId = null, type, title, message, actionPath = null }) {
  await connection.execute(
    `insert into storyheaven_notifications (
      id, user_id, story_id, report_id, notification_type, title, message, action_path
    ) values (
      :id, :user_id, :story_id, :report_id, :notification_type, :title, :message, :action_path
    )`,
    {
      id: randomId(),
      user_id: userId,
      story_id: storyId,
      report_id: reportId,
      notification_type: type,
      title,
      message,
      action_path: actionPath
    }
  );
}

async function assignStoryHeavenEntry(connection, { storyId, authorUserId, eligibilityScore }) {
  const schedule = storyHeavenRoundSchedule(new Date(), { nextAfterCutoff: true });
  const round = await ensureStoryHeavenRound(connection, schedule);
  const occupied = await connection.execute(
    `select story_id from storyheaven_entries
      where round_id = :round_id and author_user_id = :author_user_id`,
    { round_id: round.ID, author_user_id: authorUserId }
  );
  if (occupied.rows.length && occupied.rows[0].STORY_ID !== storyId) {
    throw httpError("round_author_entry_exists", 409);
  }
  await connection.execute(
    `merge into storyheaven_entries target
     using (select :round_id round_id, :story_id story_id from dual) source
        on (target.round_id = source.round_id and target.story_id = source.story_id)
     when not matched then insert (
       id, round_id, story_id, author_user_id, eligibility_score
     ) values (
       :id, :round_id, :story_id, :author_user_id, :eligibility_score
     )`,
    {
      id: randomId(),
      round_id: round.ID,
      story_id: storyId,
      author_user_id: authorUserId,
      eligibility_score: eligibilityScore
    }
  );
  return round;
}

function mapStoryHeavenRound(row, entryRows = []) {
  return {
    id: row.ID,
    key: row.ROUND_KEY,
    type: row.ROUND_TYPE || "weekly",
    parentRoundId: row.PARENT_ROUND_ID || null,
    startsAt: row.STARTS_AT,
    submissionCutoffAt: row.SUBMISSION_CUTOFF_AT,
    votingEndsAt: row.VOTING_ENDS_AT,
    auditDeadlineAt: row.AUDIT_DEADLINE_AT,
    resultAt: row.RESULT_AT,
    status: row.ROUND_STATUS,
    winnerStoryId: row.WINNER_STORY_ID || null,
    results: parseJson(row.RESULTS_JSON, null),
    entries: entryRows.map((entry) => ({
      entryId: entry.ID,
      storyId: entry.STORY_ID,
      title: entry.TITLE,
      logline: entry.LOGLINE,
      genre: entry.GENRE,
      coverPath: entry.COVER_PATH || "",
      author: entry.NICKNAME || entry.DISPLAY_NAME || "이야기씨앗",
      status: entry.ENTRY_STATUS,
      eligibilityScore: Number(entry.ELIGIBILITY_SCORE || 0),
      voteCount: Number(entry.VOTE_COUNT ?? entry.VOTE_COUNT_SNAPSHOT ?? 0),
      votedByMe: entry.VOTED_BY_ME === "Y",
      finalRank: entry.FINAL_RANK == null ? null : Number(entry.FINAL_RANK)
    }))
  };
}

async function listMyStoryHeavenStories(userId) {
  return withConnection(async (connection) => {
    const result = await connection.execute(
      `${storyHeavenOwnerSelect()}
        where s.author_user_id = :user_id
        order by s.updated_at desc`,
      { user_id: userId, viewer_user_id: userId }
    );
    return result.rows.map(mapStoryHeavenOwnerStory);
  });
}

async function getStoryHeavenReviewStatus(storyIdValue, user) {
  const storyId = boundedString(storyIdValue, "storyId", 36, { required: true });
  return withConnection(async (connection) => {
    const access = await connection.execute(
      `select author_user_id from storyheaven_stories where id = :story_id`,
      { story_id: storyId }
    );
    if (!access.rows.length) throw httpError("story_not_found", 404);
    if (access.rows[0].AUTHOR_USER_ID !== user.id && !isAdminIdentity(user)) {
      throw httpError("story_access_denied", 403);
    }
    const result = await connection.execute(
      `select * from (
         select batch.id, batch.batch_status, batch.episode_count, batch.completed_count,
                batch.estimated_minutes, batch.public_message, batch.failure_code,
                batch.submitted_at, batch.started_at, batch.completed_at,
                (select count(*) from storyheaven_ai_reviews review
                  where review.batch_id = batch.id) as total_count,
                (select count(*) from storyheaven_ai_reviews review
                  where review.batch_id = batch.id and review.review_status = 'running') as running_count
           from storyheaven_ai_review_batches batch
          where batch.story_id = :story_id
          order by batch.created_at desc
       ) where rownum = 1`,
      { story_id: storyId }
    );
    if (!result.rows.length) {
      return {
        status: "none",
        stage: "not_submitted",
        message: "아직 검수를 요청하지 않았습니다.",
        estimatedMinutes: 0,
        estimateLabel: ""
      };
    }
    return mapStoryHeavenReviewStatus(result.rows[0]);
  });
}

async function listMyStoryHeavenReviewStatuses(userId) {
  return withConnection(async (connection) => {
    const result = await connection.execute(
      `select * from (
         select batch.story_id, batch.id, batch.batch_status, batch.episode_count,
                batch.completed_count, batch.estimated_minutes, batch.public_message,
                batch.failure_code, batch.submitted_at, batch.started_at, batch.completed_at,
                (select count(*) from storyheaven_ai_reviews review
                  where review.batch_id = batch.id) as total_count,
                (select count(*) from storyheaven_ai_reviews review
                  where review.batch_id = batch.id and review.review_status = 'running') as running_count,
                row_number() over (partition by batch.story_id order by batch.created_at desc) as row_rank
           from storyheaven_ai_review_batches batch
           join storyheaven_stories story on story.id = batch.story_id
          where story.author_user_id = :user_id
       ) where row_rank = 1`,
      { user_id: userId }
    );
    return result.rows.map((row) => ({ storyId: row.STORY_ID, ...mapStoryHeavenReviewStatus(row) }));
  });
}

function mapStoryHeavenReviewStatus(row) {
  const status = row.BATCH_STATUS || "queued";
  const stages = {
    queued: "ai_queued",
    running: "ai_running",
    provider_pending: "provider_pending",
    retry_wait: "retry_wait",
    approved: "published",
    changes_required: "changes_required",
    error: "review_error"
  };
  const messages = {
    queued: "기계 검수를 통과했고 AI 검수를 기다리고 있습니다.",
    running: "AI가 원고를 검수하고 있습니다.",
    provider_pending: "AI 검수 연결을 기다리고 있습니다. 원고는 비공개로 안전하게 보관됩니다.",
    retry_wait: "AI 검수를 잠시 후 자동으로 다시 시도합니다.",
    approved: "자동 검수를 통과해 공개되었습니다.",
    changes_required: "검수 결과 수정이 필요한 부분이 있습니다.",
    error: "자동 검수를 완료하지 못했습니다. 원고는 공개되지 않았습니다."
  };
  const estimatedMinutes = Number(row.ESTIMATED_MINUTES || config.storyHeavenAiReviewEstimateMinutes);
  const submittedAt = row.SUBMITTED_AT ? new Date(row.SUBMITTED_AT) : null;
  return {
    batchId: row.ID,
    status,
    stage: stages[status] || "ai_queued",
    message: row.PUBLIC_MESSAGE || messages[status] || messages.queued,
    episodeCount: Number(row.EPISODE_COUNT || 0),
    completedCount: Number(row.COMPLETED_COUNT || 0),
    totalCount: Number(row.TOTAL_COUNT || 0),
    runningCount: Number(row.RUNNING_COUNT || 0),
    estimatedMinutes,
    estimateLabel: storyHeavenReviewEstimateLabel(estimatedMinutes),
    estimatedCompleteAt: submittedAt
      ? new Date(submittedAt.getTime() + estimatedMinutes * 60_000).toISOString()
      : null,
    submittedAt: row.SUBMITTED_AT || null,
    startedAt: row.STARTED_AT || null,
    completedAt: row.COMPLETED_AT || null,
    failureCode: row.FAILURE_CODE || ""
  };
}

function storyHeavenReviewEstimateLabel(minutes) {
  const center = Math.max(1, Number(minutes) || STORYHEAVEN_REVIEW_LIMITS.estimatedMinutes);
  return `보통 ${Math.max(1, center - 1)}~${center + 1}분`;
}

async function estimateStoryHeavenReviewMinutes(connection, episodeCount) {
  const fallback = Math.min(
    120,
    config.storyHeavenAiReviewEstimateMinutes + Math.floor(Math.max(1, episodeCount) / 2)
  );
  const result = await connection.execute(
    `select avg(elapsed_minutes / greatest(1, episode_count)) as minutes_per_episode
       from (
         select (cast(completed_at as date) - cast(started_at as date)) * 1440 as elapsed_minutes,
                episode_count
           from storyheaven_ai_review_batches
          where batch_status in ('approved', 'changes_required')
            and started_at is not null and completed_at is not null
            and completed_at >= systimestamp - interval '30' day
          order by completed_at desc
       ) where rownum <= 30`
  );
  const perEpisode = Number(result.rows?.[0]?.MINUTES_PER_EPISODE || 0);
  if (!Number.isFinite(perEpisode) || perEpisode <= 0) return fallback;
  return Math.max(2, Math.min(120, Math.ceil(1 + perEpisode * Math.max(1, episodeCount))));
}

async function getStoryHeavenStory(storyIdValue, user) {
  const storyId = boundedString(storyIdValue, "storyId", 36, { required: true });
  return withConnection(async (connection) => {
    const result = await connection.execute(
      `${storyHeavenOwnerSelect()}
        where s.id = :story_id`,
      { story_id: storyId, viewer_user_id: user?.id || null }
    );
    if (!result.rows.length) throw httpError("story_not_found", 404);
    const row = result.rows[0];
    const isPublic = isStoryHeavenPublicRow(row);
    const mayReadPrivate = isPublic
      || row.AUTHOR_USER_ID === user?.id
      || isAdminIdentity(user);
    if (!mayReadPrivate) throw httpError("story_not_found", 404);
    const story = mapStoryHeavenOwnerStory(row);
    if (isPublic && row.AUTHOR_USER_ID !== user?.id && !isAdminIdentity(user)) {
      delete story.packet;
      delete story.reviewNote;
    }
    return story;
  });
}

async function listStoryHeavenEpisodes(storyIdValue, user) {
  const storyId = boundedString(storyIdValue, "storyId", 36, { required: true });
  return withConnection(async (connection) => {
    const story = await connection.execute(
      `select s.id, s.author_user_id, s.story_status,
              (select max(serial_control.visibility)
                 from storyheaven_serial_story_controls serial_control
                where serial_control.story_id = s.id) as serial_visibility
         from storyheaven_stories s where s.id = :story_id`,
      { story_id: storyId }
    );
    if (!story.rows.length) throw httpError("story_not_found", 404);
    const isOwner = story.rows[0].AUTHOR_USER_ID === user?.id;
    const mayReadPrivate = isOwner || isAdminIdentity(user);
    if (!isStoryHeavenPublicRow(story.rows[0]) && !mayReadPrivate) throw httpError("story_not_found", 404);

    const result = await connection.execute(
      `select e.id, e.episode_no, e.title, e.public_summary, e.character_count,
              e.paragraph_count, e.estimated_read_minutes, e.episode_status,
              e.current_revision_no, e.view_count, e.published_at, e.updated_at,
              (select count(*) from storyheaven_episode_votes vote_count
                where vote_count.episode_id = e.id
                  and vote_count.vote_type = 'recommend') as recommendation_count,
              (select count(*) from storyheaven_comments comment_count
                where comment_count.episode_id = e.id
                  and comment_count.comment_status = 'active') as comment_count,
              nvl(p.last_character_offset, 0) as last_character_offset,
              nvl(p.completion_rate, 0) as completion_rate
         from storyheaven_episodes e
         left join storyheaven_reading_progress p
           on p.episode_id = e.id and p.user_id = :viewer_user_id
        where e.story_id = :story_id
          and (:may_read_private = 'Y' or e.episode_status = 'published')
        order by e.episode_no asc`,
      {
        story_id: storyId,
        viewer_user_id: user?.id || null,
        may_read_private: mayReadPrivate ? "Y" : "N"
      }
    );
    return result.rows.map(mapStoryHeavenEpisodeSummary);
  });
}

async function getStoryHeavenEpisode(storyIdValue, episodeNoValue, user) {
  const storyId = boundedString(storyIdValue, "storyId", 36, { required: true });
  const episodeNo = requireStoryHeavenEpisodeNo(episodeNoValue);
  return withConnection(async (connection) => {
    const result = await connection.execute(
      `select e.id, e.story_id, e.episode_no, e.title, e.public_summary, e.body_text,
              e.character_count, e.paragraph_count, e.estimated_read_minutes,
              e.preview_character_count, e.episode_status, e.current_revision_no,
              e.view_count, e.published_at, e.updated_at, s.title as story_title,
               s.author_user_id, s.story_status, s.content_origin, p.nickname, p.display_name,
               (select max(serial_control.visibility)
                  from storyheaven_serial_story_controls serial_control
                 where serial_control.story_id = s.id) as serial_visibility,
               (select max(latest.episode_no) from storyheaven_episodes latest
                 where latest.story_id = e.story_id
                   and latest.episode_status = 'published') as latest_published_episode_no,
              nvl(progress.last_character_offset, 0) as last_character_offset,
              nvl(progress.completion_rate, 0) as completion_rate
         from storyheaven_episodes e
         join storyheaven_stories s on s.id = e.story_id
         join webtoon_profiles p on p.user_id = s.author_user_id
         left join storyheaven_reading_progress progress
           on progress.episode_id = e.id and progress.user_id = :viewer_user_id
        where e.story_id = :story_id and e.episode_no = :episode_no`,
      { story_id: storyId, episode_no: episodeNo, viewer_user_id: user?.id || null }
    );
    if (!result.rows.length) throw httpError("episode_not_found", 404);
    const row = result.rows[0];
    const isOwner = row.AUTHOR_USER_ID === user?.id;
    const mayReadPrivate = isOwner || isAdminIdentity(user);
    const isPublic = isStoryHeavenPublicRow(row) && row.EPISODE_STATUS === "published";
    if (!isPublic && !mayReadPrivate) throw httpError("episode_not_found", 404);

    const body = String(row.BODY_TEXT || "");
    const [reactions, recommendation] = await Promise.all([connection.execute(
      `select reaction_type, count(*) as reaction_count,
              max(case when user_id = :viewer_user_id then 1 else 0 end) as reacted_by_me
         from storyheaven_episode_reactions
        where episode_id = :episode_id
        group by reaction_type`,
      { episode_id: row.ID, viewer_user_id: user?.id || null }
    ), loadStoryHeavenEpisodeRecommendation(connection, row, user)]);
    return {
      id: row.ID,
      storyId: row.STORY_ID,
      storyTitle: row.STORY_TITLE,
      episodeNo: Number(row.EPISODE_NO),
      title: row.TITLE,
      summary: row.PUBLIC_SUMMARY || "",
      body,
      characterCount: Number(row.CHARACTER_COUNT || 0),
      paragraphCount: Number(row.PARAGRAPH_COUNT || 0),
      estimatedReadMinutes: Number(row.ESTIMATED_READ_MINUTES || 1),
      status: row.EPISODE_STATUS,
      revisionNo: Number(row.CURRENT_REVISION_NO || 0),
      publishedAt: row.PUBLISHED_AT || null,
      updatedAt: row.UPDATED_AT,
      author: row.NICKNAME || row.DISPLAY_NAME || "이야기씨앗",
      viewCount: Number(row.VIEW_COUNT || 0),
      guestPreview: false,
      loginRequired: false,
      previewCharacters: Number(row.CHARACTER_COUNT || 0),
      totalCharacters: Number(row.CHARACTER_COUNT || 0),
      progress: user ? {
        lastCharacterOffset: Number(row.LAST_CHARACTER_OFFSET || 0),
        completionRate: Number(row.COMPLETION_RATE || 0)
      } : null,
      reactions: Object.fromEntries(STORYHEAVEN_REACTIONS.map((type) => {
        const reaction = reactions.rows.find((item) => item.REACTION_TYPE === type);
        return [type, { count: Number(reaction?.REACTION_COUNT || 0), selected: reaction?.REACTED_BY_ME === 1 }];
      })),
      recommendation
    };
  });
}

async function listStoryHeavenComments({ storyIdValue, episodeNoValue = null, offsetValue = 0, user = null }) {
  const offset = Math.max(0, Math.min(10000, Math.trunc(Number(offsetValue) || 0)));
  const storyId = boundedString(storyIdValue, "storyId", 36, { required: true });
  const episodeNo = episodeNoValue === null || episodeNoValue === undefined
    ? null
    : requireStoryHeavenEpisodeNo(episodeNoValue);

  return withConnection(async (connection) => {
    const scope = await resolveStoryHeavenCommentScope(connection, storyId, episodeNo);
    const scopeBinds = { story_id: storyId, episode_id: scope.episodeId };
    const countResult = await connection.execute(
      `select count(*) as comment_count
         from storyheaven_comments c
        where c.story_id = :story_id
          and ((:episode_id is null and c.episode_id is null) or c.episode_id = :episode_id)
          and c.comment_status = 'active'`,
      scopeBinds
    );
    const result = await connection.execute(
      `with ranked_roots as (
         select id, created_at
           from (
             select c.id, c.created_at
               from storyheaven_comments c
              where c.story_id = :story_id
                and ((:episode_id is null and c.episode_id is null) or c.episode_id = :episode_id)
                and c.parent_comment_id is null
                and (c.comment_status = 'active' or exists (
                  select 1 from storyheaven_comments reply
                   where reply.parent_comment_id = c.id and reply.comment_status = 'active'))
              order by c.created_at desc, c.id desc
              offset :root_offset rows fetch next :root_limit rows only
           )
       )
       select c.id, c.parent_comment_id, c.user_id, c.body_text,
              c.created_at, c.updated_at, c.comment_status, p.nickname, p.display_name,
              root.created_at as root_created_at
         from ranked_roots root
         join storyheaven_comments c
           on c.id = root.id or c.parent_comment_id = root.id
         join webtoon_profiles p on p.user_id = c.user_id
        where (c.id = root.id or c.comment_status = 'active')
        order by root.created_at desc, root.id desc,
                 case when c.parent_comment_id is null then 0 else 1 end,
                 c.created_at asc`,
      { ...scopeBinds, root_offset: offset, root_limit: STORYHEAVEN_COMMENT_LIMITS.rootPageSize + 1 }
    );

    const roots = [];
    const byId = new Map();
    result.rows.forEach((row) => {
      if (row.PARENT_COMMENT_ID) return;
      const comment = mapStoryHeavenComment(row, user);
      comment.replies = [];
      roots.push(comment);
      byId.set(comment.id, comment);
    });
    result.rows.forEach((row) => {
      if (!row.PARENT_COMMENT_ID) return;
      byId.get(row.PARENT_COMMENT_ID)?.replies.push(mapStoryHeavenComment(row, user));
    });

    return {
      comments: roots.slice(0, STORYHEAVEN_COMMENT_LIMITS.rootPageSize),
      nextOffset: roots.length > STORYHEAVEN_COMMENT_LIMITS.rootPageSize ? offset + STORYHEAVEN_COMMENT_LIMITS.rootPageSize : null,
      count: Number(countResult.rows[0]?.COMMENT_COUNT || 0),
      limits: STORYHEAVEN_COMMENT_LIMITS
    };
  });
}

async function createStoryHeavenComment({ storyIdValue, episodeNoValue = null, user, body }) {
  const storyId = boundedString(storyIdValue, "storyId", 36, { required: true });
  const episodeNo = episodeNoValue === null || episodeNoValue === undefined
    ? null
    : requireStoryHeavenEpisodeNo(episodeNoValue);
  const bodyText = boundedString(body?.bodyText, "comment", STORYHEAVEN_COMMENT_LIMITS.max, { required: true });
  const parentCommentId = nullableBoundedString(body?.parentCommentId, "parentCommentId", 36);

  if ([...bodyText].length < STORYHEAVEN_COMMENT_LIMITS.min) {
    throw httpError("comment_too_short", 400);
  }
  if (detectStoryHeavenTextThreat(bodyText)) {
    throw httpError("comment_unsafe_content", 400);
  }
  if (hasCommentProfanity(bodyText)) throw httpError("comment_profanity", 400);
  if ((bodyText.match(/https?:\/\/[^\s]+/giu) || []).length > STORYHEAVEN_COMMENT_LIMITS.maxUrls) {
    throw httpError("comment_too_many_urls", 400);
  }

  return withTransaction(async (connection) => {
    const scope = await resolveStoryHeavenCommentScope(connection, storyId, episodeNo);
    if (parentCommentId) {
      const parent = await connection.execute(
        `select id, parent_comment_id
           from storyheaven_comments
          where id = :parent_comment_id
            and story_id = :story_id
            and nvl(episode_id, '-') = nvl(:episode_id, '-')
            and comment_status = 'active'`,
        { parent_comment_id: parentCommentId, story_id: storyId, episode_id: scope.episodeId }
      );
      if (!parent.rows.length) throw httpError("comment_parent_not_found", 404);
      if (parent.rows[0].PARENT_COMMENT_ID) throw httpError("comment_reply_depth_exceeded", 400);
    }

    const commentId = randomId();
    await connection.execute(
      `insert into storyheaven_comments (
        id, story_id, episode_id, parent_comment_id, user_id, body_text
      ) values (
        :id, :story_id, :episode_id, :parent_comment_id, :user_id, :body_text
      )`,
      {
        id: commentId,
        story_id: storyId,
        episode_id: scope.episodeId,
        parent_comment_id: parentCommentId,
        user_id: user.id,
        body_text: bodyText
      }
    );
    const result = await connection.execute(
      `select c.id, c.parent_comment_id, c.user_id, c.body_text,
              c.created_at, c.updated_at, p.nickname, p.display_name
         from storyheaven_comments c
         join webtoon_profiles p on p.user_id = c.user_id
        where c.id = :id`,
      { id: commentId }
    );
    return {
      comment: mapStoryHeavenComment(result.rows[0], user),
      limits: STORYHEAVEN_COMMENT_LIMITS
    };
  });
}

async function resolveStoryHeavenCommentScope(connection, storyId, episodeNo) {
  const story = await connection.execute(
    `select id
       from storyheaven_stories
      where id = :story_id and story_status = 'published'`,
    { story_id: storyId }
  );
  if (!story.rows.length) throw httpError("story_not_found", 404);
  if (episodeNo === null) return { storyId, episodeId: null, episodeNo: null };

  const episode = await connection.execute(
    `select id
       from storyheaven_episodes
      where story_id = :story_id
        and episode_no = :episode_no
        and episode_status = 'published'`,
    { story_id: storyId, episode_no: episodeNo }
  );
  if (!episode.rows.length) throw httpError("episode_not_found", 404);
  return { storyId, episodeId: episode.rows[0].ID, episodeNo };
}

function mapStoryHeavenComment(row, user) {
  const visible = (!row.COMMENT_STATUS || row.COMMENT_STATUS === "active") && !hasCommentProfanity(row.BODY_TEXT);
  return {
    id: row.ID,
    parentCommentId: row.PARENT_COMMENT_ID || null,
    bodyText: publicCommentBody(row),
    author: visible ? (row.NICKNAME || row.DISPLAY_NAME || "이야기 독자") : "독자",
    canReply: visible,
    canReport: row.COMMENT_STATUS === "active" || !row.COMMENT_STATUS,
    removed: !visible,
    isMine: Boolean(user?.id && row.USER_ID === user.id),
    createdAt: row.CREATED_AT,
    updatedAt: row.UPDATED_AT
  };
}

async function recordStoryHeavenStoryView(storyIdValue, user) {
  const storyId = boundedString(storyIdValue, "storyId", 36, { required: true });
  const counted = !isAdminIdentity(user);
  return withTransaction(async (connection) => {
    const target = await connection.execute(
      `select id from storyheaven_stories
        where id = :story_id and story_status = 'published'`,
      { story_id: storyId }
    );
    if (!target.rows.length) throw httpError("story_not_found", 404);
    if (counted) {
      await connection.execute(
        `update storyheaven_stories
            set view_count = view_count + 1
          where id = :story_id`,
        { story_id: storyId }
      );
    }
    const result = await connection.execute(
      `select view_count from storyheaven_stories where id = :story_id`,
      { story_id: storyId }
    );
    return { storyId, viewCount: Number(result.rows[0].VIEW_COUNT || 0), counted };
  });
}

async function recordStoryHeavenEpisodeView(storyIdValue, episodeNoValue, user) {
  const storyId = boundedString(storyIdValue, "storyId", 36, { required: true });
  const episodeNo = requireStoryHeavenEpisodeNo(episodeNoValue);
  const counted = !isAdminIdentity(user);
  return withTransaction(async (connection) => {
    const target = await connection.execute(
      `select e.id
         from storyheaven_episodes e
         join storyheaven_stories s on s.id = e.story_id
        where e.story_id = :story_id
          and e.episode_no = :episode_no
          and e.episode_status = 'published'
          and s.story_status = 'published'`,
      { story_id: storyId, episode_no: episodeNo }
    );
    if (!target.rows.length) throw httpError("episode_not_found", 404);
    if (counted) {
      await connection.execute(
        `update storyheaven_episodes
            set view_count = view_count + 1
          where id = :episode_id`,
        { episode_id: target.rows[0].ID }
      );
    }
    const result = await connection.execute(
      `select view_count from storyheaven_episodes where id = :episode_id`,
      { episode_id: target.rows[0].ID }
    );
    return {
      storyId,
      episodeNo,
      viewCount: Number(result.rows[0].VIEW_COUNT || 0),
      counted
    };
  });
}

async function createStoryHeavenEpisode(storyIdValue, userId, input, req) {
  const storyId = boundedString(storyIdValue, "storyId", 36, { required: true });
  const validated = await requireStoryHeavenEpisode(input, "draft", req, userId);
  return withTransaction(async (connection) => {
    const story = await connection.execute(
      `select id, story_status from storyheaven_stories
        where id = :story_id and author_user_id = :user_id for update`,
      { story_id: storyId, user_id: userId }
    );
    if (!story.rows.length) throw httpError("story_not_found", 404);
    if (!new Set(["draft", "published"]).has(story.rows[0].STORY_STATUS)) throw httpError("story_not_editable", 409);
    const draftCount = await connection.execute(
      `select count(*) as draft_count from storyheaven_episodes
        where story_id = :story_id and episode_status = 'draft'`,
      { story_id: storyId }
    );
    if (Number(draftCount.rows[0].DRAFT_COUNT || 0) >= STORYHEAVEN_EPISODE_LIMITS.draftsPerSeries) {
      throw httpError("episode_draft_limit_reached", 409);
    }
    const sequence = await connection.execute(
      `select nvl(max(episode_no), 0) + 1 as next_episode_no
         from storyheaven_episodes where story_id = :story_id`,
      { story_id: storyId }
    );
    const episodeNo = Number(sequence.rows[0].NEXT_EPISODE_NO || 1);
    if (episodeNo > STORYHEAVEN_EPISODE_LIMITS.publishedPerSeries) throw httpError("episode_series_limit_reached", 409);
    const episodeId = randomId();
    const hash = hashStoryHeavenEpisode(validated.episode);
    const preview = createStoryHeavenGuestPreview(validated.episode.body);
    await connection.execute(
      `insert into storyheaven_episodes (
        id, story_id, episode_no, title, public_summary, body_text,
        character_count, paragraph_count, estimated_read_minutes,
        preview_character_count, episode_status, current_revision_no
      ) values (
        :id, :story_id, :episode_no, :title, :public_summary, :body_text,
        :character_count, :paragraph_count, :estimated_read_minutes,
        :preview_character_count, 'draft', 1
      )`,
      storyHeavenEpisodeBinds(episodeId, storyId, episodeNo, validated, preview.previewCharacters)
    );
    await insertStoryHeavenEpisodeRevision(connection, episodeId, 1, userId, "draft", validated, hash);
    await insertStoryHeavenActivity(connection, {
      storyId, actorUserId: userId, type: "episode_created", toStatus: "draft",
      details: { episodeId, episodeNo, characterCount: validated.analysis.characterCount }
    });
    return selectStoryHeavenEpisodeForOwner(connection, storyId, episodeNo, userId);
  });
}

async function saveStoryHeavenEpisodeDraft(storyIdValue, episodeNoValue, userId, input, req) {
  const storyId = boundedString(storyIdValue, "storyId", 36, { required: true });
  const episodeNo = requireStoryHeavenEpisodeNo(episodeNoValue);
  const validated = await requireStoryHeavenEpisode(input, "draft", req, userId, episodeNo);
  return withTransaction(async (connection) => {
    const current = await lockStoryHeavenEpisode(connection, storyId, episodeNo, userId);
    if (current.EPISODE_STATUS !== "draft") throw httpError("episode_not_editable", 409);
    const revisionNo = Number(current.CURRENT_REVISION_NO || 0) + 1;
    const preview = createStoryHeavenGuestPreview(validated.episode.body);
    await updateStoryHeavenEpisode(connection, current.ID, validated, preview.previewCharacters, revisionNo, "draft");
    await insertStoryHeavenEpisodeRevision(connection, current.ID, revisionNo, userId, "draft", validated, hashStoryHeavenEpisode(validated.episode));
    return selectStoryHeavenEpisodeForOwner(connection, storyId, episodeNo, userId);
  });
}

async function saveStoryHeavenEpisodeDraftBatch(storyIdValue, userId, input, req) {
  const storyId = boundedString(storyIdValue, "storyId", 36, { required: true });
  if (!Array.isArray(input) || !input.length || input.length > STORYHEAVEN_EPISODE_LIMITS.reviewBatchMax) {
    throw httpError("episode_draft_batch_size_invalid", 400);
  }
  const checked = [];
  for (let index = 0; index < input.length; index += 1) {
    const episodeNo = requireStoryHeavenEpisodeNo(input[index]?.episodeNo);
    try {
      checked.push({
        episodeNo,
        validated: await requireStoryHeavenEpisode(input[index], "draft", req, userId, episodeNo)
      });
    } catch (error) {
      if (Array.isArray(error.details)) {
        error.details = error.details.map((detail) => ({
          ...detail,
          field: `episodes.${index}.${String(detail.field || "body").replace(/^episode\./u, "")}`
        }));
      }
      throw error;
    }
  }
  checked.sort((left, right) => left.episodeNo - right.episodeNo);
  if (new Set(checked.map((item) => item.episodeNo)).size !== checked.length) {
    throw httpError("episode_review_batch_duplicate_number", 400);
  }

  return withTransaction(async (connection) => {
    const story = await connection.execute(
      `select story_status from storyheaven_stories
        where id = :story_id and author_user_id = :user_id for update`,
      { story_id: storyId, user_id: userId }
    );
    if (!story.rows.length) throw httpError("story_not_found", 404);
    if (!new Set(["draft", "published"]).has(story.rows[0].STORY_STATUS)) {
      throw httpError("story_not_editable", 409);
    }
    const existingResult = await connection.execute(
      `select id, episode_no, episode_status, current_revision_no
         from storyheaven_episodes where story_id = :story_id order by episode_no for update`,
      { story_id: storyId }
    );
    const existing = new Map(existingResult.rows.map((row) => [Number(row.EPISODE_NO), row]));
    const currentDraftCount = existingResult.rows.filter((row) => row.EPISODE_STATUS === "draft").length;
    const newCount = checked.filter((item) => !existing.has(item.episodeNo)).length;
    if (currentDraftCount + newCount > STORYHEAVEN_EPISODE_LIMITS.draftsPerSeries) {
      throw httpError("episode_draft_limit_reached", 409);
    }
    let maximumEpisodeNo = Math.max(0, ...existing.keys());
    const output = [];
    for (const item of checked) {
      const current = existing.get(item.episodeNo);
      const preview = createStoryHeavenGuestPreview(item.validated.episode.body);
      if (current) {
        if (current.EPISODE_STATUS !== "draft") throw httpError("episode_not_editable", 409);
        const revisionNo = Number(current.CURRENT_REVISION_NO || 0) + 1;
        await updateStoryHeavenEpisode(connection, current.ID, item.validated, preview.previewCharacters, revisionNo, "draft");
        await insertStoryHeavenEpisodeRevision(
          connection,
          current.ID,
          revisionNo,
          userId,
          "draft",
          item.validated,
          hashStoryHeavenEpisode(item.validated.episode)
        );
      } else {
        if (item.episodeNo !== maximumEpisodeNo + 1) throw httpError("episode_draft_batch_not_sequential", 400);
        maximumEpisodeNo = item.episodeNo;
        const episodeId = randomId();
        await connection.execute(
          `insert into storyheaven_episodes (
            id, story_id, episode_no, title, public_summary, body_text,
            character_count, paragraph_count, estimated_read_minutes,
            preview_character_count, episode_status, current_revision_no
          ) values (
            :id, :story_id, :episode_no, :title, :public_summary, :body_text,
            :character_count, :paragraph_count, :estimated_read_minutes,
            :preview_character_count, 'draft', 1
          )`,
          storyHeavenEpisodeBinds(episodeId, storyId, item.episodeNo, item.validated, preview.previewCharacters)
        );
        await insertStoryHeavenEpisodeRevision(
          connection,
          episodeId,
          1,
          userId,
          "draft",
          item.validated,
          hashStoryHeavenEpisode(item.validated.episode)
        );
        await insertStoryHeavenActivity(connection, {
          storyId,
          actorUserId: userId,
          type: "episode_created",
          toStatus: "draft",
          details: { episodeId, episodeNo: item.episodeNo, characterCount: item.validated.analysis.characterCount }
        });
      }
      output.push(await selectStoryHeavenEpisodeForOwner(connection, storyId, item.episodeNo, userId));
    }
    return output;
  });
}

async function submitStoryHeavenEpisode(storyIdValue, episodeNoValue, user, input, req) {
  const storyId = boundedString(storyIdValue, "storyId", 36, { required: true });
  const episodeNo = requireStoryHeavenEpisodeNo(episodeNoValue);
  const story = await getStoryHeavenStory(storyId, user);
  if (story.status !== "published") throw httpError("use_story_batch_submission", 409);
  const result = await submitStoryHeavenStory(storyId, user, {
    packet: story.packet,
    episodes: [{ episodeNo, ...input }]
  }, req);
  return result.episode;
}

async function listStoryHeavenEpisodeSubmissions() {
  return withConnection(async (connection) => {
    const result = await connection.execute(
      `select e.id, e.story_id, e.episode_no, e.title, e.public_summary, e.body_text,
              e.character_count, e.paragraph_count, e.estimated_read_minutes,
              e.episode_status, e.current_revision_no, e.submitted_at, e.updated_at,
              s.title as story_title, s.author_user_id,
              p.nickname, p.display_name
         from storyheaven_episodes e
         join storyheaven_stories s on s.id = e.story_id
         join webtoon_profiles p on p.user_id = s.author_user_id
        where e.episode_status = 'moderation'
          and not exists (
            select 1 from storyheaven_ai_reviews automated
             where automated.target_type = 'episode'
               and automated.target_id = e.id
               and automated.revision_no = e.current_revision_no
               and automated.review_status in ('queued', 'running', 'provider_pending', 'retry_wait')
          )
        order by e.submitted_at asc`
    );
    return result.rows.map((row) => ({
      ...mapStoryHeavenEpisodeSummary(row),
      storyId: row.STORY_ID,
      storyTitle: row.STORY_TITLE,
      authorUserId: row.AUTHOR_USER_ID,
      author: row.NICKNAME || row.DISPLAY_NAME || "이야기씨앗",
      body: String(row.BODY_TEXT || ""),
      submittedAt: row.SUBMITTED_AT
    }));
  });
}

async function reviewStoryHeavenEpisodeSubmission(episodeIdValue, adminUserId, input) {
  const episodeId = boundedString(episodeIdValue, "episodeId", 36, { required: true });
  const decision = boundedString(input.decision, "decision", 30, { required: true });
  if (!new Set(["approved", "changes_requested", "rejected"]).has(decision)) {
    throw httpError("invalid_review_decision", 400);
  }
  const note = boundedString(input.note || "", "reviewNote", 1000, { required: decision !== "approved" });
  const nextStatus = decision === "approved" ? "published" : decision === "changes_requested" ? "draft" : "archived";
  return withTransaction(async (connection) => {
    const current = await connection.execute(
      `select e.id, e.story_id, e.episode_no, e.episode_status, e.current_revision_no,
              s.author_user_id
         from storyheaven_episodes e join storyheaven_stories s on s.id = e.story_id
        where e.id = :episode_id for update`,
      { episode_id: episodeId }
    );
    if (!current.rows.length) throw httpError("episode_not_found", 404);
    const episode = current.rows[0];
    if (episode.EPISODE_STATUS !== "moderation") throw httpError("episode_not_in_moderation", 409);
    await connection.execute(
      `update storyheaven_episodes
          set episode_status = :episode_status, review_decision = :review_decision,
              review_note = :review_note, reviewed_at = systimestamp,
              reviewed_by = :reviewed_by,
              published_at = case when :review_decision = 'approved' then systimestamp else published_at end,
              updated_at = systimestamp
        where id = :episode_id`,
      {
        episode_id: episodeId, episode_status: nextStatus,
        review_decision: decision, review_note: note || null, reviewed_by: adminUserId
      }
    );
    await insertStoryHeavenActivity(connection, {
      storyId: episode.STORY_ID, actorUserId: adminUserId, type: "episode_reviewed",
      fromStatus: "moderation", toStatus: nextStatus,
      details: { episodeId, episodeNo: Number(episode.EPISODE_NO), decision, note }
    });
    await insertStoryHeavenNotification(connection, {
      userId: episode.AUTHOR_USER_ID,
      storyId: episode.STORY_ID,
      type: "episode_review_result",
      title: `${Number(episode.EPISODE_NO)}화 검수 결과`,
      message: decision === "approved" ? "회차가 공개되었습니다." : note,
      actionPath: `/storyheaven/write/?id=${encodeURIComponent(episode.STORY_ID)}`
    });
    const selected = await connection.execute(
      `select e.id, e.episode_no, e.title, e.public_summary, e.character_count,
              e.paragraph_count, e.estimated_read_minutes, e.episode_status,
              e.current_revision_no, e.published_at, e.updated_at
         from storyheaven_episodes e where e.id = :episode_id`,
      { episode_id: episodeId }
    );
    return mapStoryHeavenEpisodeSummary(selected.rows[0]);
  });
}

async function saveStoryHeavenReadingProgress(storyIdValue, userId, input) {
  const storyId = boundedString(storyIdValue, "storyId", 36, { required: true });
  const episodeNo = requireStoryHeavenEpisodeNo(input.episodeNo);
  return withTransaction(async (connection) => {
    const episode = await connection.execute(
      `select e.id, e.character_count from storyheaven_episodes e
        join storyheaven_stories s on s.id = e.story_id
       where e.story_id = :story_id and e.episode_no = :episode_no
         and e.episode_status = 'published' and s.story_status = 'published'`,
      { story_id: storyId, episode_no: episodeNo }
    );
    if (!episode.rows.length) throw httpError("episode_not_found", 404);
    const total = Math.max(1, Number(episode.rows[0].CHARACTER_COUNT || 1));
    const offset = clampInt(input.lastCharacterOffset, 0, total, 0);
    const completionRate = Math.min(1, Number((offset / total).toFixed(4)));
    await connection.execute(
      `merge into storyheaven_reading_progress target
       using (select :user_id user_id, :story_id story_id from dual) source
          on (target.user_id = source.user_id and target.story_id = source.story_id)
       when matched then update set
         episode_id = :episode_id, last_character_offset = :last_character_offset,
         completion_rate = :completion_rate,
         completed_at = case when :completion_rate >= 0.95 then systimestamp else null end,
         updated_at = systimestamp
       when not matched then insert (
         user_id, story_id, episode_id, last_character_offset, completion_rate, completed_at
       ) values (
         :user_id, :story_id, :episode_id, :last_character_offset, :completion_rate,
         case when :completion_rate >= 0.95 then systimestamp else null end
       )`,
      {
        user_id: userId, story_id: storyId, episode_id: episode.rows[0].ID,
        last_character_offset: offset, completion_rate: completionRate
      }
    );
    return { storyId, episodeNo, lastCharacterOffset: offset, completionRate };
  });
}

async function setStoryHeavenEpisodeReaction(storyIdValue, episodeNoValue, userId, input) {
  const storyId = boundedString(storyIdValue, "storyId", 36, { required: true });
  const episodeNo = requireStoryHeavenEpisodeNo(episodeNoValue);
  const reactionType = boundedString(input.reactionType, "reactionType", 30, { required: true });
  if (!STORYHEAVEN_REACTIONS.includes(reactionType)) throw httpError("invalid_episode_reaction", 400);
  const selected = input.selected !== false;
  return withTransaction(async (connection) => {
    const episode = await connection.execute(
      `select e.id from storyheaven_episodes e join storyheaven_stories s on s.id = e.story_id
        where e.story_id = :story_id and e.episode_no = :episode_no
          and e.episode_status = 'published' and s.story_status = 'published'`,
      { story_id: storyId, episode_no: episodeNo }
    );
    if (!episode.rows.length) throw httpError("episode_not_found", 404);
    if (selected) {
      await connection.execute(
        `merge into storyheaven_episode_reactions target
         using (select :episode_id episode_id, :user_id user_id, :reaction_type reaction_type from dual) source
            on (target.episode_id = source.episode_id and target.user_id = source.user_id and target.reaction_type = source.reaction_type)
         when not matched then insert (episode_id, user_id, reaction_type)
         values (:episode_id, :user_id, :reaction_type)`,
        { episode_id: episode.rows[0].ID, user_id: userId, reaction_type: reactionType }
      );
    } else {
      await connection.execute(
        `delete from storyheaven_episode_reactions
          where episode_id = :episode_id and user_id = :user_id and reaction_type = :reaction_type`,
        { episode_id: episode.rows[0].ID, user_id: userId, reaction_type: reactionType }
      );
    }
      const counts = await connection.execute(
        `select reaction_type, count(*) as reaction_count,
                max(case when user_id = :user_id then 1 else 0 end) as is_selected
           from storyheaven_episode_reactions
          where episode_id = :episode_id group by reaction_type`,
        { episode_id: episode.rows[0].ID, user_id: userId }
      );
      return Object.fromEntries(STORYHEAVEN_REACTIONS.map((type) => [
        type,
        {
          count: Number(counts.rows.find((item) => item.REACTION_TYPE === type)?.REACTION_COUNT || 0),
          selected: Number(counts.rows.find((item) => item.REACTION_TYPE === type)?.IS_SELECTED || 0) === 1
        }
      ]));
  });
}

async function setStoryHeavenEpisodeRecommendation(storyIdValue, episodeNoValue, user, input) {
  if (isAdminIdentity(user)) throw httpError("admin_episode_vote_not_allowed", 403);
  const storyId = boundedString(storyIdValue, "storyId", 36, { required: true });
  const episodeNo = requireStoryHeavenEpisodeNo(episodeNoValue);
  const voteType = boundedString(input.voteType, "voteType", 20, { required: true });
  if (!new Set(["recommend", "not_recommend"]).has(voteType)) {
    throw httpError("invalid_episode_recommendation", 400);
  }
  const recommendation = await withTransaction(async (connection) => {
    const episode = await connection.execute(
      `select e.id, e.story_id, e.episode_no, s.content_origin,
              (select max(latest.episode_no) from storyheaven_episodes latest
                where latest.story_id = e.story_id
                  and latest.episode_status = 'published') as latest_published_episode_no
         from storyheaven_episodes e
         join storyheaven_stories s on s.id = e.story_id
        where e.story_id = :story_id and e.episode_no = :episode_no
          and e.episode_status = 'published' and s.story_status = 'published'`,
      { story_id: storyId, episode_no: episodeNo }
    );
    if (!episode.rows.length) throw httpError("episode_not_found", 404);
    const row = episode.rows[0];
    await connection.execute(
      `merge into storyheaven_episode_votes target
       using (select :episode_id episode_id, :user_id user_id from dual) source
          on (target.episode_id = source.episode_id and target.user_id = source.user_id)
       when matched then update set target.vote_type = :vote_type, target.updated_at = systimestamp
       when not matched then insert (episode_id, user_id, vote_type)
       values (:episode_id, :user_id, :vote_type)`,
      { episode_id: row.ID, user_id: user.id, vote_type: voteType }
    );
    return loadStoryHeavenEpisodeRecommendation(connection, row, user);
  });

  if (
    config.storyHeavenSerialEngineEnabled
    && recommendation.autoContinuationEligible
    && recommendation.isLatestPublished
    && recommendation.recommend.count >= STORYHEAVEN_CONTINUATION_POLICY.recommendationThreshold
    && !recommendation.continuation
  ) {
    try {
      recommendation.continuation = await storyHeavenSerialService.requestContinuation(
        storyId,
        episodeNo,
        { requestedBy: user.id, triggerType: "reader_threshold" }
      );
      recommendation.canRequestNext = false;
    } catch (error) {
      console.error("[storyheaven] recommendation continuation failed", error?.message || error);
      recommendation.continuationRetryPending = true;
    }
  }
  return recommendation;
}

async function loadStoryHeavenEpisodeRecommendation(connection, episodeRow, user) {
  const [votes, continuationResult, serialResult] = await Promise.all([
    connection.execute(
      `select vote_type, count(*) as vote_count,
              max(case when user_id = :viewer_user_id then 1 else 0 end) as selected_by_me
         from storyheaven_episode_votes
        where episode_id = :episode_id
        group by vote_type`,
      { episode_id: episodeRow.ID, viewer_user_id: user?.id || null }
    ),
    connection.execute(
      `select * from (
         select request_status, trigger_type, target_episode_no, recommendation_count,
                run_id, created_at, updated_at
           from storyheaven_serial_continuations
          where story_id = :story_id and source_episode_no = :source_episode_no
          order by created_at desc
       ) where rownum = 1`,
      { story_id: episodeRow.STORY_ID, source_episode_no: episodeRow.EPISODE_NO }
    ),
    connection.execute(
      `select count(*) as serial_count
         from storyheaven_serial_runs serial_run
         join storyheaven_serial_schedules schedule on schedule.id = serial_run.schedule_id
        where serial_run.story_id = :story_id
          and serial_run.episode_no = :episode_no
          and serial_run.run_type = 'episode'
          and serial_run.run_status = 'published'
          and schedule.schedule_status = 'active'`,
      { story_id: episodeRow.STORY_ID, episode_no: episodeRow.EPISODE_NO }
    )
  ]);
  const vote = (type) => {
    const row = votes.rows.find((item) => item.VOTE_TYPE === type);
    return {
      count: Number(row?.VOTE_COUNT || 0),
      selected: Number(row?.SELECTED_BY_ME || 0) === 1
    };
  };
  const recommendation = vote("recommend");
  const notRecommend = vote("not_recommend");
  const continuation = continuationResult.rows[0]
    ? mapStoryHeavenContinuation(continuationResult.rows[0])
    : null;
  const episodeNo = Number(episodeRow.EPISODE_NO);
  const isLatestPublished = Number(episodeRow.LATEST_PUBLISHED_EPISODE_NO || 0) === episodeNo;
  const autoContinuationEligible = episodeRow.CONTENT_ORIGIN === "admin_seed"
    && Number(serialResult.rows[0]?.SERIAL_COUNT || 0) > 0
    && episodeNo >= STORYHEAVEN_CONTINUATION_POLICY.initialEpisodeCount;
  const operatorAvailable = Boolean(isAdminIdentity(user) && autoContinuationEligible && isLatestPublished);
  return {
    recommend: recommendation,
    notRecommend,
    canVote: Boolean(user && !isAdminIdentity(user)),
    isLatestPublished,
    autoContinuationEligible,
    operatorAvailable,
    canRequestNext: operatorAvailable && !continuation,
    initialEpisodeCount: STORYHEAVEN_CONTINUATION_POLICY.initialEpisodeCount,
    threshold: STORYHEAVEN_CONTINUATION_POLICY.recommendationThreshold,
    targetEpisodeNo: episodeNo + 1,
    continuation
  };
}

function mapStoryHeavenContinuation(row) {
  return {
    status: row.REQUEST_STATUS,
    triggerType: row.TRIGGER_TYPE,
    targetEpisodeNo: Number(row.TARGET_EPISODE_NO),
    recommendationCount: Number(row.RECOMMENDATION_COUNT || 0),
    runId: row.RUN_ID || null,
    createdAt: row.CREATED_AT,
    updatedAt: row.UPDATED_AT
  };
}

async function createStoryHeavenDraft(userId, input) {
  const validated = requireStoryHeavenPacket(input, "draft");
  const storyId = randomId();
  const revisionNo = 1;
  const slug = storyHeavenSlug(validated.packet.title);
  const hash = hashStoryHeavenPacket(validated.packet);

  return withTransaction(async (connection) => {
    const drafts = await connection.execute(
      `select count(*) as draft_count
         from storyheaven_stories
        where author_user_id = :user_id and story_status = 'draft'`,
      { user_id: userId }
    );
    if (Number(drafts.rows[0].DRAFT_COUNT || 0) >= 10) {
      throw httpError("story_draft_limit_reached", 409);
    }

    await connection.execute(
      `insert into storyheaven_stories (
        id, slug, author_user_id, title, logline, public_synopsis,
        protagonist_goal, obstacle_stakes, genre, secondary_genre, genres_json, tags_json,
        content_rating, rating_detail, content_origin, ai_disclosure_version, competition_eligible,
        story_status, current_revision_no, review_decision
      ) values (
        :id, :slug, :author_user_id, :title, :logline, :public_synopsis,
        :protagonist_goal, :obstacle_stakes, :genre, :secondary_genre, :genres_json, :tags_json,
        :content_rating, :rating_detail, :content_origin, :ai_disclosure_version, 'N',
        'draft', :current_revision_no, 'none'
      )`,
      storyHeavenStoryBinds(storyId, slug, userId, validated.packet, revisionNo)
    );
    await insertStoryHeavenRevision(connection, {
      storyId,
      revisionNo,
      actorUserId: userId,
      kind: "draft",
      packet: validated.packet,
      hash
    });
    await insertStoryHeavenActivity(connection, {
      storyId,
      actorUserId: userId,
      type: "draft_created",
      toStatus: "draft",
      details: { revisionNo, totalLength: validated.totalLength }
    });
    return selectStoryHeavenOwnerStory(connection, storyId, userId);
  });
}

async function saveStoryHeavenDraft(storyIdValue, userId, input) {
  const storyId = boundedString(storyIdValue, "storyId", 36, { required: true });
  const validated = requireStoryHeavenPacket(input, "draft");
  return withTransaction(async (connection) => {
    const current = await lockStoryHeavenStory(connection, storyId, userId);
    if (current.STORY_STATUS !== "draft") {
      throw httpError("story_not_editable", 409);
    }
    const revisionNo = Number(current.CURRENT_REVISION_NO || 0) + 1;
    const hash = hashStoryHeavenPacket(validated.packet);
    await updateStoryHeavenCurrentPacket(connection, storyId, validated.packet, revisionNo, {
      reviewDecision: current.REVIEW_DECISION === "changes_requested" ? "none" : current.REVIEW_DECISION,
      reviewNote: current.REVIEW_DECISION === "changes_requested" ? null : current.REVIEW_NOTE
    });
    await insertStoryHeavenRevision(connection, {
      storyId,
      revisionNo,
      actorUserId: userId,
      kind: "draft",
      packet: validated.packet,
      hash
    });
    await insertStoryHeavenActivity(connection, {
      storyId,
      actorUserId: userId,
      type: "draft_saved",
      fromStatus: "draft",
      toStatus: "draft",
      details: { revisionNo, totalLength: validated.totalLength }
    });
    return selectStoryHeavenOwnerStory(connection, storyId, userId);
  });
}

async function submitStoryHeavenStory(storyIdValue, user, input, req) {
  const storyId = boundedString(storyIdValue, "storyId", 36, { required: true });
  const submittedEpisodes = Array.isArray(input.episodes)
    ? input.episodes
    : [{ episodeNo: input.episodeNo || 1, ...(input.episode || {}) }];
  if (!submittedEpisodes.length || submittedEpisodes.length > STORYHEAVEN_EPISODE_LIMITS.reviewBatchMax) {
    throw httpError("episode_review_batch_size_invalid", 400);
  }
  const episodeNumbers = submittedEpisodes.map((item) => requireStoryHeavenEpisodeNo(item.episodeNo));
  if (new Set(episodeNumbers).size !== episodeNumbers.length) {
    throw httpError("episode_review_batch_duplicate_number", 400);
  }
  const sortedNumbers = [...episodeNumbers].sort((left, right) => left - right);
  if (sortedNumbers.some((number, index) => index > 0 && number !== sortedNumbers[index - 1] + 1)) {
    throw httpError("episode_review_batch_not_sequential", 400);
  }
  const validatedEpisodes = [];
  for (let index = 0; index < submittedEpisodes.length; index += 1) {
    const episodeNo = episodeNumbers[index];
    try {
      validatedEpisodes.push({
        episodeNo,
        validated: await requireStoryHeavenEpisode(submittedEpisodes[index], "submit", req, user.id, episodeNo)
      });
    } catch (error) {
      if (Array.isArray(error.details)) {
        error.details = error.details.map((detail) => ({
          ...detail,
          field: `episodes.${index}.${String(detail.field || "body").replace(/^episode\./u, "")}`
        }));
      }
      throw error;
    }
  }
  const validated = requireStoryHeavenPacket(input.packet || {}, "submit", validatedEpisodes[0].validated.episode.body);
  const consent = input.consents && typeof input.consents === "object" ? input.consents : {};
  const requiredConsents = ["display", "originality", "adult"];

  return withTransaction(async (connection) => {
    const current = await lockStoryHeavenStory(connection, storyId, user.id);
    const initialPublication = current.STORY_STATUS === "draft";
    if (!new Set(["draft", "published"]).has(current.STORY_STATUS)) {
      throw httpError("story_not_submittable", 409);
    }
    if (initialPublication) {
      const missing = requiredConsents.filter((name) => consent[name] !== true);
      if (missing.length) {
        const error = httpError("story_consent_required", 400);
        error.details = missing.map((field) => ({ field: `consents.${field}`, code: "story_consent_required" }));
        throw error;
      }
    }

    const recentBatches = await connection.execute(
      `select count(*) as batch_count
         from storyheaven_ai_review_batches
        where author_user_id = :author_user_id
          and created_at > systimestamp - interval '1' hour`,
      { author_user_id: user.id }
    );
    if (Number(recentBatches.rows[0].BATCH_COUNT || 0) >= STORYHEAVEN_REVIEW_LIMITS.batchesPerHour) {
      throw httpError("story_review_rate_limited", 429);
    }
    const activeBatches = await connection.execute(
      `select count(*) as batch_count
         from storyheaven_ai_review_batches
        where author_user_id = :author_user_id
          and batch_status in ('queued', 'running', 'provider_pending', 'retry_wait')`,
      { author_user_id: user.id }
    );
    if (Number(activeBatches.rows[0].BATCH_COUNT || 0) > 0) {
      throw httpError("story_review_already_in_progress", 409);
    }

    const lockedEpisodes = [];
    const hashes = new Set();
    for (const item of validatedEpisodes) {
      const currentEpisode = await lockStoryHeavenEpisode(connection, storyId, item.episodeNo, user.id);
      if (currentEpisode.EPISODE_STATUS !== "draft") throw httpError("episode_not_submittable", 409);
      const episodeHash = hashStoryHeavenEpisode(item.validated.episode);
      if (hashes.has(episodeHash)) throw httpError("episode_review_batch_duplicate_content", 400);
      hashes.add(episodeHash);
      const duplicate = await connection.execute(
        `select count(*) as duplicate_count
           from storyheaven_episode_revisions revision
           join storyheaven_episodes episode on episode.id = revision.episode_id
           join storyheaven_stories story on story.id = episode.story_id
          where revision.content_hash = :content_hash
            and story.author_user_id = :author_user_id
            and episode.id <> :episode_id`,
        { content_hash: episodeHash, author_user_id: user.id, episode_id: currentEpisode.ID }
      );
      if (Number(duplicate.rows[0].DUPLICATE_COUNT || 0) > 0) {
        throw httpError("episode_duplicate_manuscript", 409);
      }
      lockedEpisodes.push({ ...item, current: currentEpisode, hash: episodeHash });
    }

    const revisionNo = initialPublication
      ? Number(current.CURRENT_REVISION_NO || 0) + 1
      : Number(current.CURRENT_REVISION_NO || 0);
    const hash = hashStoryHeavenPacket(validated.packet);
    if (initialPublication) {
      await updateStoryHeavenCurrentPacket(connection, storyId, validated.packet, revisionNo, {
        reviewDecision: "pending",
        reviewNote: null
      });
      await insertStoryHeavenRevision(connection, {
        storyId,
        revisionNo,
        actorUserId: user.id,
        kind: "submit",
        packet: validated.packet,
        hash
      });
      await connection.execute(
        `update storyheaven_stories
            set story_status = 'moderation',
                submitted_revision_no = :revision_no,
                submitted_at = systimestamp,
                reviewed_at = null,
                reviewed_by = null,
                review_decision = 'pending',
                review_note = null,
                eligibility_score = null,
                rights_confirmed = 'Y',
                adult_confirmed = 'Y',
                competition_eligible = 'N'
          where id = :story_id`,
        { story_id: storyId, revision_no: revisionNo }
      );
      for (const type of [...requiredConsents, "training"]) {
        await upsertStoryHeavenConsent(connection, {
          storyId,
          userId: user.id,
          type,
          accepted: consent[type] === true,
          hash
        });
      }
    }

    const batchId = randomId();
    const queueStatus = storyHeavenAiReviewConfigured ? "queued" : "provider_pending";
    const estimatedMinutes = await estimateStoryHeavenReviewMinutes(connection, lockedEpisodes.length);
    await connection.execute(
      `insert into storyheaven_ai_review_batches (
        id, story_id, author_user_id, story_revision_no, batch_status,
        episode_count, estimated_minutes, provider_name, model_name,
        public_message, next_attempt_at
      ) values (
        :id, :story_id, :author_user_id, :story_revision_no, :batch_status,
        :episode_count, :estimated_minutes, :provider_name, :model_name,
        :public_message, systimestamp
      )`,
      {
        id: batchId,
        story_id: storyId,
        author_user_id: user.id,
        story_revision_no: revisionNo,
        batch_status: queueStatus,
        episode_count: lockedEpisodes.length,
        estimated_minutes: estimatedMinutes,
        provider_name: config.storyHeavenAiReviewProvider,
        model_name: config.storyHeavenAiReviewModel || null,
        public_message: storyHeavenAiReviewConfigured ? "AI 검수를 기다리고 있습니다." : "AI 검수 연결을 기다리고 있습니다."
      }
    );

    if (initialPublication) {
      await insertStoryHeavenAiReview(connection, {
        batchId,
        storyId,
        targetType: "story",
        targetId: storyId,
        revisionNo,
        inputHash: hash,
        status: queueStatus
      });
    }

    const outputEpisodes = [];
    for (const item of lockedEpisodes) {
      const episodeRevisionNo = Number(item.current.CURRENT_REVISION_NO || 0) + 1;
      const preview = createStoryHeavenGuestPreview(item.validated.episode.body);
      await updateStoryHeavenEpisode(
        connection,
        item.current.ID,
        item.validated,
        preview.previewCharacters,
        episodeRevisionNo,
        "moderation"
      );
      await connection.execute(
        `update storyheaven_episodes set submitted_at = systimestamp where id = :episode_id`,
        { episode_id: item.current.ID }
      );
      await insertStoryHeavenEpisodeRevision(
        connection,
        item.current.ID,
        episodeRevisionNo,
        user.id,
        "submit",
        item.validated,
        item.hash
      );
      await insertStoryHeavenAiReview(connection, {
        batchId,
        storyId,
        targetType: "episode",
        targetId: item.current.ID,
        revisionNo: episodeRevisionNo,
        inputHash: item.hash,
        status: queueStatus
      });
      await insertStoryHeavenActivity(connection, {
        storyId,
        actorUserId: user.id,
        type: "episode_submitted",
        fromStatus: "draft",
        toStatus: "moderation",
        details: {
          batchId,
          episodeId: item.current.ID,
          episodeNo: item.episodeNo,
          characterCount: item.validated.analysis.characterCount
        }
      });
      outputEpisodes.push(await selectStoryHeavenEpisodeForOwner(connection, storyId, item.episodeNo, user.id));
    }

    await insertStoryHeavenActivity(connection, {
      storyId,
      actorUserId: user.id,
      type: "automated_review_queued",
      fromStatus: current.STORY_STATUS,
      toStatus: initialPublication ? "moderation" : "published",
      details: { batchId, revisionNo, episodeCount: lockedEpisodes.length, estimatedMinutes, queueStatus }
    });

    return {
      story: await selectStoryHeavenOwnerStory(connection, storyId, user.id),
      episode: outputEpisodes[0],
      episodes: outputEpisodes,
      review: {
        batchId,
        status: queueStatus,
        stage: queueStatus === "queued" ? "ai_queued" : "provider_pending",
        episodeCount: lockedEpisodes.length,
        completedCount: 0,
        estimatedMinutes,
        estimateLabel: storyHeavenReviewEstimateLabel(estimatedMinutes)
      }
    };
  });
}

async function processNextStoryHeavenAiReview() {
  if (storyHeavenReviewWorkerBusy || !storyHeavenInternalReviewEnabled) return false;
  storyHeavenReviewWorkerBusy = true;
  let job = null;
  try {
    job = await claimStoryHeavenAiReview();
    if (!job) return false;
    const payload = await loadStoryHeavenAiReviewPayload(job);
    const review = await requestStoryHeavenAiReview(payload);
    await completeStoryHeavenAiReview(job, review);
    return true;
  } catch (error) {
    if (job) await failStoryHeavenAiReview(job, error).catch((failure) => {
      console.error("[storyheaven] failed to record AI review error", failure?.message || failure);
    });
    return false;
  } finally {
    storyHeavenReviewWorkerBusy = false;
  }
}

async function claimStoryHeavenAiReview({ batchId = null, workerId = null, leaseId = null } = {}) {
  return withTransaction(async (connection) => {
    const result = await connection.execute(
      `select * from (
         select review.id, review.batch_id, review.story_id, review.target_type,
                review.target_id, review.revision_no, review.input_hash,
                review.attempt_count, review.review_status
           from storyheaven_ai_reviews review
           join storyheaven_ai_review_batches batch on batch.id = review.batch_id
          where review.review_status in ('queued', 'provider_pending', 'retry_wait')
            and (review.next_attempt_at is null or review.next_attempt_at <= systimestamp)
            and batch.batch_status not in ('approved', 'changes_required', 'error')
            and (:batch_id is null or review.batch_id = :batch_id)
          order by review.created_at asc
       ) where rownum = 1`,
      { batch_id: batchId }
    );
    if (!result.rows.length) return null;
    const row = result.rows[0];
    const updated = await connection.execute(
      `update storyheaven_ai_reviews
          set review_status = 'running', attempt_count = attempt_count + 1,
              started_at = coalesce(started_at, systimestamp),
              next_attempt_at = null, failure_code = null,
              lease_id = :lease_id, worker_id = :worker_id,
              lease_expires_at = case when :lease_id is null then null
                else systimestamp + numtodsinterval(:lease_seconds, 'SECOND') end,
              updated_at = systimestamp
        where id = :id and review_status in ('queued', 'provider_pending', 'retry_wait')`,
      {
        id: row.ID,
        lease_id: leaseId,
        worker_id: workerId,
        lease_seconds: config.storyHeavenAiReviewLeaseSeconds
      }
    );
    if (Number(updated.rowsAffected || 0) !== 1) return null;
    await connection.execute(
      `update storyheaven_ai_review_batches
          set batch_status = 'running', started_at = coalesce(started_at, systimestamp),
              public_message = 'AI가 원고를 검수하고 있습니다.',
              failure_code = null, updated_at = systimestamp
        where id = :batch_id and batch_status not in ('approved', 'changes_required', 'error')`,
      { batch_id: row.BATCH_ID }
    );
    return {
      id: row.ID,
      batchId: row.BATCH_ID,
      storyId: row.STORY_ID,
      targetType: row.TARGET_TYPE,
      targetId: row.TARGET_ID,
      revisionNo: Number(row.REVISION_NO),
      inputHash: row.INPUT_HASH,
      attemptCount: Number(row.ATTEMPT_COUNT || 0) + 1,
      leaseId,
      workerId
    };
  });
}

async function claimStoryHeavenAiReviewChunk({ workerId, limit }) {
  await releaseExpiredStoryHeavenAiReviewLeases();
  const leaseId = randomId();
  const first = await claimStoryHeavenAiReview({ workerId, leaseId });
  if (!first) return { leaseId: null, jobs: [] };

  const jobs = [first];
  while (jobs.length < limit) {
    const next = await claimStoryHeavenAiReview({
      batchId: first.batchId,
      workerId,
      leaseId
    });
    if (!next) break;
    jobs.push(next);
  }

  const payloads = [];
  for (const job of jobs) {
    payloads.push({
      id: job.id,
      inputHash: job.inputHash,
      targetType: job.targetType,
      attemptCount: job.attemptCount,
      payload: await loadStoryHeavenAiReviewPayload(job)
    });
  }
  return {
    leaseId,
    leaseSeconds: config.storyHeavenAiReviewLeaseSeconds,
    jobs: payloads
  };
}

async function completeStoryHeavenAiReviewChunk({ workerId, leaseId, results }) {
  if (!results.length || results.length > config.storyHeavenAiReviewWorkerBatchSize) {
    throw httpError("invalid_review_result_count", 400);
  }
  const normalized = [];
  const ids = new Set();
  for (const item of results) {
    const id = boundedString(item?.id, "reviewId", 36, { required: true });
    const inputHash = String(item?.inputHash || "").trim().toLowerCase();
    if (!/^[a-f0-9]{64}$/u.test(inputHash)) throw httpError("invalid_review_input_hash", 400);
    if (ids.has(id)) throw httpError("duplicate_review_result", 400);
    ids.add(id);
    const parsed = parseStoryHeavenAiReview(item?.review || item);
    if (!parsed.ok) throw httpError(parsed.error, 400);
    let review = parsed.review;
    if (review.decision === "approved" && review.score < 65) {
      review = {
        ...review,
        decision: "changes_required",
        categories: [...new Set([...review.categories, "minimum_quality"])],
        reason: "공개 기준 점수가 부족합니다. 장면의 흐름과 원고 완성도를 보강해주세요."
      };
    }
    const confidence = Math.round(Number(item?.confidence ?? 100));
    if (!Number.isInteger(confidence) || confidence < 0 || confidence > 100) {
      throw httpError("invalid_review_confidence", 400);
    }
    normalized.push({
      id,
      inputHash,
      review,
      confidence,
      model: boundedString(item?.model || config.storyHeavenAiReviewModel, "model", 160, { required: true }),
      tier: new Set(["primary", "secondary"]).has(item?.tier) ? item.tier : "primary",
      audit: Array.isArray(item?.audit) ? item.audit.slice(0, 2) : []
    });
  }

  const batchIds = await withTransaction(async (connection) => {
    const leased = await connection.execute(
      `select id, batch_id, input_hash
         from storyheaven_ai_reviews
        where lease_id = :lease_id and worker_id = :worker_id and review_status = 'running'
        for update`,
      { lease_id: leaseId, worker_id: workerId }
    );
    if (leased.rows.length !== normalized.length) throw httpError("review_lease_mismatch", 409);
    const rows = new Map(leased.rows.map((row) => [row.ID, row]));
    for (const item of normalized) {
      const row = rows.get(item.id);
      if (!row || row.INPUT_HASH !== item.inputHash) throw httpError("review_revision_mismatch", 409);
      await connection.execute(
        `update storyheaven_ai_reviews
            set review_status = :review_status, score = :score, decision = :decision,
                category_json = :category_json, public_reason = :public_reason,
                result_json = :result_json, provider_name = :provider_name,
                model_name = :model_name, failure_code = null,
                completed_at = systimestamp, lease_id = null, worker_id = null,
                lease_expires_at = null, updated_at = systimestamp
          where id = :id and lease_id = :lease_id and review_status = 'running'`,
        {
          id: item.id,
          lease_id: leaseId,
          review_status: item.review.decision,
          score: item.review.score,
          decision: item.review.decision,
          category_json: clobJson(item.review.categories),
          public_reason: item.review.reason,
          result_json: clobJson({
            ...item.review,
            confidence: item.confidence,
            tier: item.tier,
            model: item.model,
            audit: item.audit
          }),
          provider_name: config.storyHeavenAiReviewProvider,
          model_name: item.model
        }
      );
    }
    return [...new Set(leased.rows.map((row) => row.BATCH_ID))];
  });

  for (const batchId of batchIds) await refreshStoryHeavenAiReviewBatch(batchId);
  return { accepted: normalized.length, batchIds };
}

async function failStoryHeavenAiReviewChunk({ workerId, leaseId, errorCode }) {
  const state = await withTransaction(async (connection) => {
    const leased = await connection.execute(
      `select id, batch_id, attempt_count
         from storyheaven_ai_reviews
        where lease_id = :lease_id and worker_id = :worker_id and review_status = 'running'
        for update`,
      { lease_id: leaseId, worker_id: workerId }
    );
    if (!leased.rows.length) throw httpError("review_lease_mismatch", 409);
    const batchIds = [...new Set(leased.rows.map((row) => row.BATCH_ID))];
    let terminal = false;
    for (const row of leased.rows) {
      const retry = Number(row.ATTEMPT_COUNT || 0) < config.storyHeavenAiReviewMaxAttempts;
      terminal ||= !retry;
      await connection.execute(
        `update storyheaven_ai_reviews
            set review_status = :review_status, failure_code = :failure_code,
                next_attempt_at = case when :review_status = 'retry_wait'
                  then systimestamp + numtodsinterval(:retry_minutes, 'MINUTE') else null end,
                lease_id = null, worker_id = null, lease_expires_at = null,
                updated_at = systimestamp
          where id = :id and lease_id = :lease_id`,
        {
          id: row.ID,
          lease_id: leaseId,
          review_status: retry ? "retry_wait" : "error",
          failure_code: errorCode,
          retry_minutes: config.storyHeavenAiReviewRetryMinutes
        }
      );
    }
    for (const batchId of batchIds) {
      await connection.execute(
        `update storyheaven_ai_review_batches
            set batch_status = :batch_status, failure_code = :failure_code,
                public_message = :public_message,
                next_attempt_at = case when :batch_status = 'retry_wait'
                  then systimestamp + numtodsinterval(:retry_minutes, 'MINUTE') else null end,
                updated_at = systimestamp
          where id = :batch_id and batch_status not in ('approved', 'changes_required')`,
        {
          batch_id: batchId,
          batch_status: terminal ? "error" : "retry_wait",
          failure_code: errorCode,
          public_message: terminal
            ? "자동 검수를 완료하지 못했습니다. 원고는 비공개로 보관됩니다."
            : "자동 검수를 잠시 후 다시 시도합니다.",
          retry_minutes: config.storyHeavenAiReviewRetryMinutes
        }
      );
    }
    return { released: leased.rows.length, terminal, batchIds };
  });
  return state;
}

async function releaseExpiredStoryHeavenAiReviewLeases() {
  return withTransaction(async (connection) => {
    const expired = await connection.execute(
      `select id, batch_id, attempt_count
         from storyheaven_ai_reviews
        where review_status = 'running'
          and lease_expires_at is not null
          and lease_expires_at <= systimestamp
        for update`
    );
    if (!expired.rows.length) return { released: 0 };
    const terminalBatches = new Set();
    const retryBatches = new Set();
    for (const row of expired.rows) {
      const retry = Number(row.ATTEMPT_COUNT || 0) < config.storyHeavenAiReviewMaxAttempts;
      (retry ? retryBatches : terminalBatches).add(row.BATCH_ID);
      await connection.execute(
        `update storyheaven_ai_reviews
            set review_status = :review_status, failure_code = 'worker_lease_expired',
                next_attempt_at = case when :review_status = 'retry_wait'
                  then systimestamp + numtodsinterval(:retry_minutes, 'MINUTE') else null end,
                lease_id = null, worker_id = null, lease_expires_at = null,
                updated_at = systimestamp
          where id = :id`,
        {
          id: row.ID,
          review_status: retry ? "retry_wait" : "error",
          retry_minutes: config.storyHeavenAiReviewRetryMinutes
        }
      );
    }
    for (const batchId of new Set([...retryBatches, ...terminalBatches])) {
      const terminal = terminalBatches.has(batchId);
      await connection.execute(
        `update storyheaven_ai_review_batches
            set batch_status = :batch_status, failure_code = 'worker_lease_expired',
                public_message = :public_message, updated_at = systimestamp
          where id = :batch_id and batch_status not in ('approved', 'changes_required')`,
        {
          batch_id: batchId,
          batch_status: terminal ? "error" : "retry_wait",
          public_message: terminal
            ? "자동 검수를 완료하지 못했습니다. 원고는 비공개로 보관됩니다."
            : "자동 검수를 다시 준비하고 있습니다."
        }
      );
    }
    return { released: expired.rows.length };
  });
}

async function loadStoryHeavenAiReviewPayload(job) {
  return withConnection(async (connection) => {
    const story = await connection.execute(
      `select revision.packet_json
         from storyheaven_ai_review_batches batch
         join storyheaven_revisions revision
           on revision.story_id = batch.story_id
          and revision.revision_no = batch.story_revision_no
        where batch.id = :batch_id`,
      { batch_id: job.batchId }
    );
    if (!story.rows.length) throw new Error("ai_review_story_revision_missing");
    const packet = parseJson(story.rows[0].PACKET_JSON, null);
    if (!packet) throw new Error("ai_review_story_packet_invalid");
    if (job.targetType === "story") {
      return { targetType: "story", story: packet, episode: null };
    }
    const episode = await connection.execute(
      `select title, public_summary, body_text
         from storyheaven_episode_revisions
        where episode_id = :episode_id and revision_no = :revision_no`,
      { episode_id: job.targetId, revision_no: job.revisionNo }
    );
    if (!episode.rows.length) throw new Error("ai_review_episode_revision_missing");
    return {
      targetType: "episode",
      story: packet,
      episode: {
        title: episode.rows[0].TITLE,
        summary: episode.rows[0].PUBLIC_SUMMARY || "",
        body: String(episode.rows[0].BODY_TEXT || "")
      }
    };
  });
}

async function requestStoryHeavenAiReview(payload) {
  const headers = { "Content-Type": "application/json" };
  if (config.storyHeavenAiReviewApiKey) {
    headers.Authorization = `Bearer ${config.storyHeavenAiReviewApiKey}`;
  }
  const response = await fetch(config.storyHeavenAiReviewUrl, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: config.storyHeavenAiReviewModel,
      messages: storyHeavenAiReviewMessages(payload),
      temperature: 0,
      max_tokens: 600,
      response_format: { type: "json_object" }
    }),
    signal: AbortSignal.timeout(config.storyHeavenAiReviewTimeoutMs)
  });
  if (!response.ok) throw new Error(`ai_provider_http_${response.status}`);
  const body = await response.json();
  const content = extractStoryHeavenAiReviewContent(body);
  const parsed = parseStoryHeavenAiReview(content);
  if (!parsed.ok) throw new Error(parsed.error);
  if (parsed.review.decision === "approved" && parsed.review.score < 65) {
    return {
      ...parsed.review,
      decision: "changes_required",
      categories: [...new Set([...parsed.review.categories, "minimum_quality"])],
      reason: "공개 기준 점수가 부족합니다. 장면의 흐름과 원고 완성도를 보강해주세요."
    };
  }
  return parsed.review;
}

function extractStoryHeavenAiReviewContent(body) {
  const content = body?.choices?.[0]?.message?.content ?? body?.output_text ?? body?.response ?? body;
  if (Array.isArray(content)) {
    return content.map((item) => item?.text || item?.content || "").join("");
  }
  return typeof content === "object" ? content : String(content || "");
}

async function completeStoryHeavenAiReview(job, review) {
  await withTransaction(async (connection) => {
    await connection.execute(
      `update storyheaven_ai_reviews
          set review_status = :review_status, score = :score, decision = :decision,
              category_json = :category_json, public_reason = :public_reason,
              result_json = :result_json, provider_name = :provider_name,
              model_name = :model_name, failure_code = null,
              completed_at = systimestamp, updated_at = systimestamp
        where id = :id and review_status = 'running'`,
      {
        id: job.id,
        review_status: review.decision,
        score: review.score,
        decision: review.decision,
        category_json: clobJson(review.categories),
        public_reason: review.reason,
        result_json: clobJson(review),
        provider_name: config.storyHeavenAiReviewProvider,
        model_name: config.storyHeavenAiReviewModel
      }
    );
  });
  await refreshStoryHeavenAiReviewBatch(job.batchId);
}

async function failStoryHeavenAiReview(job, error) {
  const code = String(error?.message || "ai_review_failed").trim().slice(0, 80) || "ai_review_failed";
  const retry = job.attemptCount < config.storyHeavenAiReviewMaxAttempts;
  await withTransaction(async (connection) => {
    await connection.execute(
      `update storyheaven_ai_reviews
          set review_status = :review_status, failure_code = :failure_code,
              next_attempt_at = case when :review_status = 'retry_wait'
                then systimestamp + numtodsinterval(:retry_minutes, 'MINUTE') else null end,
              updated_at = systimestamp
        where id = :id`,
      {
        id: job.id,
        review_status: retry ? "retry_wait" : "error",
        failure_code: code,
        retry_minutes: config.storyHeavenAiReviewRetryMinutes
      }
    );
    await connection.execute(
      `update storyheaven_ai_review_batches
          set batch_status = :batch_status, failure_code = :failure_code,
              public_message = :public_message,
              next_attempt_at = case when :batch_status = 'retry_wait'
                then systimestamp + numtodsinterval(:retry_minutes, 'MINUTE') else null end,
              updated_at = systimestamp
        where id = :batch_id`,
      {
        batch_id: job.batchId,
        batch_status: retry ? "retry_wait" : "error",
        failure_code: code,
        public_message: retry
          ? "AI 검수를 잠시 후 자동으로 다시 시도합니다."
          : "자동 검수를 완료하지 못했습니다. 원고는 공개되지 않았습니다.",
        retry_minutes: config.storyHeavenAiReviewRetryMinutes
      }
    );
  });
}

async function refreshStoryHeavenAiReviewBatch(batchId) {
  const state = await withTransaction(async (connection) => {
    const result = await connection.execute(
      `select count(*) as total_count,
              sum(case when review_status in ('approved', 'changes_required') then 1 else 0 end) as completed_count,
              sum(case when review_status = 'changes_required' then 1 else 0 end) as changes_count,
              sum(case when review_status = 'error' then 1 else 0 end) as error_count
         from storyheaven_ai_reviews where batch_id = :batch_id`,
      { batch_id: batchId }
    );
    const row = result.rows[0];
    const summary = {
      total: Number(row.TOTAL_COUNT || 0),
      completed: Number(row.COMPLETED_COUNT || 0),
      changes: Number(row.CHANGES_COUNT || 0),
      errors: Number(row.ERROR_COUNT || 0)
    };
    await connection.execute(
      `update storyheaven_ai_review_batches
          set completed_count = :completed_count, updated_at = systimestamp
        where id = :batch_id`,
      { batch_id: batchId, completed_count: summary.completed }
    );
    return summary;
  });
  if (state.errors > 0) return false;
  if (state.total === 0 || state.completed < state.total) return false;
  if (state.changes > 0) return finalizeStoryHeavenAiReviewChanges(batchId);
  return finalizeStoryHeavenAiReviewApproval(batchId);
}

async function finalizeStoryHeavenAiReviewApproval(batchId) {
  return withTransaction(async (connection) => {
    const batchResult = await connection.execute(
      `select id, story_id, author_user_id, batch_status
         from storyheaven_ai_review_batches where id = :batch_id for update`,
      { batch_id: batchId }
    );
    if (!batchResult.rows.length) throw new Error("ai_review_batch_missing");
    const batch = batchResult.rows[0];
    if (new Set(["approved", "changes_required"]).has(batch.BATCH_STATUS)) return false;
    const reviews = await connection.execute(
      `select target_type, target_id, score from storyheaven_ai_reviews
        where batch_id = :batch_id order by created_at`,
      { batch_id: batchId }
    );
    const storyIncluded = reviews.rows.some((item) => item.TARGET_TYPE === "story");
    const episodeIds = reviews.rows.filter((item) => item.TARGET_TYPE === "episode").map((item) => item.TARGET_ID);
    const score = Math.max(65, Math.round(
      reviews.rows.reduce((total, item) => total + Number(item.SCORE || 65), 0) / Math.max(1, reviews.rows.length)
    ));

    for (const episodeId of episodeIds) {
      await connection.execute(
        `update storyheaven_episodes
            set episode_status = 'published', review_decision = 'approved',
                review_note = null, reviewed_at = systimestamp,
                reviewed_by = :reviewed_by, published_at = coalesce(published_at, systimestamp),
                updated_at = systimestamp
          where id = :episode_id and episode_status = 'moderation'`,
        { episode_id: episodeId, reviewed_by: `ai:${config.storyHeavenAiReviewProvider}`.slice(0, 80) }
      );
    }

    if (storyIncluded) {
      const story = await connection.execute(
        `select content_origin from storyheaven_stories where id = :story_id for update`,
        { story_id: batch.STORY_ID }
      );
      const eligible = new Set(["human", "human_ai_assisted"]).has(story.rows[0].CONTENT_ORIGIN);
      await connection.execute(
        `update storyheaven_stories
            set story_status = 'published', review_decision = 'approved', review_note = null,
                eligibility_score = :eligibility_score, reviewed_at = systimestamp,
                reviewed_by = :reviewed_by, published_at = coalesce(published_at, systimestamp),
                competition_eligible = :competition_eligible, updated_at = systimestamp
          where id = :story_id and story_status = 'moderation'`,
        {
          story_id: batch.STORY_ID,
          eligibility_score: score,
          reviewed_by: `ai:${config.storyHeavenAiReviewProvider}`.slice(0, 80),
          competition_eligible: eligible ? "Y" : "N"
        }
      );
      if (eligible) {
        try {
          await assignStoryHeavenEntry(connection, {
            storyId: batch.STORY_ID,
            authorUserId: batch.AUTHOR_USER_ID,
            eligibilityScore: score
          });
        } catch (error) {
          if (error?.message !== "round_author_entry_exists") throw error;
          await connection.execute(
            `update storyheaven_stories set competition_eligible = 'N' where id = :story_id`,
            { story_id: batch.STORY_ID }
          );
        }
      }
    }

    await connection.execute(
      `update storyheaven_ai_review_batches
          set batch_status = 'approved', completed_count = (
                select count(*) from storyheaven_ai_reviews where batch_id = :batch_id
              ), public_message = '자동 검수를 통과해 공개되었습니다.',
              failure_code = null, completed_at = systimestamp, updated_at = systimestamp
        where id = :batch_id`,
      { batch_id: batchId }
    );
    await insertStoryHeavenActivity(connection, {
      storyId: batch.STORY_ID,
      actorUserId: null,
      type: "automated_review_approved",
      fromStatus: storyIncluded ? "moderation" : "published",
      toStatus: "published",
      details: { batchId, episodeCount: episodeIds.length, score, provider: config.storyHeavenAiReviewProvider }
    });
    await insertStoryHeavenNotification(connection, {
      userId: batch.AUTHOR_USER_ID,
      storyId: batch.STORY_ID,
      type: "episode_review_result",
      title: "자동 검수가 완료되었습니다",
      message: `${episodeIds.length}개 회차가 검수를 통과해 공개되었습니다.`,
      actionPath: `/storyheaven/my/?story=${encodeURIComponent(batch.STORY_ID)}`
    });
    return true;
  });
}

async function finalizeStoryHeavenAiReviewChanges(batchId) {
  return withTransaction(async (connection) => {
    const batchResult = await connection.execute(
      `select id, story_id, author_user_id, batch_status
         from storyheaven_ai_review_batches where id = :batch_id for update`,
      { batch_id: batchId }
    );
    if (!batchResult.rows.length) throw new Error("ai_review_batch_missing");
    const batch = batchResult.rows[0];
    if (new Set(["approved", "changes_required"]).has(batch.BATCH_STATUS)) return false;
    const reviews = await connection.execute(
      `select target_type, target_id, public_reason
         from storyheaven_ai_reviews where batch_id = :batch_id order by created_at`,
      { batch_id: batchId }
    );
    const storyIncluded = reviews.rows.some((item) => item.TARGET_TYPE === "story");
    const episodeIds = reviews.rows.filter((item) => item.TARGET_TYPE === "episode").map((item) => item.TARGET_ID);
    const reason = reviews.rows
      .filter((item) => item.PUBLIC_REASON)
      .map((item) => item.PUBLIC_REASON)
      .join(" ")
      .slice(0, 500) || "원고의 공개 기준을 다시 확인해주세요.";
    for (const episodeId of episodeIds) {
      await connection.execute(
        `update storyheaven_episodes
            set episode_status = 'draft', review_decision = 'changes_requested',
                review_note = :review_note, reviewed_at = systimestamp,
                reviewed_by = :reviewed_by, updated_at = systimestamp
          where id = :episode_id and episode_status = 'moderation'`,
        {
          episode_id: episodeId,
          review_note: reason,
          reviewed_by: `ai:${config.storyHeavenAiReviewProvider}`.slice(0, 80)
        }
      );
    }
    if (storyIncluded) {
      await connection.execute(
        `update storyheaven_stories
            set story_status = 'draft', review_decision = 'changes_requested',
                review_note = :review_note, reviewed_at = systimestamp,
                reviewed_by = :reviewed_by, competition_eligible = 'N', updated_at = systimestamp
          where id = :story_id and story_status = 'moderation'`,
        {
          story_id: batch.STORY_ID,
          review_note: reason,
          reviewed_by: `ai:${config.storyHeavenAiReviewProvider}`.slice(0, 80)
        }
      );
    }
    await connection.execute(
      `update storyheaven_ai_review_batches
          set batch_status = 'changes_required', completed_count = (
                select count(*) from storyheaven_ai_reviews where batch_id = :batch_id
              ), public_message = :public_message, failure_code = null,
              completed_at = systimestamp, updated_at = systimestamp
        where id = :batch_id`,
      { batch_id: batchId, public_message: reason }
    );
    await insertStoryHeavenActivity(connection, {
      storyId: batch.STORY_ID,
      actorUserId: null,
      type: "automated_review_changes_required",
      fromStatus: storyIncluded ? "moderation" : "published",
      toStatus: storyIncluded ? "draft" : "published",
      details: { batchId, episodeCount: episodeIds.length, reason }
    });
    await insertStoryHeavenNotification(connection, {
      userId: batch.AUTHOR_USER_ID,
      storyId: batch.STORY_ID,
      type: "episode_review_result",
      title: "원고에 수정이 필요합니다",
      message: reason,
      actionPath: `/storyheaven/write/?id=${encodeURIComponent(batch.STORY_ID)}`
    });
    return true;
  });
}

async function listStoryHeavenSubmissions() {
  return withConnection(async (connection) => {
    const result = await connection.execute(
      `${storyHeavenOwnerSelect()}
        where s.story_status = 'moderation'
          and not exists (
            select 1 from storyheaven_ai_review_batches automated
             where automated.story_id = s.id
               and automated.batch_status in ('queued', 'running', 'provider_pending', 'retry_wait')
          )
        order by s.submitted_at asc`,
      { viewer_user_id: null }
    );
    return result.rows.map(mapStoryHeavenOwnerStory);
  });
}

async function reviewStoryHeavenSubmission(storyIdValue, adminUserId, input) {
  const storyId = boundedString(storyIdValue, "storyId", 36, { required: true });
  const decision = boundedString(input.decision, "decision", 30, { required: true });
  if (!new Set(["approved", "changes_requested", "rejected"]).has(decision)) {
    throw httpError("invalid_review_decision", 400);
  }
  const score = Number(input.eligibilityScore);
  if (!Number.isInteger(score) || score < 0 || score > 100) {
    throw httpError("invalid_eligibility_score", 400);
  }
  if (decision === "approved" && score < 65) {
    throw httpError("eligibility_score_too_low", 400);
  }
  const note = boundedString(input.note, "reviewNote", 1000, { required: decision !== "approved" });
  const nextStatus = decision === "approved" ? "published" : decision === "rejected" ? "archived" : "draft";

  return withTransaction(async (connection) => {
    const current = await connection.execute(
      `select story_status, author_user_id from storyheaven_stories where id = :story_id for update`,
      { story_id: storyId }
    );
    if (!current.rows.length) throw httpError("story_not_found", 404);
    if (current.rows[0].STORY_STATUS !== "moderation") throw httpError("story_not_in_moderation", 409);
    if (decision === "approved") {
      const publishedEpisodes = await connection.execute(
        `select count(*) as published_count from storyheaven_episodes
          where story_id = :story_id and episode_status = 'published'`,
        { story_id: storyId }
      );
      if (Number(publishedEpisodes.rows[0].PUBLISHED_COUNT || 0) < 1) {
        throw httpError("episode_review_required", 409);
      }
      await assignStoryHeavenEntry(connection, {
        storyId,
        authorUserId: current.rows[0].AUTHOR_USER_ID,
        eligibilityScore: score
      });
    }
    await connection.execute(
      `update storyheaven_stories
          set story_status = :story_status,
              review_decision = :review_decision,
              review_note = :review_note,
              eligibility_score = :eligibility_score,
              reviewed_at = systimestamp,
              reviewed_by = :reviewed_by,
              competition_eligible = :competition_eligible,
              published_at = case when :publish_flag = 'Y' then systimestamp else published_at end
        where id = :story_id`,
      {
        story_id: storyId,
        story_status: nextStatus,
        review_decision: decision,
        review_note: note || null,
        eligibility_score: score,
        reviewed_by: adminUserId,
        competition_eligible: decision === "approved" ? "Y" : "N",
        publish_flag: decision === "approved" ? "Y" : "N"
      }
    );
    await insertStoryHeavenActivity(connection, {
      storyId,
      actorUserId: adminUserId,
      type: `review_${decision}`,
      fromStatus: "moderation",
      toStatus: nextStatus,
      details: { eligibilityScore: score, note }
    });
    return selectStoryHeavenOwnerStory(connection, storyId, adminUserId);
  });
}

async function finalizeStoryHeavenRound(roundIdValue, adminUserId) {
  const roundId = boundedString(roundIdValue, "roundId", 36, { required: true });
  return withTransaction(async (connection) => {
    await connection.execute(
      `update storyheaven_rounds set round_status = 'auditing', updated_at = systimestamp
        where id = :round_id and round_status = 'open' and voting_ends_at <= systimestamp`,
      { round_id: roundId }
    );
    const locked = await connection.execute(
      `select id, round_key, round_type, parent_round_id, starts_at,
              submission_cutoff_at, voting_ends_at, audit_deadline_at,
              result_at, round_status, winner_story_id, results_json
         from storyheaven_rounds where id = :round_id for update`,
      { round_id: roundId }
    );
    if (!locked.rows.length) throw httpError("round_not_found", 404);
    const round = locked.rows[0];
    if (round.ROUND_STATUS !== "auditing") throw httpError("round_not_ready_to_finalize", 409);

    const counts = await connection.execute(
      `select e.id as entry_id, e.story_id, e.author_user_id,
              count(case when v.active = 'Y' then 1 end) as vote_count
         from storyheaven_entries e
         left join storyheaven_votes v
           on v.round_id = e.round_id and v.story_id = e.story_id
        where e.round_id = :round_id and e.entry_status = 'candidate'
        group by e.id, e.story_id, e.author_user_id, e.approved_at
        order by vote_count desc, e.approved_at asc`,
      { round_id: roundId }
    );
    const results = counts.rows.map((row, index) => ({
      entryId: row.ENTRY_ID,
      storyId: row.STORY_ID,
      authorUserId: row.AUTHOR_USER_ID,
      voteCount: Number(row.VOTE_COUNT || 0),
      rank: index + 1
    }));
    const topCount = results[0]?.voteCount || 0;
    const tied = topCount > 0 ? results.filter((item) => item.voteCount === topCount) : [];

    if (tied.length > 1) {
      const runoff = await createStoryHeavenRunoff(connection, round, tied);
      await connection.execute(
        `update storyheaven_rounds
            set round_status = 'tie_pending', results_json = :results_json, updated_at = systimestamp
          where id = :round_id`,
        { round_id: roundId, results_json: clobJson({ status: "tie", tied, runoffRoundId: runoff.ID }) }
      );
      return {
        status: "runoff_created",
        round: { ...mapStoryHeavenRound(round), status: "tie_pending" },
        runoff: mapStoryHeavenRound(runoff),
        tiedStoryIds: tied.map((item) => item.storyId)
      };
    }

    let previousCount = null;
    let currentRank = 0;
    for (let index = 0; index < results.length; index += 1) {
      const item = results[index];
      if (item.voteCount !== previousCount) currentRank = index + 1;
      previousCount = item.voteCount;
      item.rank = currentRank;
      const entryStatus = topCount > 0 && currentRank === 1 ? "winner" : currentRank === 2 ? "runner_up" : "candidate";
      await connection.execute(
        `update storyheaven_entries
            set entry_status = :entry_status,
                final_rank = :final_rank,
                vote_count_snapshot = :vote_count_snapshot,
                updated_at = systimestamp
          where id = :entry_id`,
        {
          entry_id: item.entryId,
          entry_status: entryStatus,
          final_rank: currentRank,
          vote_count_snapshot: item.voteCount
        }
      );
    }
    const winner = topCount > 0 ? results.find((item) => item.rank === 1) : null;
    await connection.execute(
      `update storyheaven_rounds
          set round_status = 'confirmed',
              winner_story_id = :winner_story_id,
              results_json = :results_json,
              updated_at = systimestamp
        where id = :round_id`,
      {
        round_id: roundId,
        winner_story_id: winner?.storyId || null,
        results_json: clobJson({ status: winner ? "confirmed" : "no_valid_votes", results, finalizedBy: adminUserId })
      }
    );
    if (winner) {
      await insertStoryHeavenActivity(connection, {
        storyId: winner.storyId,
        actorUserId: adminUserId,
        type: "weekly_winner_confirmed",
        details: { roundId, voteCount: winner.voteCount }
      });
    }
    return {
      status: winner ? "confirmed" : "no_valid_votes",
      winnerStoryId: winner?.storyId || null,
      results
    };
  });
}

async function createStoryHeavenRunoff(connection, parentRound, tied) {
  const now = new Date();
  const ends = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const audit = new Date(ends.getTime() + 12 * 60 * 60 * 1000);
  const resultAt = new Date(ends.getTime() + 18 * 60 * 60 * 1000);
  const runoff = {
    ID: randomId(),
    ROUND_KEY: `${parentRound.ROUND_KEY}-R-${Date.now().toString(36)}`.slice(0, 30),
    ROUND_TYPE: "runoff",
    PARENT_ROUND_ID: parentRound.ID,
    STARTS_AT: now,
    SUBMISSION_CUTOFF_AT: now,
    VOTING_ENDS_AT: ends,
    AUDIT_DEADLINE_AT: audit,
    RESULT_AT: resultAt,
    ROUND_STATUS: "open",
    WINNER_STORY_ID: null,
    RESULTS_JSON: null
  };
  await connection.execute(
    `insert into storyheaven_rounds (
      id, round_key, round_type, parent_round_id, starts_at, submission_cutoff_at,
      voting_ends_at, audit_deadline_at, result_at, round_status
    ) values (
      :id, :round_key, 'runoff', :parent_round_id,
      to_timestamp_tz(:starts_at, 'YYYY-MM-DD"T"HH24:MI:SS.FF3TZH:TZM'),
      to_timestamp_tz(:submission_cutoff_at, 'YYYY-MM-DD"T"HH24:MI:SS.FF3TZH:TZM'),
      to_timestamp_tz(:voting_ends_at, 'YYYY-MM-DD"T"HH24:MI:SS.FF3TZH:TZM'),
      to_timestamp_tz(:audit_deadline_at, 'YYYY-MM-DD"T"HH24:MI:SS.FF3TZH:TZM'),
      to_timestamp_tz(:result_at, 'YYYY-MM-DD"T"HH24:MI:SS.FF3TZH:TZM'),
      'open'
    )`,
    {
      id: runoff.ID,
      round_key: runoff.ROUND_KEY,
      parent_round_id: runoff.PARENT_ROUND_ID,
      starts_at: oracleTimestampString(now),
      submission_cutoff_at: oracleTimestampString(now),
      voting_ends_at: oracleTimestampString(ends),
      audit_deadline_at: oracleTimestampString(audit),
      result_at: oracleTimestampString(resultAt)
    }
  );
  for (const item of tied) {
    await connection.execute(
      `insert into storyheaven_entries (
        id, round_id, story_id, author_user_id, entry_status, eligibility_score
      ) select :id, :round_id, source.story_id, source.author_user_id, 'candidate', source.eligibility_score
          from storyheaven_entries source where source.id = :source_entry_id`,
      { id: randomId(), round_id: runoff.ID, source_entry_id: item.entryId }
    );
  }
  return runoff;
}

function requireStoryHeavenPacket(input, mode, episodeBody = "") {
  const result = validateStoryHeavenPacket(input, { mode, episodeBody });
  if (!result.ok) {
    const error = httpError("story_validation_failed", 400);
    error.details = result.errors;
    throw error;
  }
  return result;
}

async function requireStoryHeavenEpisode(input, mode, req, userId, episodeNo = 1) {
  const requestBytes = Buffer.byteLength(JSON.stringify(input || {}), "utf8");
  if (requestBytes > STORYHEAVEN_EPISODE_LIMITS.requestBodyBytes) {
    throw httpError("episode_request_too_large", 413);
  }
  const result = validateStoryHeavenEpisode(input, { mode, episodeNo });
  if (!result.ok) {
    const threats = result.errors.filter((item) => item.code === "unsafe_content_pattern");
    if (threats.length) {
      await recordStoryHeavenContentThreat(req, userId, threats).catch((error) => {
        console.error("storyheaven_content_threat_log_failed", error?.message || error);
      });
    }
    const error = httpError("episode_validation_failed", 400);
    error.details = result.errors.map((item) => ({ ...item, field: `episode.${item.field}` }));
    throw error;
  }
  return result;
}

async function recordStoryHeavenContentThreat(req, userId, threats) {
  return recordSecurityEvent({
    req,
    userId,
    eventType: "storyheaven_unsafe_content_blocked",
    severity: "warn",
    details: {
      fields: [...new Set(threats.map((item) => item.field))],
      threats: [...new Set(threats.map((item) => item.threat))]
    }
  });
}

function requireStoryHeavenEpisodeNo(value) {
  const episodeNo = Number(value);
  if (!Number.isInteger(episodeNo) || episodeNo < 1 || episodeNo > STORYHEAVEN_EPISODE_LIMITS.publishedPerSeries) {
    throw httpError("invalid_episode_number", 400);
  }
  return episodeNo;
}

function hashStoryHeavenEpisode(episode) {
  return crypto.createHash("sha256").update(JSON.stringify(episode)).digest("hex");
}

function storyHeavenEpisodeBinds(episodeId, storyId, episodeNo, validated, previewCharacterCount) {
  return {
    id: episodeId,
    story_id: storyId,
    episode_no: episodeNo,
    title: validated.episode.title,
    public_summary: validated.episode.summary || null,
    body_text: validated.episode.body || null,
    character_count: validated.analysis.characterCount,
    paragraph_count: validated.analysis.paragraphCount,
    estimated_read_minutes: validated.estimatedReadMinutes,
    preview_character_count: previewCharacterCount
  };
}

async function insertStoryHeavenEpisodeRevision(connection, episodeId, revisionNo, actorUserId, kind, validated, hash) {
  await connection.execute(
    `insert into storyheaven_episode_revisions (
      id, episode_id, revision_no, actor_user_id, revision_kind,
      title, public_summary, body_text, content_hash, quality_json
    ) values (
      :id, :episode_id, :revision_no, :actor_user_id, :revision_kind,
      :title, :public_summary, :body_text, :content_hash, :quality_json
    )`,
    {
      id: randomId(), episode_id: episodeId, revision_no: revisionNo,
      actor_user_id: actorUserId, revision_kind: kind,
      title: validated.episode.title, public_summary: validated.episode.summary || null,
      body_text: validated.episode.body || null, content_hash: hash,
      quality_json: clobJson({ ...validated.analysis, estimatedReadMinutes: validated.estimatedReadMinutes })
    }
  );
}

async function insertStoryHeavenAiReview(connection, {
  batchId,
  storyId,
  targetType,
  targetId,
  revisionNo,
  inputHash,
  status
}) {
  await connection.execute(
    `insert into storyheaven_ai_reviews (
      id, batch_id, story_id, target_type, target_id, revision_no,
      review_status, input_hash, provider_name, model_name, next_attempt_at
    ) values (
      :id, :batch_id, :story_id, :target_type, :target_id, :revision_no,
      :review_status, :input_hash, :provider_name, :model_name, systimestamp
    )`,
    {
      id: randomId(),
      batch_id: batchId,
      story_id: storyId,
      target_type: targetType,
      target_id: targetId,
      revision_no: revisionNo,
      review_status: status,
      input_hash: inputHash,
      provider_name: config.storyHeavenAiReviewProvider,
      model_name: config.storyHeavenAiReviewModel || null
    }
  );
}

async function updateStoryHeavenEpisode(connection, episodeId, validated, previewCharacterCount, revisionNo, status) {
  await connection.execute(
    `update storyheaven_episodes
        set title = :title, public_summary = :public_summary, body_text = :body_text,
            character_count = :character_count, paragraph_count = :paragraph_count,
            estimated_read_minutes = :estimated_read_minutes,
            preview_character_count = :preview_character_count,
            current_revision_no = :revision_no, episode_status = :episode_status,
            review_decision = case
              when :episode_status = 'moderation' then 'pending'
              when :episode_status = 'published' then 'approved'
              else 'none'
            end,
            review_note = null,
            updated_at = systimestamp
      where id = :episode_id`,
    {
      episode_id: episodeId, title: validated.episode.title,
      public_summary: validated.episode.summary || null, body_text: validated.episode.body || null,
      character_count: validated.analysis.characterCount,
      paragraph_count: validated.analysis.paragraphCount,
      estimated_read_minutes: validated.estimatedReadMinutes,
      preview_character_count: previewCharacterCount,
      revision_no: revisionNo, episode_status: status
    }
  );
}

async function lockStoryHeavenEpisode(connection, storyId, episodeNo, userId) {
  const result = await connection.execute(
    `select e.id, e.episode_status, e.current_revision_no
       from storyheaven_episodes e
       join storyheaven_stories s on s.id = e.story_id
      where e.story_id = :story_id and e.episode_no = :episode_no
        and s.author_user_id = :user_id
      for update`,
    { story_id: storyId, episode_no: episodeNo, user_id: userId }
  );
  if (!result.rows.length) throw httpError("episode_not_found", 404);
  return result.rows[0];
}

async function selectStoryHeavenEpisodeForOwner(connection, storyId, episodeNo, userId) {
  const result = await connection.execute(
    `select e.id, e.episode_no, e.title, e.public_summary, e.body_text,
            e.character_count, e.paragraph_count, e.estimated_read_minutes,
            e.episode_status, e.current_revision_no, e.published_at, e.updated_at
       from storyheaven_episodes e
       join storyheaven_stories s on s.id = e.story_id
      where e.story_id = :story_id and e.episode_no = :episode_no
        and s.author_user_id = :user_id`,
    { story_id: storyId, episode_no: episodeNo, user_id: userId }
  );
  if (!result.rows.length) throw httpError("episode_not_found", 404);
  return {
    ...mapStoryHeavenEpisodeSummary(result.rows[0]),
    body: String(result.rows[0].BODY_TEXT || "")
  };
}

function mapStoryHeavenEpisodeSummary(row) {
  return {
    id: row.ID,
    episodeNo: Number(row.EPISODE_NO),
    title: row.TITLE,
    summary: row.PUBLIC_SUMMARY || "",
    characterCount: Number(row.CHARACTER_COUNT || 0),
    paragraphCount: Number(row.PARAGRAPH_COUNT || 0),
    estimatedReadMinutes: Number(row.ESTIMATED_READ_MINUTES || 1),
    viewCount: Number(row.VIEW_COUNT || 0),
    recommendationCount: Number(row.RECOMMENDATION_COUNT || 0),
    commentCount: Number(row.COMMENT_COUNT || 0),
    status: row.EPISODE_STATUS,
    revisionNo: Number(row.CURRENT_REVISION_NO || 0),
    publishedAt: row.PUBLISHED_AT || null,
    updatedAt: row.UPDATED_AT,
    progress: Number(row.LAST_CHARACTER_OFFSET || 0) > 0 ? {
      lastCharacterOffset: Number(row.LAST_CHARACTER_OFFSET || 0),
      completionRate: Number(row.COMPLETION_RATE || 0)
    } : null
  };
}

function assertActiveStoryHeavenNickname(profile) {
  if (profile.nicknameStatus !== "active") {
    throw httpError("storyheaven_nickname_required", 409);
  }
}

function storyHeavenSlug(title) {
  const readable = String(title || "story")
    .normalize("NFKD")
    .replace(/[^a-zA-Z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .toLowerCase()
    .slice(0, 36) || "story";
  return `${readable}-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
}

function hashStoryHeavenPacket(packet) {
  return crypto.createHash("sha256").update(JSON.stringify(packet)).digest("hex");
}

function storyHeavenStoryBinds(storyId, slug, userId, packet, revisionNo) {
  return {
    id: storyId,
    slug,
    author_user_id: userId,
    title: packet.title,
    logline: packet.logline,
    public_synopsis: packet.synopsis || null,
    protagonist_goal: packet.protagonistGoal || null,
    obstacle_stakes: packet.obstacleStakes || null,
    genre: packet.genre,
    secondary_genre: packet.secondaryGenre || null,
    genres_json: clobJson(packet.genres),
    tags_json: clobJson(packet.tags),
    content_rating: packet.rating === "all" ? "all" : "teen",
    rating_detail: packet.rating,
    content_origin: packet.contentOrigin,
    ai_disclosure_version: packet.contentOrigin === "human_ai_assisted" ? "storyheaven-ai-assisted/v1" : null,
    current_revision_no: revisionNo
  };
}

async function updateStoryHeavenCurrentPacket(connection, storyId, packet, revisionNo, { reviewDecision, reviewNote }) {
  const binds = storyHeavenStoryBinds(storyId, "", "", packet, revisionNo);
  await connection.execute(
    `update storyheaven_stories
        set title = :title,
            logline = :logline,
            public_synopsis = :public_synopsis,
            protagonist_goal = :protagonist_goal,
            obstacle_stakes = :obstacle_stakes,
            genre = :genre,
            secondary_genre = :secondary_genre,
            genres_json = :genres_json,
            tags_json = :tags_json,
            content_rating = :content_rating,
            rating_detail = :rating_detail,
            content_origin = :content_origin,
            ai_disclosure_version = :ai_disclosure_version,
            current_revision_no = :current_revision_no,
            review_decision = :review_decision,
            review_note = :review_note
      where id = :id`,
    {
      id: binds.id,
      title: binds.title,
      logline: binds.logline,
      public_synopsis: binds.public_synopsis,
      protagonist_goal: binds.protagonist_goal,
      obstacle_stakes: binds.obstacle_stakes,
      genre: binds.genre,
      secondary_genre: binds.secondary_genre,
      genres_json: binds.genres_json,
      tags_json: binds.tags_json,
      content_rating: binds.content_rating,
      rating_detail: binds.rating_detail,
      content_origin: binds.content_origin,
      ai_disclosure_version: binds.ai_disclosure_version,
      current_revision_no: binds.current_revision_no,
      review_decision: reviewDecision,
      review_note: reviewNote
    }
  );
}

async function lockStoryHeavenStory(connection, storyId, userId) {
  const result = await connection.execute(
    `select id, author_user_id, story_status, current_revision_no, review_decision, review_note
       from storyheaven_stories
      where id = :story_id and author_user_id = :user_id
      for update`,
    { story_id: storyId, user_id: userId }
  );
  if (!result.rows.length) throw httpError("story_not_found", 404);
  return result.rows[0];
}

async function insertStoryHeavenRevision(connection, { storyId, revisionNo, actorUserId, kind, packet, hash }) {
  await connection.execute(
    `insert into storyheaven_revisions (
      id, story_id, revision_no, actor_user_id, revision_kind, packet_json, content_hash
    ) values (
      :id, :story_id, :revision_no, :actor_user_id, :revision_kind, :packet_json, :content_hash
    )`,
    {
      id: randomId(),
      story_id: storyId,
      revision_no: revisionNo,
      actor_user_id: actorUserId,
      revision_kind: kind,
      packet_json: clobJson(packet),
      content_hash: hash
    }
  );
}

async function upsertStoryHeavenConsent(connection, { storyId, userId, type, accepted, hash }) {
  await connection.execute(
    `merge into storyheaven_consents target
     using (select :story_id story_id, :user_id user_id, :consent_type consent_type,
                   :document_version document_version from dual) source
        on (target.story_id = source.story_id
            and target.user_id = source.user_id
            and target.consent_type = source.consent_type
            and target.document_version = source.document_version)
     when matched then update set
       accepted = :accepted,
       content_hash = :content_hash,
       accepted_at = systimestamp
     when not matched then insert (
       id, story_id, user_id, consent_type, document_version, accepted, content_hash
     ) values (
       :id, :story_id, :user_id, :consent_type, :document_version, :accepted, :content_hash
     )`,
    {
      id: randomId(),
      story_id: storyId,
      user_id: userId,
      consent_type: type,
      document_version: "storyheaven-submit-v1",
      accepted: accepted ? "Y" : "N",
      content_hash: hash
    }
  );
}

async function insertStoryHeavenActivity(connection, { storyId, actorUserId, type, fromStatus = null, toStatus = null, details = {} }) {
  await connection.execute(
    `insert into storyheaven_activity (
      id, story_id, actor_user_id, activity_type, from_status, to_status, details_json
    ) values (
      :id, :story_id, :actor_user_id, :activity_type, :from_status, :to_status, :details_json
    )`,
    {
      id: randomId(),
      story_id: storyId,
      actor_user_id: actorUserId,
      activity_type: type,
      from_status: fromStatus,
      to_status: toStatus,
      details_json: clobJson(details)
    }
  );
}

function storyHeavenOwnerSelect() {
  return `select s.id, s.slug, s.author_user_id, s.title, s.logline, s.public_synopsis,
                 s.protagonist_goal, s.obstacle_stakes, s.genre, s.secondary_genre,
                 s.genres_json, s.tags_json, s.content_rating, s.rating_detail, s.content_origin,
                 s.competition_eligible, s.ai_disclosure_version, s.cover_path,
                 s.story_status, s.current_revision_no, s.submitted_revision_no,
                 s.submitted_at, s.reviewed_at, s.review_decision, s.review_note,
                 s.eligibility_score, s.view_count, s.published_at, s.created_at, s.updated_at,
                 (select max(serial_control.visibility)
                    from storyheaven_serial_story_controls serial_control
                   where serial_control.story_id = s.id) as serial_visibility,
                 p.nickname, p.display_name, p.account_type,
                 r.packet_json,
                 (select count(*) from storyheaven_episodes episode_count
                   where episode_count.story_id = s.id and episode_count.episode_status = 'published') as episode_count,
                 (select max(latest_episode.published_at) from storyheaven_episodes latest_episode
                   where latest_episode.story_id = s.id and latest_episode.episode_status = 'published') as latest_episode_at,
                 (select count(*) from storyheaven_likes likes where likes.story_id = s.id) as like_count,
                 (select count(*) from storyheaven_comments comments
                   where comments.story_id = s.id
                     and comments.episode_id is null
                     and comments.comment_status = 'active') as comment_count,
                 case when exists (
                   select 1 from storyheaven_likes mine
                    where mine.story_id = s.id and mine.user_id = :viewer_user_id
                 ) then 'Y' else 'N' end as liked_by_me,
                 nvl(e.endorsement_level, 0) as endorsement_level,
                 e.public_reason as endorsement_reason
            from storyheaven_stories s
            join webtoon_profiles p on p.user_id = s.author_user_id
            left join storyheaven_revisions r
              on r.story_id = s.id and r.revision_no = s.current_revision_no
            left join storyheaven_endorsements e on e.story_id = s.id`;
}

function isStoryHeavenPublicRow(row) {
  return row?.STORY_STATUS === "published"
    && (!row.SERIAL_VISIBILITY || row.SERIAL_VISIBILITY === "public");
}

async function selectStoryHeavenOwnerStory(connection, storyId, viewerUserId) {
  const result = await connection.execute(
    `${storyHeavenOwnerSelect()} where s.id = :story_id`,
    { story_id: storyId, viewer_user_id: viewerUserId || null }
  );
  if (!result.rows.length) throw httpError("story_not_found", 404);
  return mapStoryHeavenOwnerStory(result.rows[0]);
}

function mapStoryHeavenOwnerStory(row) {
  return {
    ...mapStoryHeavenStory(row),
    authorUserId: row.AUTHOR_USER_ID,
    secondaryGenre: row.SECONDARY_GENRE || "",
    rating: row.RATING_DETAIL || (row.CONTENT_RATING === "all" ? "all" : "15"),
    status: row.STORY_STATUS,
    revisionNo: Number(row.CURRENT_REVISION_NO || 0),
    submittedRevisionNo: row.SUBMITTED_REVISION_NO == null ? null : Number(row.SUBMITTED_REVISION_NO),
    submittedAt: row.SUBMITTED_AT || null,
    reviewedAt: row.REVIEWED_AT || null,
    reviewDecision: row.REVIEW_DECISION || "none",
    reviewNote: row.REVIEW_NOTE || "",
    eligibilityScore: row.ELIGIBILITY_SCORE == null ? null : Number(row.ELIGIBILITY_SCORE),
    createdAt: row.CREATED_AT,
    updatedAt: row.UPDATED_AT,
    packet: parseJson(row.PACKET_JSON, null)
  };
}

async function setStoryHeavenLike(storyIdValue, userId, liked, req = null) {
  const storyId = boundedString(storyIdValue, "storyId", 36, { required: true });
  return withTransaction(async (connection) => {
    const story = await connection.execute(
      `select id, author_user_id, content_origin, competition_eligible from storyheaven_stories
        where id = :story_id and story_status = 'published'`,
      { story_id: storyId }
    );
    if (!story.rows.length) {
      throw httpError("story_not_found", 404);
    }
    if (story.rows[0].AUTHOR_USER_ID === userId) {
      throw httpError("author_cannot_like_own_story", 403);
    }

    const ranked = story.rows[0].COMPETITION_ELIGIBLE === "Y"
      && new Set(["human", "human_ai_assisted"]).has(story.rows[0].CONTENT_ORIGIN);
    let roundEntry = null;
    let previousVote = null;
    if (ranked) {
      const entry = await connection.execute(
        `select e.round_id
           from storyheaven_entries e
           join storyheaven_rounds r on r.id = e.round_id
          where e.story_id = :story_id
            and e.entry_status = 'candidate'
            and r.round_status = 'open'
            and r.voting_ends_at > systimestamp`,
        { story_id: storyId }
      );
      if (!entry.rows.length) throw httpError("round_voting_closed", 409);
      roundEntry = entry.rows[0];
      const existing = await connection.execute(
        `select id, active, invalidated_at from storyheaven_votes
          where round_id = :round_id and story_id = :story_id and voter_user_id = :user_id`,
        { round_id: roundEntry.ROUND_ID, story_id: storyId, user_id: userId }
      );
      previousVote = existing.rows[0] || null;
      if (liked && previousVote?.INVALIDATED_AT) {
        throw httpError("vote_invalidated_by_operator", 409);
      }
    }

    if (liked) {
      await connection.execute(
        `merge into storyheaven_likes target
         using (select :story_id story_id, :user_id user_id from dual) source
            on (target.story_id = source.story_id and target.user_id = source.user_id)
         when not matched then insert (story_id, user_id)
         values (source.story_id, source.user_id)`,
        { story_id: storyId, user_id: userId }
      );
    } else {
      await connection.execute(
        `delete from storyheaven_likes where story_id = :story_id and user_id = :user_id`,
        { story_id: storyId, user_id: userId }
      );
    }

    if (roundEntry) {
      if (liked) {
        await connection.execute(
          `merge into storyheaven_votes target
           using (select :round_id round_id, :story_id story_id, :user_id voter_user_id from dual) source
              on (target.round_id = source.round_id
                  and target.story_id = source.story_id
                  and target.voter_user_id = source.voter_user_id)
           when matched then update set active = 'Y', cast_at = systimestamp, canceled_at = null
           when not matched then insert (id, round_id, story_id, voter_user_id)
           values (:id, :round_id, :story_id, :user_id)`,
          { id: randomId(), round_id: roundEntry.ROUND_ID, story_id: storyId, user_id: userId }
        );
      } else if (previousVote) {
        await connection.execute(
          `update storyheaven_votes set active = 'N', canceled_at = systimestamp
            where id = :id`,
          { id: previousVote.ID }
        );
      }

      const vote = await connection.execute(
        `select id from storyheaven_votes
          where round_id = :round_id and story_id = :story_id and voter_user_id = :user_id`,
        { round_id: roundEntry.ROUND_ID, story_id: storyId, user_id: userId }
      );
      if (vote.rows.length && (liked || previousVote?.ACTIVE === "Y")) {
        const eventType = liked ? (previousVote ? "restore" : "cast") : "cancel";
        await connection.execute(
          `insert into storyheaven_vote_audit (
            id, vote_id, round_id, story_id, voter_user_id, actor_user_id,
            event_type, signal_hash, signal_expires_at, details_json
          ) values (
            :id, :vote_id, :round_id, :story_id, :voter_user_id, :actor_user_id,
            :event_type, :signal_hash,
            systimestamp + numtodsinterval(:retention_days, 'DAY'), :details_json
          )`,
          {
            id: randomId(),
            vote_id: vote.rows[0].ID,
            round_id: roundEntry.ROUND_ID,
            story_id: storyId,
            voter_user_id: userId,
            actor_user_id: userId,
            event_type: eventType,
            signal_hash: hashClientIp(req),
            retention_days: config.securityRetentionDays,
            details_json: clobJson({ userAgent: classifyUserAgent(req?.get?.("user-agent")) })
          }
        );
      }
    }

    const count = await connection.execute(
      `select count(*) as like_count from storyheaven_likes where story_id = :story_id`,
      { story_id: storyId }
    );
    const weeklyCount = roundEntry
      ? await connection.execute(
          `select count(*) as vote_count from storyheaven_votes
            where round_id = :round_id and story_id = :story_id and active = 'Y'`,
          { round_id: roundEntry.ROUND_ID, story_id: storyId }
        )
      : null;
    return {
      storyId,
      liked: Boolean(liked),
      likeCount: Number(count.rows[0].LIKE_COUNT || 0),
      weeklyVoteCount: Number(weeklyCount?.rows?.[0]?.VOTE_COUNT || 0),
      roundId: roundEntry?.ROUND_ID || null,
      rankingPolicy: "reader_likes_only"
    };
  });
}

async function setStoryHeavenEndorsement(storyIdValue, input, adminUserId) {
  const storyId = boundedString(storyIdValue, "storyId", 36, { required: true });
  const level = Number(input.level ?? input.endorsementLevel ?? 0);
  if (!Number.isInteger(level) || level < 0 || level > 3) {
    throw httpError("invalid_endorsement_level", 400);
  }
  const reason = boundedString(input.reason || "", "reason", 180);

  return withTransaction(async (connection) => {
    const story = await connection.execute(
      `select id from storyheaven_stories where id = :story_id`,
      { story_id: storyId }
    );
    if (!story.rows.length) {
      throw httpError("story_not_found", 404);
    }

    if (level === 0) {
      await connection.execute(
        `delete from storyheaven_endorsements where story_id = :story_id`,
        { story_id: storyId }
      );
    } else {
      await connection.execute(
        `merge into storyheaven_endorsements target
         using (select :story_id story_id from dual) source
            on (target.story_id = source.story_id)
         when matched then update set
           admin_user_id = :admin_user_id,
           endorsement_level = :endorsement_level,
           public_reason = :public_reason
         when not matched then insert (
           story_id, admin_user_id, endorsement_level, public_reason
         ) values (
           :story_id, :admin_user_id, :endorsement_level, :public_reason
         )`,
        {
          story_id: storyId,
          admin_user_id: adminUserId,
          endorsement_level: level,
          public_reason: reason || null
        }
      );
    }
    return { storyId, endorsementLevel: level, reason, affectsReaderLikeCount: false };
  });
}

function mapStoryHeavenStory(row) {
  const legacyGenres = [row.GENRE, row.SECONDARY_GENRE].filter(Boolean);
  const storedGenres = parseJson(row.GENRES_JSON, legacyGenres);
  const genres = Array.isArray(storedGenres) && storedGenres.length ? storedGenres : legacyGenres;
  return {
    id: row.ID,
    slug: row.SLUG,
    title: row.TITLE,
    logline: row.LOGLINE,
    synopsis: row.PUBLIC_SYNOPSIS || "",
    genre: genres[0] || row.GENRE,
    genres,
    tags: parseJson(row.TAGS_JSON, []),
    contentRating: row.CONTENT_RATING,
    ratingDetail: row.RATING_DETAIL || (row.CONTENT_RATING === "all" ? "all" : "15"),
    contentOrigin: row.CONTENT_ORIGIN,
    competitionEligible: row.COMPETITION_ELIGIBLE === "Y",
    aiDisclosureVersion: row.AI_DISCLOSURE_VERSION || null,
    coverPath: row.COVER_PATH || "",
    publishedAt: row.PUBLISHED_AT,
    episodeCount: Number(row.EPISODE_COUNT || 0),
    latestEpisodeAt: row.LATEST_EPISODE_AT || null,
    viewCount: Number(row.VIEW_COUNT || 0),
    author: {
      nickname: row.NICKNAME || row.DISPLAY_NAME || "이야기씨앗",
      accountType: row.ACCOUNT_TYPE || "human"
    },
    likeCount: Number(row.LIKE_COUNT || 0),
    commentCount: Number(row.COMMENT_COUNT || 0),
    weeklyVoteCount: Number(row.WEEKLY_VOTE_COUNT || 0),
    weeklyRoundId: row.WEEKLY_ROUND_ID || null,
    likedByMe: row.WEEKLY_ROUND_ID ? row.WEEKLY_VOTED_BY_ME === "Y" : row.LIKED_BY_ME === "Y",
    endorsement: Number(row.ENDORSEMENT_LEVEL || 0) > 0
      ? { level: Number(row.ENDORSEMENT_LEVEL), reason: row.ENDORSEMENT_REASON || "" }
      : null
  };
}

async function claimDailyAcorns(user, req) {
  const profile = await ensureUserProfile(user, req);
  if (profile.isAdmin) {
    return { claimed: false, acorns: 999, isAdmin: true };
  }

  return withTransaction(async (connection) => {
    const claim = await connection.execute(
      `select amount
         from webtoon_daily_acorn_claims
        where user_id = :user_id
          and claim_date = trunc(sysdate)`,
      { user_id: user.id }
    );

    if (claim.rows.length) {
      const current = await selectProfileForUpdate(connection, user.id);
      return { claimed: false, acorns: Number(current.ACORNS), isAdmin: false };
    }

    const current = await selectProfileForUpdate(connection, user.id);
    const balance = Number(current.ACORNS) + 5;

    await connection.execute(
      `insert into webtoon_daily_acorn_claims (user_id, claim_date, amount)
       values (:user_id, trunc(sysdate), 5)`,
      { user_id: user.id }
    );

    await connection.execute(
      `update webtoon_profiles
          set acorns = :balance
        where user_id = :user_id`,
      { balance, user_id: user.id }
    );

    await connection.execute(
      `insert into webtoon_acorn_ledger (
        id, user_id, delta, balance_after, reason, metadata_json
      ) values (
        :id, :user_id, 5, :balance, 'daily_claim', :metadata_json
      )`,
      {
        id: randomId(),
        user_id: user.id,
        balance,
        metadata_json: clobJson({ source: "oracle-api" })
      }
    );

    return { claimed: true, acorns: balance, isAdmin: false };
  });
}

async function listUsers({ search = "", limit = 50 } = {}) {
  const normalizedSearch = String(search || "").trim().slice(0, 120).replace(/[\\%_]/g, "");
  return withConnection(async (connection) => {
    const binds = {};
    const where = normalizedSearch
      ? "where lower(email) like :search or lower(display_name) like :search"
      : "";
    if (normalizedSearch) {
      binds.search = `%${normalizedSearch.toLowerCase()}%`;
    }

    const result = await connection.execute(
      `select user_id, email, display_name, is_admin, acorns, account_status,
              banned_at, ban_reason, last_seen_at, login_count, last_ip_hash,
              last_user_agent, guide_completed, created_at, updated_at
         from webtoon_profiles
         ${where}
        order by is_admin desc, created_at desc
        fetch first ${limit} rows only`,
      binds
    );
    return result.rows.map(mapProfile);
  });
}

async function setUserAcorns(userId, input, adminUser, req) {
  const targetId = boundedString(userId, "userId", 80, { required: true });
  const balance = Number(input.balance);
  const reason = boundedString(input.reason || "관리자 조정", "reason", 200, { required: true });
  if (!Number.isInteger(balance) || balance < 0 || balance > 999999) {
    throw httpError("invalid_acorn_balance", 400);
  }

  return withTransaction(async (connection) => {
    const current = await selectProfileForUpdate(connection, targetId);
    if (current.IS_ADMIN === "Y" || normalizeEmail(current.EMAIL) === config.adminEmail) {
      throw httpError("admin_balance_is_unlimited", 409);
    }
    const previous = Number(current.ACORNS);

    await connection.execute(
      `update webtoon_profiles set acorns = :balance where user_id = :user_id`,
      { balance, user_id: targetId }
    );
    await connection.execute(
      `insert into webtoon_acorn_ledger (
        id, user_id, delta, balance_after, reason, ref_type, ref_id, metadata_json
      ) values (
        :id, :user_id, :delta, :balance_after, 'admin_adjust', 'admin_user', :ref_id, :metadata_json
      )`,
      {
        id: randomId(),
        user_id: targetId,
        delta: balance - previous,
        balance_after: balance,
        ref_id: adminUser.id,
        metadata_json: clobJson({ reason })
      }
    );
    await insertSecurityEvent(connection, {
      req,
      userId: targetId,
      eventType: "admin_acorn_adjust",
      severity: "info",
      details: { adminUserId: adminUser.id, previous, balance, reason }
    });

    const updated = await connection.execute(
      `select user_id, email, display_name, is_admin, acorns, account_status,
              banned_at, ban_reason, last_seen_at, login_count, last_ip_hash,
              last_user_agent, guide_completed, created_at, updated_at
         from webtoon_profiles where user_id = :user_id`,
      { user_id: targetId }
    );
    return mapProfile(updated.rows[0]);
  });
}

async function setUserStatus(userId, input, adminUser, req) {
  const targetId = boundedString(userId, "userId", 80, { required: true });
  const status = String(input.status || "").trim();
  const reason = boundedString(input.reason || "", "reason", 500);
  if (!new Set(["active", "banned"]).has(status)) {
    throw httpError("invalid_account_status", 400);
  }
  if (status === "banned" && reason.length < 3) {
    throw httpError("ban_reason_required", 400);
  }

  const profile = await withTransaction(async (connection) => {
    const current = await selectProfileForUpdate(connection, targetId);
    if (current.IS_ADMIN === "Y" || normalizeEmail(current.EMAIL) === config.adminEmail) {
      throw httpError("admin_account_is_protected", 409);
    }

    await connection.execute(
      `update webtoon_profiles
          set account_status = :account_status,
              banned_at = case when :account_status = 'banned' then systimestamp else null end,
              ban_reason = case when :account_status = 'banned' then :ban_reason else null end
        where user_id = :user_id`,
      { account_status: status, ban_reason: reason || null, user_id: targetId }
    );
    await insertSecurityEvent(connection, {
      req,
      userId: targetId,
      eventType: status === "banned" ? "admin_ban" : "admin_unban",
      severity: status === "banned" ? "high" : "info",
      details: { adminUserId: adminUser.id, reason }
    });

    const updated = await connection.execute(
      `select user_id, email, display_name, is_admin, acorns, account_status,
              banned_at, ban_reason, last_seen_at, login_count, last_ip_hash,
              last_user_agent, guide_completed, created_at, updated_at
         from webtoon_profiles where user_id = :user_id`,
      { user_id: targetId }
    );
    return mapProfile(updated.rows[0]);
  });

  const providerBanSynced = await syncSupabaseBan(targetId, status).catch(() => false);
  return { profile, providerBanSynced };
}

async function listSecurityEvents(limit) {
  return withTransaction(async (connection) => {
    await connection.execute("delete from webtoon_security_events where expires_at < systimestamp");
    const result = await connection.execute(
      `select id, user_id, event_type, severity, ip_hash, user_agent_category,
              details_json, created_at, expires_at
         from webtoon_security_events
        order by created_at desc
        fetch first ${limit} rows only`
    );
    return result.rows.map((row) => ({
      id: row.ID,
      userId: row.USER_ID,
      eventType: row.EVENT_TYPE === "auth_failed" && /^ORA-28001\b/u.test(parseJson(row.DETAILS_JSON, {}).code)
        ? "database_password_expired" : row.EVENT_TYPE,
      severity: row.SEVERITY,
      ipFingerprint: shortHash(row.IP_HASH),
      userAgent: row.USER_AGENT_CATEGORY || "unknown",
      details: parseJson(row.DETAILS_JSON, {}),
      createdAt: row.CREATED_AT,
      expiresAt: row.EXPIRES_AT
    }));
  });
}

async function loadAdminPlan() {
  if (!config.adminPlanFile) {
    return {
      available: false,
      message: "서버의 WEBTOON_ADMIN_PLAN_FILE을 설정하면 비공개 설계 문서를 불러옵니다."
    };
  }
  const file = await readFile(path.resolve(config.adminPlanFile), "utf8");
  if (Buffer.byteLength(file, "utf8") > 1024 * 1024) {
    throw httpError("admin_plan_too_large", 413);
  }
  return { available: true, plan: parseJson(file, { text: file }) };
}

async function syncSupabaseBan(userId, status) {
  if (!config.supabaseServiceRoleKey) {
    return false;
  }
  const response = await fetch(`${config.supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
    method: "PUT",
    headers: {
      apikey: config.supabaseServiceRoleKey,
      Authorization: `Bearer ${config.supabaseServiceRoleKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ ban_duration: status === "banned" ? "876000h" : "none" }),
    signal: AbortSignal.timeout(8000)
  });
  return response.ok;
}

async function upsertProject(input, user, req) {
  assertCreationAllowed(user);
  const project = normalizeProject(input);
  await ensureUserProfile(user, req);

  return withTransaction(async (connection) => {
    const existing = await connection.execute(
      `select id, user_id from webtoon_projects where id = :id`,
      { id: project.id }
    );

    if (existing.rows.length && !isAdminIdentity(user) && existing.rows[0].USER_ID !== user.id) {
      throw httpError("project_access_denied", 403);
    }

    const mayPublish = isAdminIdentity(user);
    project.status = mayPublish ? project.status : "draft";
    project.isPublic = mayPublish ? project.isPublic : false;
    project.project.status = project.status;
    project.project.isPublic = project.isPublic;
    if (project.status === "published" || project.isPublic) {
      assertProjectPublishReady(project.project);
    }

    const binds = {
      id: project.id,
      user_id: user.id,
      title: project.title,
      idea: { val: project.idea, type: oracledb.CLOB },
      genre: project.genre,
      panels_json: clobJson(project.panels),
      project_json: clobJson(project.project),
      status: project.status,
      is_public: project.isPublic ? "Y" : "N"
    };

    if (existing.rows.length) {
      await connection.execute(
        `update webtoon_projects
            set user_id = :user_id,
                title = :title,
                idea = :idea,
                genre = :genre,
                panels_json = :panels_json,
                project_json = :project_json,
                status = :status,
                is_public = :is_public
          where id = :id`,
        binds
      );
    } else {
      await connection.execute(
        `insert into webtoon_projects (
          id, user_id, title, idea, genre, panels_json, project_json, status, is_public
        ) values (
          :id, :user_id, :title, :idea, :genre, :panels_json, :project_json, :status, :is_public
        )`,
        binds
      );
    }

    await syncPanelProductionRecords(connection, project);

    return getProject(project.id, connection);
  });
}

async function syncPanelProductionRecords(connection, project) {
  try {
    await connection.execute(
      `update webtoon_panel_versions set is_approved = 'N', is_stage_approved = 'N' where project_id = :project_id`,
      { project_id: project.id }
    );
    for (const panel of project.panels) {
      const versions = Array.isArray(panel.imageVersions) ? panel.imageVersions : [];
      for (const version of versions) {
        const versionId = boundedString(version?.id, "panelVersion.id", 120, { required: true });
        const versionKey = `${project.id}|${panel.id}|${versionId}`;
        const status = ["candidate", "approved", "needs-fix", "superseded"].includes(version?.status)
          ? version.status
          : "candidate";
        await connection.execute(
          `merge into webtoon_panel_versions target
           using (select :version_key as version_key from dual) source
              on (target.version_key = source.version_key)
           when matched then update set
             parent_version_id = :parent_version_id,
             source_asset_id = :source_asset_id,
             prompt_package_id = :prompt_package_id,
             edit_target = :edit_target,
             mask_asset_id = :mask_asset_id,
             render_stage = :render_stage,
             requested_quality = :requested_quality,
             version_status = :version_status,
             is_approved = :is_approved,
             is_stage_approved = :is_stage_approved,
             metadata_json = :metadata_json
           when not matched then insert (
             version_key, project_id, panel_id, version_id, parent_version_id,
             source_asset_id, prompt_package_id, edit_target, mask_asset_id,
             render_stage, requested_quality, version_status, is_approved, is_stage_approved, metadata_json
           ) values (
             :version_key, :project_id, :panel_id, :version_id, :parent_version_id,
             :source_asset_id, :prompt_package_id, :edit_target, :mask_asset_id,
             :render_stage, :requested_quality, :version_status, :is_approved, :is_stage_approved, :metadata_json
           )`,
          {
            version_key: versionKey,
            project_id: project.id,
            panel_id: panel.id,
            version_id: versionId,
            parent_version_id: nullableBoundedString(version.parentVersionId, "parentVersionId", 120),
            source_asset_id: nullableBoundedString(version.sourceAssetId || version.imageKey, "sourceAssetId", 500),
            prompt_package_id: nullableBoundedString(version.promptPackageId, "promptPackageId", 120),
            edit_target: nullableBoundedString(version.editTarget || "full", "editTarget", 40),
            mask_asset_id: nullableBoundedString(version.maskAssetId, "maskAssetId", 160),
            render_stage: version.renderStage === "draft" ? "draft" : "final",
            requested_quality: version.requestedQuality === "low" ? "low" : "high",
            version_status: status,
            is_approved: panel.approvedVersionId === versionId ? "Y" : "N",
            is_stage_approved: (version.renderStage === "draft" ? panel.draftApprovedVersionId : panel.finalApprovedVersionId || panel.approvedVersionId) === versionId ? "Y" : "N",
            metadata_json: clobJson(version)
          }
        );

        await connection.execute(
          `delete from webtoon_panel_qc_issues where version_key = :version_key`,
          { version_key: versionKey }
        );
        const issues = Array.isArray(version?.qc?.issues) ? version.qc.issues.slice(0, 40) : [];
        for (const issue of issues) {
          const severity = ["info", "warning", "error", "critical"].includes(issue?.severity)
            ? issue.severity
            : "warning";
          await connection.execute(
            `insert into webtoon_panel_qc_issues (
              id, version_key, project_id, panel_id, severity, category, issue_json
            ) values (
              :id, :version_key, :project_id, :panel_id, :severity, :category, :issue_json
            )`,
            {
              id: randomId(),
              version_key: versionKey,
              project_id: project.id,
              panel_id: panel.id,
              severity,
              category: nullableBoundedString(issue?.category, "qcIssue.category", 80),
              issue_json: clobJson(issue)
            }
          );
        }
      }
    }
  } catch (error) {
    if ([904, 942].includes(Number(error?.errorNum))) {
      console.warn("[oracle] panel version audit migration is incomplete; project JSON remains authoritative");
      return;
    }
    throw error;
  }
}

async function latestPublicProject() {
  return withConnection(async (connection) => {
    const result = await connection.execute(
      `select id, user_id, title, idea, genre, panels_json, project_json, status, is_public, view_count, updated_at
         from webtoon_projects
        where is_public = 'Y'
          and status = 'published'
        order by updated_at desc
        fetch first 1 rows only`
    );

    return result.rows.length ? mapProject(result.rows[0]) : null;
  });
}

async function getProject(id, existingConnection = null) {
  const projectId = boundedString(id, "id", 36, { required: true });
  const run = async (connection) => {
    const result = await connection.execute(
      `select id, user_id, title, idea, genre, panels_json, project_json, status, is_public, view_count, updated_at
         from webtoon_projects
        where id = :id`,
      { id: projectId }
    );
    return result.rows.length ? mapProject(result.rows[0]) : null;
  };

  return existingConnection ? run(existingConnection) : withConnection(run);
}

async function recordWebtoonProjectView(projectIdValue, user) {
  const projectId = boundedString(projectIdValue, "projectId", 36, { required: true });
  const counted = !isAdminIdentity(user);
  return withTransaction(async (connection) => {
    const target = await connection.execute(
      `select id from webtoon_projects
        where id = :project_id
          and is_public = 'Y'
          and status = 'published'`,
      { project_id: projectId }
    );
    if (!target.rows.length) throw httpError("not_found", 404);
    if (counted) {
      await connection.execute(
        `update webtoon_projects
            set view_count = view_count + 1
          where id = :project_id`,
        { project_id: projectId }
      );
    }
    const result = await connection.execute(
      `select view_count from webtoon_projects where id = :project_id`,
      { project_id: projectId }
    );
    return { projectId, viewCount: Number(result.rows[0].VIEW_COUNT || 0), counted };
  });
}

async function createJob(input, user, req) {
  assertCreationAllowed(user);
  const jobType = boundedString(input.jobType || input.job_type, "jobType", 60, { required: true });
  if (!["draft_generation", "panel_regenerate"].includes(jobType)) {
    throw httpError("invalid_job_type", 400);
  }
  const cost = generationCosts[jobType];

  const rawRequestPayload = input.requestPayload || input.request_payload || {};
  if (!rawRequestPayload || typeof rawRequestPayload !== "object" || Array.isArray(rawRequestPayload)) {
    throw httpError("invalid_job_request", 400);
  }
  const requestPayload = { ...rawRequestPayload };
  const renderStage = requestPayload.renderStage === "final" ? "final" : "draft";
  if (requestPayload.renderStage && !["draft", "final"].includes(requestPayload.renderStage)) {
    throw httpError("invalid_render_stage", 400);
  }
  requestPayload.renderStage = renderStage;
  requestPayload.requestedQuality = renderStage === "final" ? "high" : "low";
  if (jobType === "draft_generation" && renderStage === "final") {
    const packages = Array.isArray(requestPayload.promptPackages) ? requestPayload.promptPackages : [];
    const missingDraftReference = packages.some((item) => (
      !item?.sourceDraftVersionId
      || !Array.isArray(item.referenceManifest)
      || !item.referenceManifest.some((reference) => reference?.type === "approved-draft" && /^https:\/\//i.test(String(reference?.source || "")))
    ));
    if (!packages.length || missingDraftReference) {
      throw httpError("approved_draft_reference_required", 400);
    }
  }
  if (jobType === "panel_regenerate") {
    const regionMask = normalizeRegionMaskRequest(requestPayload.regionMask);
    if (regionMask) {
      requestPayload.regionMask = regionMask;
      requestPayload.regionMaskAssetId = regionMask.id;
      requestPayload.targetRegion = regionMask.bounds;
    } else {
      requestPayload.regionMask = null;
    }
  }
  assertJsonSize(requestPayload, contentLimits.jobRequestBytes, "job_request_too_large");

  const job = {
    id: randomId(),
    projectId: nullableBoundedString(input.projectId || input.project_id, "projectId", 36),
    jobType,
    scenarioKey: nullableBoundedString(input.scenarioKey || input.scenario_key, "scenarioKey", 100),
    cost,
    requestPayload,
    parentJobId: null,
    panelId: nullableBoundedString(requestPayload.panel?.id, "panelId", 120),
    promptPackageId: nullableBoundedString(requestPayload.promptPackage?.id, "promptPackageId", 120),
    attempt: 1
  };

  const ensuredProfile = await ensureUserProfile(user, req);
  const admin = isAdminIdentity(user);

  return withTransaction(async (connection) => {
    if (job.jobType === "draft_generation" && renderStage === "final") {
      await assertApprovedDraftReferences(connection, job, user);
    }
    let balanceAfter = admin ? 999 : Number(ensuredProfile.acorns);
    if (job.cost > 0 && !admin) {
      const profile = await selectProfileForUpdate(connection, user.id);
      const balance = Number(profile.ACORNS);
      if (balance < job.cost) {
        const error = new Error("not_enough_acorns");
        error.status = 409;
        throw error;
      }

      const nextBalance = balance - job.cost;
      await connection.execute(
        `update webtoon_profiles set acorns = :balance where user_id = :user_id`,
        { balance: nextBalance, user_id: user.id }
      );
      await connection.execute(
        `insert into webtoon_acorn_ledger (
          id, user_id, delta, balance_after, reason, ref_type, ref_id, metadata_json
        ) values (
          :id, :user_id, :delta, :balance_after, :reason, 'generation_job', :ref_id, :metadata_json
        )`,
        {
          id: randomId(),
          user_id: user.id,
          delta: -job.cost,
          balance_after: nextBalance,
          reason: job.jobType,
          ref_id: job.id,
          metadata_json: clobJson({ projectId: job.projectId })
        }
      );
      balanceAfter = nextBalance;
    }

    const packages = job.jobType === "draft_generation" && Array.isArray(job.requestPayload.promptPackages)
      ? job.requestPayload.promptPackages
      : [];
    let createdJob;
    let childCount = 0;
    if (packages.length) {
      const parentJob = {
        ...job,
        jobType: "episode_generation",
        panelId: null,
        promptPackageId: null
      };
      await insertGenerationJob(connection, parentJob, user.id, "running");
      const sourcePanels = Array.isArray(job.requestPayload.panels) ? job.requestPayload.panels : [];
      for (const [index, promptPackage] of packages.entries()) {
        const panelId = boundedString(promptPackage.panelId || `panel-${index + 1}`, "panelId", 120, { required: true });
        const panel = sourcePanels.find((item) => item?.id === panelId) || null;
        const childJob = {
          id: randomId(),
          projectId: job.projectId,
          parentJobId: parentJob.id,
          panelId,
          promptPackageId: nullableBoundedString(promptPackage.id, "promptPackageId", 120),
          jobType: "panel_generation",
          scenarioKey: job.scenarioKey,
          cost: 0,
          attempt: 1,
          requestPayload: {
            ...job.requestPayload,
            promptPackages: [promptPackage],
            panel,
            panelIndex: Number.isInteger(promptPackage.panelIndex) ? promptPackage.panelIndex : index
          }
        };
        assertJsonSize(childJob.requestPayload, contentLimits.jobRequestBytes, "job_request_too_large");
        await insertGenerationJob(connection, childJob, user.id, "ready");
        childCount += 1;
      }
      createdJob = await getJob(parentJob.id, connection);
    } else {
      await insertGenerationJob(connection, job, user.id, "ready");
      createdJob = await getJob(job.id, connection);
    }
    return {
      job: createdJob,
      childCount,
      profile: {
        acorns: balanceAfter,
        isAdmin: admin
      }
    };
  });
}

async function assertApprovedDraftReferences(connection, job, user) {
  if (!job.projectId) throw httpError("project_required", 400);
  const project = await getProject(job.projectId, connection);
  if (!project || (!isAdminIdentity(user) && project.userId !== user.id)) {
    throw httpError("project_not_found", 404);
  }
  const packages = Array.isArray(job.requestPayload.promptPackages) ? job.requestPayload.promptPackages : [];
  for (const promptPackage of packages) {
    const panelId = String(promptPackage?.panelId || "");
    const panel = (project.panels || []).find((item) => String(item?.id || "") === panelId);
    const versionId = String(promptPackage?.sourceDraftVersionId || "");
    const version = panel?.imageVersions?.find((item) => String(item?.id || "") === versionId);
    const reference = promptPackage?.referenceManifest?.find((item) => item?.type === "approved-draft");
    const storedSource = String(version?.sourceUrl || "");
    const requestedSource = String(reference?.source || "");
    const storedPath = storedSource.startsWith("/")
      ? storedSource
      : /^https?:\/\//i.test(storedSource) ? new URL(storedSource).pathname : "";
    const sourceMatches = Boolean(storedSource && requestedSource && (
      requestedSource === storedSource
      || (storedPath && requestedSource.endsWith(storedPath))
    ));
    const assetResult = sourceMatches
      ? await connection.execute(
          `select count(*) as asset_count
             from webtoon_assets
            where project_id = :project_id
              and panel_id = :panel_id
              and public_path = :public_path`,
          { project_id: job.projectId, panel_id: panelId, public_path: storedSource }
        )
      : null;
    const assetExists = Number(assetResult?.rows?.[0]?.ASSET_COUNT || 0) > 0;
    if (
      !panel
      || panel.draftApprovedVersionId !== versionId
      || version?.renderStage !== "draft"
      || version?.status !== "approved"
      || version?.qc?.overall !== "approved"
      || !sourceMatches
      || !assetExists
    ) {
      throw httpError("approved_draft_reference_mismatch", 409);
    }
  }
}

async function insertGenerationJob(connection, job, userId, status) {
  await connection.execute(
    `insert into webtoon_generation_jobs (
      id, user_id, project_id, parent_job_id, panel_id, prompt_package_id, attempt,
      job_type, scenario_key, cost, status, progress, request_payload
    ) values (
      :id, :user_id, :project_id, :parent_job_id, :panel_id, :prompt_package_id, :attempt,
      :job_type, :scenario_key, :cost, :status, 0, :request_payload
    )`,
    {
      id: job.id,
      user_id: userId,
      project_id: job.projectId,
      parent_job_id: job.parentJobId,
      panel_id: job.panelId,
      prompt_package_id: job.promptPackageId,
      attempt: job.attempt || 1,
      job_type: job.jobType,
      scenario_key: job.scenarioKey,
      cost: job.cost,
      status,
      request_payload: clobJson(job.requestPayload)
    }
  );
}

async function readyJobs(limit) {
  return withConnection(async (connection) => {
    const result = await connection.execute(
      `select id, user_id, project_id, parent_job_id, panel_id, prompt_package_id, attempt,
              job_type, scenario_key, cost, status, progress,
              request_payload, result_payload, error_message, created_at, updated_at
         from webtoon_generation_jobs
        where status = 'ready'
          and job_type <> 'episode_generation'
        order by created_at asc
        fetch first ${limit} rows only`
    );
    return result.rows.map(mapJob);
  });
}

async function getJobStatus(id, user) {
  return withConnection(async (connection) => {
    const job = await getJob(id, connection);
    if (!job) return null;
    if (!isAdminIdentity(user) && job.userId !== user.id) {
      throw httpError("job_access_denied", 403);
    }
    const result = await connection.execute(
      `select id, user_id, project_id, parent_job_id, panel_id, prompt_package_id, attempt,
              job_type, scenario_key, cost, status, progress,
              request_payload, result_payload, error_message, created_at, updated_at
         from webtoon_generation_jobs
        where parent_job_id = :parent_job_id
        order by created_at asc`,
      { parent_job_id: job.id }
    );
    return { job, children: result.rows.map(mapJob) };
  });
}

async function retryFailedJob(id) {
  boundedString(id, "id", 36, { required: true });
  return withTransaction(async (connection) => {
    const job = await getJob(id, connection);
    if (!job) return null;
    if (!["panel_generation", "panel_regenerate"].includes(job.jobType)) {
      throw httpError("job_not_retryable", 409);
    }
    if (job.status !== "failed") {
      throw httpError("job_not_failed", 409);
    }
    if (job.attempt >= 3) {
      throw httpError("job_retry_limit_reached", 409);
    }
    await connection.execute(
      `update webtoon_generation_jobs
          set status = 'ready',
              progress = 0,
              attempt = attempt + 1,
              result_payload = null,
              error_message = null
        where id = :id`,
      { id }
    );
    if (job.parentJobId) await refreshParentJob(connection, job.parentJobId);
    return getJob(id, connection);
  });
}

async function updateJob(id, input) {
  boundedString(id, "id", 36, { required: true });
  if (input.resultPayload !== undefined || input.result_payload !== undefined) {
    assertJsonSize(
      input.resultPayload ?? input.result_payload,
      contentLimits.jobResultBytes,
      "job_result_too_large"
    );
  }

  return withTransaction(async (connection) => {
    const allowedStatus = new Set(["ready", "running", "done", "failed", "canceled"]);
    if (input.status !== undefined && !allowedStatus.has(input.status)) {
      throw httpError("invalid_job_status", 400);
    }
    if (input.progress !== undefined) {
      const progress = Number(input.progress);
      if (!Number.isInteger(progress) || progress < 0 || progress > 100) {
        throw httpError("invalid_job_progress", 400);
      }
    }
    const patch = {
      status: allowedStatus.has(input.status) ? input.status : null,
      progress: input.progress === undefined ? null : Number(input.progress),
      result_payload: input.resultPayload ?? input.result_payload,
      error_message: nullableBoundedString(
        input.errorMessage ?? input.error_message,
        "errorMessage",
        contentLimits.errorMessage
      )
    };

    const current = await getJob(id, connection);
    if (!current) {
      return null;
    }

    const assignments = [];
    const bindings = { id };
    if (input.status !== undefined) {
      assignments.push("status = :status");
      bindings.status = patch.status;
    }
    if (input.progress !== undefined) {
      assignments.push("progress = :progress");
      bindings.progress = patch.progress;
    }
    if (patch.result_payload !== undefined) {
      assignments.push("result_payload = :result_payload");
      bindings.result_payload = clobJson(patch.result_payload);
    }
    if (input.errorMessage !== undefined || input.error_message !== undefined) {
      assignments.push("error_message = :error_message");
      bindings.error_message = patch.error_message;
    }

    if (assignments.length) {
      await connection.execute(
        `update webtoon_generation_jobs
            set ${assignments.join(", ")}
          where id = :id`,
        bindings
      );
    }

    if (current.parentJobId) {
      await refreshParentJob(connection, current.parentJobId);
    }

    return getJob(id, connection);
  });
}

async function refreshParentJob(connection, parentJobId) {
  const summary = await connection.execute(
    `select count(*) as total,
            sum(case when status = 'done' then 1 else 0 end) as done_count,
            sum(case when status = 'failed' then 1 else 0 end) as failed_count,
            round(avg(progress)) as avg_progress
       from webtoon_generation_jobs
      where parent_job_id = :parent_job_id`,
    { parent_job_id: parentJobId }
  );
  const row = summary.rows[0];
  const total = Number(row?.TOTAL || 0);
  const done = Number(row?.DONE_COUNT || 0);
  const failed = Number(row?.FAILED_COUNT || 0);
  const status = total > 0 && done === total ? "done" : failed > 0 ? "failed" : "running";
  const progress = total > 0 && done === total ? 100 : Number(row?.AVG_PROGRESS || 0);
  await connection.execute(
    `update webtoon_generation_jobs
        set status = :status,
            progress = :progress,
            result_payload = :result_payload
      where id = :id`,
    {
      id: parentJobId,
      status,
      progress,
      result_payload: clobJson({
        schemaVersion: "webtoon-episode-job-result/v1",
        total,
        done,
        failed,
        pending: Math.max(0, total - done - failed)
      })
    }
  );
}

async function getJob(id, connection) {
  const result = await connection.execute(
    `select id, user_id, project_id, parent_job_id, panel_id, prompt_package_id, attempt,
            job_type, scenario_key, cost, status, progress,
            request_payload, result_payload, error_message, created_at, updated_at
       from webtoon_generation_jobs
      where id = :id`,
    { id }
  );
  return result.rows.length ? mapJob(result.rows[0]) : null;
}

async function resolveAssetOwner(connection, { jobId, projectId }) {
  if (jobId) {
    const job = await connection.execute(
      "select user_id from webtoon_generation_jobs where id = :id",
      { id: jobId }
    );
    if (job.rows.length) {
      return job.rows[0].USER_ID;
    }
  }
  if (projectId) {
    const project = await connection.execute(
      "select user_id from webtoon_projects where id = :id",
      { id: projectId }
    );
    if (project.rows.length) {
      return project.rows[0].USER_ID;
    }
  }
  return config.adminUserId;
}

async function registerUploadedAsset(req, actorUser = null) {
  await ensureAdminProfile();

  const tempPath = req.file.path;
  const fileStats = await stat(tempPath);
  const detectedImage = await detectImageFile(tempPath);
  if (!detectedImage) {
    throw httpError("invalid_image_signature", 415);
  }
  const sha256 = await hashFile(tempPath);
  const metadata = {
    originalName: boundedString(
      req.file.originalname || "image",
      "originalName",
      contentLimits.uploadMetadata.originalName,
      { required: true }
    ),
    source: boundedString(
      req.body.source || "manual-download",
      "source",
      contentLimits.uploadMetadata.source,
      { required: true }
    ),
    note: boundedString(req.body.note || "", "note", contentLimits.uploadMetadata.note)
  };

  const projectId = nullableBoundedString(req.body.projectId || req.body.project_id, "projectId", 36);
  const jobId = nullableBoundedString(req.body.jobId || req.body.job_id, "jobId", 36);
  const panelId = nullableBoundedString(req.body.panelId || req.body.panel_id, "panelId", 120);
  const id = randomId();
  const storedName = `${new Date().toISOString().replace(/[:.]/g, "-")}_${sha256.slice(0, 16)}${detectedImage.extension}`;
  const finalPath = path.join(config.assetDir, storedName);
  const publicPath = `/assets/webtoon/${storedName}`;
  const publicUrl = config.publicBaseUrl ? `${config.publicBaseUrl}${publicPath}` : publicPath;
  await rename(tempPath, finalPath);

  try {
    return await withTransaction(async (connection) => {
      const assetOwnerId = await resolveAssetOwner(connection, { jobId, projectId });
      if (actorUser && !isAdminIdentity(actorUser) && actorUser.id !== assetOwnerId) {
        throw httpError("asset_owner_mismatch", 403);
      }
      await connection.execute(
        `insert into webtoon_assets (
          id, user_id, project_id, job_id, panel_id, file_name, mime_type, file_size,
          sha256, storage_path, public_path, metadata_json
        ) values (
          :id, :user_id, :project_id, :job_id, :panel_id, :file_name, :mime_type, :file_size,
          :sha256, :storage_path, :public_path, :metadata_json
        )`,
        {
          id,
          user_id: assetOwnerId,
          project_id: projectId,
          job_id: jobId,
          panel_id: panelId,
          file_name: storedName,
          mime_type: detectedImage.mimeType,
          file_size: fileStats.size,
          sha256,
          storage_path: finalPath,
          public_path: publicUrl,
          metadata_json: clobJson(metadata)
        }
      );

      await connection.execute(
        `insert into webtoon_asset_versions (
          id, asset_id, version_no, storage_path, public_path, metadata_json
        ) values (
          :id, :asset_id, 1, :storage_path, :public_path, :metadata_json
        )`,
        {
          id: randomId(),
          asset_id: id,
          storage_path: finalPath,
          public_path: publicUrl,
          metadata_json: clobJson({ initial: true })
        }
      );

      return {
        id,
        projectId,
        panelId,
        fileName: storedName,
        mimeType: detectedImage.mimeType,
        fileSize: fileStats.size,
        sha256,
        publicPath: publicUrl
      };
    });
  } catch (error) {
    await unlink(finalPath).catch(() => {});
    throw error;
  }
}

async function selectProfileForUpdate(connection, userId) {
  const result = await connection.execute(
    `select user_id, email, display_name, is_admin, acorns, account_status, guide_completed
       from webtoon_profiles
      where user_id = :user_id
      for update`,
    { user_id: userId }
  );

  if (!result.rows.length) {
    throw httpError("profile_not_found", 404);
  }

  return result.rows[0];
}

async function ensureAdminProfileInConnection(connection) {
  const result = await connection.execute(
    `select user_id from webtoon_profiles where user_id = :user_id`,
    { user_id: config.adminUserId }
  );

  if (!result.rows.length) {
    await connection.execute(
      `insert into webtoon_profiles (
        user_id, email, display_name, is_admin, account_type,
        nickname, nickname_normalized, nickname_status, nickname_changed_at,
        acorns, guide_completed, profile_json
      ) values (
        :user_id, :email, :display_name, 'Y', 'admin',
        :nickname, :nickname_normalized, 'active', systimestamp,
        20, 'N', :profile_json
      )`,
      {
        user_id: config.adminUserId,
        email: config.adminEmail,
        display_name: config.adminDisplayName,
        nickname: "시스템 보관함",
        nickname_normalized: normalizeStoryHeavenNickname("시스템 보관함"),
        profile_json: clobJson({ source: "oracle-api-bootstrap" })
      }
    );
  }
}

function normalizeProject(input) {
  const project = input.project && typeof input.project === "object" ? input.project : input;
  const sourcePanels = Array.isArray(project.panels) ? project.panels : [];
  if (sourcePanels.length < contentLimits.panelMin || sourcePanels.length > contentLimits.panelMax) {
    throw httpError("panel_count_out_of_range", 400);
  }

  const panels = sourcePanels.map(normalizePanel);
  if (new Set(panels.map((panel) => panel.id)).size !== panels.length) {
    throw httpError("duplicate_panel_id", 400);
  }
  const title = boundedString(project.title || "Untitled Webtoon", "title", contentLimits.title, { required: true });
  const idea = boundedString(project.idea || "", "idea", contentLimits.story);
  const genre = boundedString(project.genre || "modern-awakening", "genre", 80, { required: true });
  if (genre !== "modern-awakening") {
    throw httpError("unsupported_genre", 400);
  }

  const safeProject = {
    schemaVersion: clampInt(project.schemaVersion, 1, 20, 2),
    id: boundedString(project.id || project.remoteId || randomId(), "id", 36, { required: true }),
    title,
    idea,
    episodeLabel: boundedString(project.episodeLabel || "EP.01", "episodeLabel", 40),
    synopsis: boundedString(project.synopsis || "", "synopsis", 600),
    templateId: boundedString(project.templateId || "", "templateId", 80),
    episodeStory: boundedString(project.episodeStory || "", "episodeStory", contentLimits.story),
    nextEpisodeStory: boundedString(project.nextEpisodeStory || "", "nextEpisodeStory", contentLimits.story),
    genre,
    tone: boundedString(project.tone || "bright", "tone", 30),
    status: ["draft", "published", "archived"].includes(project.status) ? project.status : "draft",
    isPublic: project.isPublic === true || project.is_public === true || project.is_public === "Y",
    hasUnpublishedChanges: project.hasUnpublishedChanges === true,
    panelCount: panels.length,
    episodePlan: normalizeEpisodePlan(project.episodePlan),
    storyIntent: normalizeJsonSection(project.storyIntent, 48 * 1024, "story_intent_too_large"),
    aiSuggestions: normalizeJsonSection(project.aiSuggestions, 48 * 1024, "story_suggestions_too_large", []),
    seriesBible: normalizeJsonSection(project.seriesBible, 96 * 1024, "series_bible_too_large"),
    scenePlans: normalizeJsonSection(project.scenePlans, 128 * 1024, "scene_plans_too_large", []),
    storyboardApproval: normalizeJsonSection(project.storyboardApproval, 32 * 1024, "storyboard_approval_too_large"),
    promptPackages: normalizeJsonSection(project.promptPackages, 768 * 1024, "prompt_packages_too_large", []),
    generationScope: ["representative", "remaining"].includes(project.generationScope) ? project.generationScope : "representative",
    visualWorkflow: normalizeJsonSection(project.visualWorkflow, 8 * 1024, "visual_workflow_too_large", {
      schemaVersion: "webtoon-visual-workflow/v1",
      stage: "storyboard-review",
      generationPass: "draft"
    }),
    publishLocales: Array.isArray(project.publishLocales)
      ? [...new Set(["ko", ...project.publishLocales.filter((locale) => ["en", "ja"].includes(locale))])].slice(0, 3)
      : ["ko"],
    productionStage: boundedString(project.productionStage || "story-draft", "productionStage", 60),
    generationJobId: boundedString(project.generationJobId || "", "generationJobId", 80),
    panels,
    updatedAt: boundedString(project.updatedAt || new Date().toISOString(), "updatedAt", 60)
  };
  assertJsonSize(safeProject, contentLimits.projectJsonBytes, "project_too_large");

  return {
    id: safeProject.id,
    title,
    idea,
    genre,
    panels,
    project: safeProject,
    status: safeProject.status,
    isPublic: safeProject.isPublic
  };
}

function normalizePanel(panel, index) {
  const source = panel && typeof panel === "object" ? panel : {};
  const accent = /^#[0-9a-f]{6}$/i.test(String(source.accent || "")) ? source.accent : "#69c8ff";
  return {
    id: boundedString(source.id || `panel-${index + 1}`, `panels[${index}].id`, contentLimits.panel.id, { required: true }),
    sceneId: boundedString(source.sceneId || `scene-${index + 1}`, `panels[${index}].sceneId`, 120),
    beat: boundedString(source.beat || "", `panels[${index}].beat`, contentLimits.panel.beat, { required: true }),
    camera: boundedString(source.camera || "wide", `panels[${index}].camera`, contentLimits.panel.camera, { required: true }),
    line: boundedString(source.line || "", `panels[${index}].line`, contentLimits.panel.line),
    sfx: boundedString(source.sfx || "", `panels[${index}].sfx`, contentLimits.panel.sfx),
    phase: boundedString(source.phase || "development", `panels[${index}].phase`, contentLimits.panel.phase),
    accent,
    note: boundedString(source.note || "", `panels[${index}].note`, contentLimits.panel.note),
    reaction: boundedString(source.reaction || "", `panels[${index}].reaction`, 180),
    frameX: clampNumber(source.frameX, 0, 100, 50),
    frameY: clampNumber(source.frameY, 0, 100, 50),
    gapAfter: clampNumber(source.gapAfter, 16, 180, 46),
    overlayVisibility: normalizeJsonSection(source.overlayVisibility, 4 * 1024, "overlay_visibility_too_large"),
    overlayPositions: normalizeJsonSection(source.overlayPositions, 4 * 1024, "overlay_positions_too_large"),
    panelSpec: normalizeJsonSection(source.panelSpec, 32 * 1024, "panel_spec_too_large"),
    storyboardStatus: ["pending", "approved"].includes(source.storyboardStatus) ? source.storyboardStatus : "pending",
    textObjects: normalizeJsonSection(source.textObjects, 32 * 1024, "text_objects_too_large", []),
    imageVersions: normalizeJsonSection(source.imageVersions, 64 * 1024, "image_versions_too_large", []),
    currentVersionId: boundedString(source.currentVersionId || "", `panels[${index}].currentVersionId`, 120),
    draftApprovedVersionId: boundedString(source.draftApprovedVersionId || "", `panels[${index}].draftApprovedVersionId`, 120),
    finalApprovedVersionId: boundedString(source.finalApprovedVersionId || source.approvedVersionId || "", `panels[${index}].finalApprovedVersionId`, 120),
    approvedVersionId: boundedString(source.approvedVersionId || "", `panels[${index}].approvedVersionId`, 120),
    qcStatus: ["missing", "pending", "needs-fix", "approved"].includes(source.qcStatus) ? source.qcStatus : "missing",
    lastRegenerationRequest: normalizeJsonSection(source.lastRegenerationRequest, 8 * 1024, "regeneration_request_too_large"),
    imageKey: boundedString(source.imageKey || "", `panels[${index}].imageKey`, contentLimits.panel.imageKey),
    imageName: boundedString(source.imageName || "", `panels[${index}].imageName`, contentLimits.panel.imageName),
    imageUpdatedAt: boundedString(source.imageUpdatedAt || "", `panels[${index}].imageUpdatedAt`, 60)
  };
}

function assertProjectPublishReady(project) {
  const issues = [];
  const panels = Array.isArray(project?.panels) ? project.panels : [];
  const locales = Array.isArray(project?.publishLocales) && project.publishLocales.includes("ko")
    ? [...new Set(project.publishLocales.filter((locale) => ["ko", "en", "ja"].includes(locale)))]
    : ["ko"];

  if (!project?.storyIntent?.approvedAt && !project?.episodePlan?.developmentApprovedAt) {
    issues.push("story_not_approved");
  }

  panels.forEach((panel, index) => {
    if (panel.storyboardStatus !== "approved") {
      issues.push(`panel_${index + 1}_storyboard_not_approved`);
    }
    const versions = Array.isArray(panel.imageVersions) ? panel.imageVersions : [];
    const finalVersionId = String(panel.finalApprovedVersionId || panel.approvedVersionId || "");
    const current = versions.find((version) => String(version?.id || "") === finalVersionId);
    if (!current || !finalVersionId) {
      issues.push(`panel_${index + 1}_version_not_approved`);
    } else if ((current.renderStage && current.renderStage !== "final") || current.status !== "approved" || current.qc?.overall !== "approved") {
      issues.push(`panel_${index + 1}_qc_not_approved`);
    }

    const textObjects = Array.isArray(panel.textObjects) ? panel.textObjects : [];
    textObjects.filter((item) => item?.visible !== false).forEach((item) => {
      locales.forEach((locale) => {
        const text = String(item?.textByLocale?.[locale] || "").trim();
        if (!text) {
          issues.push(`panel_${index + 1}_${locale}_text_missing`);
        } else if (serverTextLikelyOverflows(item, locale, text)) {
          issues.push(`panel_${index + 1}_${locale}_text_overflow`);
        }
      });
    });
  });

  if (!panels.length) issues.push("panels_missing");
  if (issues.length) {
    const error = httpError("publish_gate_failed", 409);
    error.details = issues.slice(0, 12);
    throw error;
  }
}

function serverTextLikelyOverflows(item, locale, text) {
  const compactLength = text.replace(/\s+/gu, "").length;
  const limits = {
    dialogue: locale === "en" ? 105 : 68,
    thought: locale === "en" ? 105 : 68,
    line: locale === "en" ? 105 : 68,
    narration: locale === "en" ? 170 : 112,
    sfx: 24
  };
  return compactLength > (limits[item?.kind] || 88) || text.split(/\r?\n/u).length > 4;
}

function normalizeEpisodePlan(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  assertJsonSize(value, 32 * 1024, "episode_plan_too_large");
  return value;
}

function normalizeJsonSection(value, maxBytes, errorCode, fallback = {}) {
  if (value === undefined || value === null) {
    return fallback;
  }
  if (typeof value !== "object") {
    throw httpError(errorCode, 400);
  }
  assertJsonSize(value, maxBytes, errorCode);
  return JSON.parse(JSON.stringify(value));
}

function normalizeRegionMaskRequest(value) {
  if (value === undefined || value === null) {
    return null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw httpError("invalid_region_mask", 400);
  }

  const schemaVersion = boundedString(value.schemaVersion, "regionMask.schemaVersion", 60, { required: true });
  if (schemaVersion !== "webtoon-region-mask/v1") {
    throw httpError("unsupported_region_mask_schema", 400);
  }
  if (value.mimeType !== "image/png") {
    throw httpError("invalid_region_mask_mime", 400);
  }

  const match = /^data:image\/png;base64,([a-z0-9+/]+={0,2})$/i.exec(String(value.dataUrl || ""));
  if (!match) {
    throw httpError("invalid_region_mask_data", 400);
  }
  const png = Buffer.from(match[1], "base64");
  if (!png.length || png.length > contentLimits.regionMaskBytes) {
    throw httpError("region_mask_too_large", 413);
  }
  if (
    png.length < 24
    || png.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a"
    || png.subarray(12, 16).toString("ascii") !== "IHDR"
  ) {
    throw httpError("invalid_region_mask_png", 400);
  }

  const pngWidth = png.readUInt32BE(16);
  const pngHeight = png.readUInt32BE(20);
  if (pngWidth !== 320 || pngHeight !== 480) {
    throw httpError("invalid_region_mask_dimensions", 400);
  }
  const declaredWidth = Number(value.width);
  const declaredHeight = Number(value.height);
  if (declaredWidth !== pngWidth || declaredHeight !== pngHeight) {
    throw httpError("region_mask_dimension_mismatch", 400);
  }

  const coverage = Number(value.coverage);
  if (!Number.isFinite(coverage) || coverage < 0.0005 || coverage > 1) {
    throw httpError("invalid_region_mask_coverage", 400);
  }
  const bounds = normalizeRegionMaskBounds(value.bounds);
  const id = boundedString(value.id, "regionMask.id", 80, { required: true });
  if (!/^brush-fnv1a-[a-f0-9]{8}$/i.test(id)) {
    throw httpError("invalid_region_mask_id", 400);
  }
  const hash = boundedString(value.hash, "regionMask.hash", 40, { required: true });
  const expectedHash = fnv1aText(`data:image/png;base64,${match[1]}`);
  if (!/^fnv1a-[a-f0-9]{8}$/i.test(hash) || hash !== expectedHash || id !== `brush-${hash}`) {
    throw httpError("invalid_region_mask_hash", 400);
  }

  return {
    schemaVersion,
    id,
    mimeType: "image/png",
    width: pngWidth,
    height: pngHeight,
    coverage: Math.round(coverage * 10000) / 10000,
    encodedBytes: png.length,
    bounds,
    hash,
    dataUrl: `data:image/png;base64,${match[1]}`
  };
}

function normalizeRegionMaskBounds(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) || value.mode !== "brush-mask") {
    throw httpError("invalid_region_mask_bounds", 400);
  }
  const x = Number(value.x);
  const y = Number(value.y);
  const width = Number(value.width);
  const height = Number(value.height);
  const values = [x, y, width, height];
  if (
    values.some((number) => !Number.isFinite(number))
    || x < 0 || y < 0 || width <= 0 || height <= 0
    || x + width > 100.1 || y + height > 100.1
  ) {
    throw httpError("invalid_region_mask_bounds", 400);
  }
  return {
    mode: "brush-mask",
    unit: "percent",
    x: Math.round(x * 10) / 10,
    y: Math.round(y * 10) / 10,
    width: Math.round(width * 10) / 10,
    height: Math.round(height * 10) / 10
  };
}

function mapProfile(row) {
  return {
    userId: row.USER_ID,
    email: row.EMAIL,
    displayName: row.DISPLAY_NAME,
    isAdmin: row.IS_ADMIN === "Y",
    accountType: row.ACCOUNT_TYPE || (row.IS_ADMIN === "Y" ? "admin" : "human"),
    nickname: row.NICKNAME || row.DISPLAY_NAME || "",
    nicknameStatus: row.NICKNAME_STATUS || "temporary",
    nicknameChangedAt: row.NICKNAME_CHANGED_AT || null,
    acorns: Number(row.ACORNS || 0),
    accountStatus: row.ACCOUNT_STATUS || "active",
    bannedAt: row.BANNED_AT || null,
    banReason: row.BAN_REASON || "",
    lastSeenAt: row.LAST_SEEN_AT || null,
    loginCount: Number(row.LOGIN_COUNT || 0),
    ipFingerprint: shortHash(row.LAST_IP_HASH),
    userAgent: row.LAST_USER_AGENT || "unknown",
    guideCompleted: row.GUIDE_COMPLETED === "Y"
  };
}

function mapProject(row) {
  const panels = parseJson(row.PANELS_JSON, []);
  const project = parseJson(row.PROJECT_JSON, {});
  return {
    ...project,
    id: project.id || `oracle-${row.ID}`,
    remoteId: row.ID,
    userId: row.USER_ID,
    title: row.TITLE,
    idea: row.IDEA || "",
    genre: row.GENRE,
    panelCount: panels.length,
    panels,
    status: row.STATUS,
    isPublic: row.IS_PUBLIC === "Y",
    viewCount: Number(row.VIEW_COUNT || 0),
    updatedAt: row.UPDATED_AT
  };
}

function mapJob(row) {
  return {
    id: row.ID,
    userId: row.USER_ID,
    projectId: row.PROJECT_ID,
    parentJobId: row.PARENT_JOB_ID || null,
    panelId: row.PANEL_ID || null,
    promptPackageId: row.PROMPT_PACKAGE_ID || null,
    attempt: Number(row.ATTEMPT || 1),
    jobType: row.JOB_TYPE,
    scenarioKey: row.SCENARIO_KEY,
    cost: Number(row.COST || 0),
    status: row.STATUS,
    progress: Number(row.PROGRESS || 0),
    requestPayload: parseJson(row.REQUEST_PAYLOAD, {}),
    resultPayload: parseJson(row.RESULT_PAYLOAD, null),
    errorMessage: row.ERROR_MESSAGE,
    createdAt: row.CREATED_AT,
    updatedAt: row.UPDATED_AT
  };
}

async function verifySupabaseGoogleUser(token) {
  const response = await fetch(`${config.supabaseUrl}/auth/v1/user`, {
    headers: {
      apikey: config.supabasePublishableKey,
      Authorization: `Bearer ${token}`
    },
    signal: AbortSignal.timeout(8000)
  });
  if (!response.ok) {
    if ([401, 403].includes(response.status)) throw httpError("invalid_auth_token", 401);
    throw httpError("auth_service_unavailable", 503);
  }

  const source = await response.json();
  const providers = new Set([
    source.app_metadata?.provider,
    ...(Array.isArray(source.app_metadata?.providers) ? source.app_metadata.providers : []),
    ...(Array.isArray(source.identities) ? source.identities.map((identity) => identity.provider) : [])
  ].filter(Boolean));
  if (!providers.has("google")) {
    throw httpError("google_login_required", 403);
  }

  const email = normalizeEmail(source.email);
  if (!source.id || !email || !source.email_confirmed_at) {
    throw httpError("verified_google_email_required", 403);
  }

  return {
    id: boundedString(source.id, "userId", 80, { required: true }),
    email,
    displayName: String(
      source.user_metadata?.full_name
        || source.user_metadata?.name
        || email.split("@")[0]
    ).trim().slice(0, 200),
    provider: "google"
  };
}

async function existingAccountStatus(userId) {
  return withConnection(async (connection) => {
    const result = await connection.execute(
      "select account_status from webtoon_profiles where user_id = :user_id",
      { user_id: userId }
    );
    return result.rows[0]?.ACCOUNT_STATUS || "new";
  });
}

async function recordSecurityEvent(event) {
  return withTransaction((connection) => insertSecurityEvent(connection, event));
}

async function insertSecurityEvent(connection, {
  req,
  userId = null,
  eventType,
  severity = "info",
  details = {}
}) {
  const safeEventType = boundedString(eventType, "eventType", 60, { required: true });
  const safeSeverity = new Set(["info", "warn", "high"]).has(severity) ? severity : "info";
  assertJsonSize(details, 16 * 1024, "security_details_too_large");
  await connection.execute(
    `insert into webtoon_security_events (
      id, user_id, event_type, severity, ip_hash, user_agent_category,
      details_json, expires_at
    ) values (
      :id, :user_id, :event_type, :severity, :ip_hash, :user_agent_category,
      :details_json, systimestamp + numtodsinterval(:retention_days, 'DAY')
    )`,
    {
      id: randomId(),
      user_id: userId ? boundedString(userId, "userId", 80) : null,
      event_type: safeEventType,
      severity: safeSeverity,
      ip_hash: hashClientIp(req),
      user_agent_category: classifyUserAgent(req?.get?.("user-agent")),
      details_json: clobJson(details),
      retention_days: config.securityRetentionDays
    }
  );
}

function bearerToken(req) {
  const authorization = String(req.get("authorization") || "");
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || "";
}

function isAdminIdentity(user) {
  return Boolean(
    user
    && user.provider === "google"
    && normalizeEmail(user.email) === config.adminEmail
  );
}

function canCreate(user) {
  return !config.adminOnlyCreation || isAdminIdentity(user);
}

function assertCreationAllowed(user) {
  if (!canCreate(user)) {
    throw httpError("development_in_progress", 403);
  }
}

function withCreationCapability(profile, user) {
  return {
    ...profile,
    canCreate: canCreate(user),
    creationMode: config.adminOnlyCreation ? "admin_test" : "members"
  };
}

function normalizeEmail(value) {
  return String(value || "").trim().toLowerCase();
}

function hashClientIp(req) {
  const source = req ? clientIp(req) : "server-internal";
  return crypto
    .createHmac("sha256", config.securityHashSecret)
    .update(String(source).slice(0, 160))
    .digest("hex");
}

function shortHash(value) {
  return value ? String(value).slice(0, 12) : "";
}

function classifyUserAgent(value) {
  const userAgent = String(value || "").toLowerCase();
  const device = /ipad|tablet/.test(userAgent)
    ? "tablet"
    : /mobile|android|iphone/.test(userAgent)
      ? "mobile"
      : "desktop";
  const browser = userAgent.includes("edg/")
    ? "edge"
    : userAgent.includes("firefox/")
      ? "firefox"
      : userAgent.includes("chrome/")
        ? "chrome"
        : userAgent.includes("safari/")
          ? "safari"
          : "other";
  return `${device}:${browser}`;
}

async function withConnection(callback) {
  const connection = await pool.getConnection();
  try {
    await ensureOracleSession(connection);
    return await callback(connection);
  } finally {
    await connection.close();
  }
}

async function ensureOracleSession(connection) {
  if (oracleSessionConfigured.has(connection)) return;
  await connection.execute("alter session set time_zone = '+09:00'");
  await connection.execute(`alter session set nls_date_format = 'YYYY-MM-DD"T"HH24:MI:SS'`);
  await connection.execute(`alter session set nls_timestamp_format = 'YYYY-MM-DD"T"HH24:MI:SS.FF3'`);
  await connection.execute(`alter session set nls_timestamp_tz_format = 'YYYY-MM-DD"T"HH24:MI:SS.FF3TZH:TZM'`);
  oracleSessionConfigured.add(connection);
}

async function withTransaction(callback) {
  return withConnection(async (connection) => {
    try {
      const value = await callback(connection);
      await connection.commit();
      return value;
    } catch (error) {
      await connection.rollback().catch(() => {});
      throw error;
    }
  });
}

async function hashFile(filePath) {
  const hash = crypto.createHash("sha256");
  await new Promise((resolve, reject) => {
    const stream = createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", resolve);
    stream.on("error", reject);
  });
  return hash.digest("hex");
}

async function detectImageFile(filePath) {
  const handle = await open(filePath, "r");
  try {
    const signature = Buffer.alloc(16);
    const { bytesRead } = await handle.read(signature, 0, signature.length, 0);
    const bytes = signature.subarray(0, bytesRead);

    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return { extension: ".jpg", mimeType: "image/jpeg" };
    }
    if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
      return { extension: ".png", mimeType: "image/png" };
    }
    if (
      bytes.length >= 12
      && bytes.subarray(0, 4).toString("ascii") === "RIFF"
      && bytes.subarray(8, 12).toString("ascii") === "WEBP"
    ) {
      return { extension: ".webp", mimeType: "image/webp" };
    }
    return null;
  } finally {
    await handle.close();
  }
}

async function loadDotEnv() {
  let text = "";
  try {
    text = await readFile(path.resolve(".env"), "utf8");
  } catch {
    return;
  }
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }
    const equalsAt = trimmed.indexOf("=");
    if (equalsAt < 1) {
      continue;
    }
    const key = trimmed.slice(0, equalsAt).trim();
    const value = trimmed.slice(equalsAt + 1).trim().replace(/^["']|["']$/g, "");
    if (!process.env[key]) {
      process.env[key] = value;
    }
  }
}

function clobJson(value) {
  return { val: JSON.stringify(value ?? null), type: oracledb.CLOB };
}

function parseJson(value, fallback) {
  if (!value) {
    return fallback;
  }
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function requiredEnv(name) {
  const value = process.env[name];
  if (!value || value.includes("replace_with")) {
    throw new Error(`${name} is required.`);
  }
  return value;
}

function boundedString(value, name, max, { required = false } = {}) {
  const string = String(value ?? "").trim();
  if (required && !string) {
    throw httpError(`${name}_required`, 400);
  }
  if (string.length > max) {
    throw httpError(`${name}_too_long`, 400);
  }
  return string;
}

function nullableBoundedString(value, name, max) {
  if (value === undefined || value === null || value === "") {
    return null;
  }
  return boundedString(value, name, max, { required: true });
}

function optionalHttpsUrl(value, name, max) {
  const string = boundedString(value || "", name, max);
  if (!string) return null;
  let parsed;
  try {
    parsed = new URL(string);
  } catch {
    throw httpError(`${name}_invalid`, 400);
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    throw httpError(`${name}_invalid`, 400);
  }
  return parsed.toString();
}

function assertJsonSize(value, maxBytes, code) {
  let json;
  try {
    json = JSON.stringify(value ?? null);
  } catch {
    throw httpError("invalid_json_payload", 400);
  }
  if (Buffer.byteLength(json, "utf8") > maxBytes) {
    throw httpError(code, 413);
  }
}

function httpError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function randomId() {
  return crypto.randomUUID();
}

function fnv1aText(value) {
  let hash = 2166136261;
  for (const character of String(value || "")) {
    hash ^= character.codePointAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return `fnv1a-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

function splitCsv(value) {
  return value.split(",").map((item) => item.trim()).filter(Boolean);
}

function parseBoolean(value, fallback = false) {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }
  return new Set(["1", "true", "yes", "on"]).has(String(value).trim().toLowerCase());
}

function requiredStrongSecret(name) {
  const value = requiredEnv(name);
  if (value.length < 32 || /replace|example|changeme/i.test(value)) {
    throw new Error(`${name} must be a non-placeholder secret of at least 32 characters`);
  }
  return value;
}

function trimTrailingSlash(value) {
  return String(value || "").replace(/\/+$/, "");
}

function oracleTimestampString(value) {
  return new Date(value).toISOString().replace(/Z$/u, "+00:00");
}

function clampInt(value, min, max, fallback) {
  const number = Number.parseInt(value, 10);
  if (!Number.isFinite(number)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, number));
}

function clampNumber(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, number));
}

function constantTokenEquals(actual, expected) {
  if (!actual || !expected) {
    return false;
  }
  const a = Buffer.from(String(actual));
  const b = Buffer.from(String(expected));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function createRateLimiter({ name, limit, windowMs, keyResolver, skip = null }) {
  const buckets = new Map();

  return (req, res, next) => {
    if (typeof skip === "function" && skip(req)) {
      next();
      return;
    }
    const now = Date.now();
    const windowNumber = Math.floor(now / windowMs);
    const key = `${String(keyResolver(req)).slice(0, 200)}|${windowNumber}`;
    const count = (buckets.get(key) || 0) + 1;
    buckets.set(key, count);
    const resetAt = (windowNumber + 1) * windowMs;

    res.set("RateLimit-Limit", String(limit));
    res.set("RateLimit-Remaining", String(Math.max(0, limit - count)));
    res.set("RateLimit-Reset", String(Math.ceil(resetAt / 1000)));

    if (count === 1 && buckets.size > 5000) {
      pruneRateBuckets(buckets, now, windowMs);
    }

    if (count > limit) {
      const retryAfterSeconds = Math.max(1, Math.ceil((resetAt - now) / 1000));
      if (count === limit + 1) {
        recordSecurityEvent({
          req,
          userId: req.user?.id,
          eventType: "rate_limited",
          severity: "warn",
          details: {
            limiter: name,
            path: req.path,
            method: req.method,
            limit,
            windowSeconds: Math.ceil(windowMs / 1000),
            retryAfterSeconds,
            authenticated: Boolean(req.user?.id)
          }
        }).catch(() => {});
      }
      res.set("Retry-After", String(retryAfterSeconds));
      res.status(429).json({ error: "rate_limited", retryAfterSeconds });
      return;
    }

    next();
  };
}

function createApiRateLimiter({ name, keyPrefix, includeProfileBucket = true, skipMutation = null }) {
  const profileLimiter = createRateLimiter({
    name: `${name}_profile_ip`,
    limit: config.profileRateLimitPerWindow,
    windowMs: config.rateLimitWindowMs,
    keyResolver: (req) => `${keyPrefix}-profile:${clientIp(req)}`
  });
  const readLimiter = createRateLimiter({
    name: `${name}_read_ip`,
    limit: config.readRateLimitPerWindow,
    windowMs: config.rateLimitWindowMs,
    keyResolver: (req) => `${keyPrefix}-read:${clientIp(req)}`
  });
  const mutationLimiter = createRateLimiter({
    name: `${name}_mutation_ip`,
    limit: config.rateLimitPerWindow,
    windowMs: config.rateLimitWindowMs,
    keyResolver: (req) => `${keyPrefix}-mutation:${clientIp(req)}`,
    skip: skipMutation
  });

  return (req, res, next) => {
    if (includeProfileBucket && req.method === "GET" && req.path === "/profile") {
      profileLimiter(req, res, next);
      return;
    }
    if (isReadRequest(req)) {
      readLimiter(req, res, next);
      return;
    }
    mutationLimiter(req, res, next);
  };
}

function isReadRequest(req) {
  return req.method === "GET" || req.method === "HEAD";
}

function adminRateLimiter(req, res, next) {
  if (isReadRequest(req)) {
    adminReadRateLimiter(req, res, next);
    return;
  }
  adminMutationRateLimiter(req, res, next);
}

function isSerialEmergencyPauseRequest(req) {
  const path = String(req.originalUrl || "").split("?", 1)[0];
  return req.method === "POST"
    && path === "/api/storyheaven/operator/serial-engine/system"
    && String(req.body?.action || "").trim() === "pause";
}

function serialSystemRateLimiter(req, res, next) {
  if (String(req.body?.action || "").trim() === "pause") {
    next();
    return;
  }
  adminRateLimiter(req, res, next);
}

function clearSerialPausePersistenceRetry() {
  if (storyHeavenSerialPauseRetryTimer) clearTimeout(storyHeavenSerialPauseRetryTimer);
  storyHeavenSerialPauseRetryTimer = null;
}

function scheduleSerialPausePersistenceRetry(attempt = 1) {
  if (storyHeavenSerialPauseRetryTimer || !storyHeavenSerialEmergencyPaused) return;
  storyHeavenSerialPauseRetryTimer = setTimeout(async () => {
    storyHeavenSerialPauseRetryTimer = null;
    if (!storyHeavenSerialEmergencyPaused) return;
    try {
      await storyHeavenSerialService.setSystemPaused(true);
      console.log(`[storyheaven] emergency pause persisted after retry ${attempt}`);
    } catch (error) {
      console.error(`[storyheaven] emergency pause persistence retry ${attempt} failed`, error?.message || error);
      scheduleSerialPausePersistenceRetry(Math.min(attempt + 1, 12));
    }
  }, Math.min(5_000 * attempt, 60_000));
  storyHeavenSerialPauseRetryTimer.unref?.();
}

function pruneRateBuckets(buckets, now, windowMs) {
  const current = Math.floor(now / windowMs);
  for (const key of buckets.keys()) {
    const bucketWindow = Number(key.slice(key.lastIndexOf("|") + 1));
    if (!Number.isFinite(bucketWindow) || bucketWindow < current - 1) {
      buckets.delete(key);
    }
  }
}

function clientIp(req) {
  return String(req.ip || req.socket?.remoteAddress || "unknown").trim();
}

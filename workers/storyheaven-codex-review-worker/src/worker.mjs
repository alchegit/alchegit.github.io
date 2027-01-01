import { spawn } from "node:child_process";
import { interactiveBooks, prepareChapter, submitChapter } from "./interactive.mjs";
import crypto from "node:crypto";
import { hostname } from "node:os";
import path from "node:path";
import process from "node:process";
import { maintainSerialLease } from "./serial-lease.mjs";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import {
  buildModerationPrompt,
  finalizeSecondaryReview,
  partitionModerationJobs,
  parseModerationOutput,
  shouldEscalateReview,
  toApiResult
} from "./moderation.mjs";
import {
  buildSerialJsonRepairPrompt,
  buildSerialPrompt,
  mergeCodexUsage,
  parseCodexJsonlUsage,
  parseSerialOutput,
  selectSerialModel
} from "./serial.mjs";

await loadDotEnv();

const args = new Set(process.argv.slice(2));
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const config = {
  apiBaseUrl: requiredEnv("ORACLE_API_BASE_URL").replace(/\/+$/u, ""),
  workerToken: requiredEnv("WEBTOON_WORKER_TOKEN"),
  workerId: process.env.STORYHEAVEN_REVIEW_WORKER_ID || `storyheaven-${hostname()}`,
  batchSize: boundedInt(process.env.STORYHEAVEN_REVIEW_BATCH_SIZE, 1, 10, 10),
  requestMaxCharacters: boundedInt(process.env.STORYHEAVEN_REVIEW_REQUEST_MAX_CHARACTERS, 4_000, 48_000, 24_000),
  requestMaxItems: boundedInt(process.env.STORYHEAVEN_REVIEW_REQUEST_MAX_ITEMS, 1, 10, 6),
  pollMs: boundedInt(process.env.STORYHEAVEN_REVIEW_POLL_MS, 2_000, 300_000, 10_000),
  pollMaxMs: boundedInt(process.env.STORYHEAVEN_REVIEW_POLL_MAX_MS, 10_000, 600_000, 60_000),
  requestTimeoutMs: boundedInt(process.env.STORYHEAVEN_REVIEW_REQUEST_TIMEOUT_MS, 5_000, 120_000, 30_000),
  codexTimeoutMs: boundedInt(process.env.STORYHEAVEN_CODEX_TIMEOUT_MS, 30_000, 600_000, 180_000),
  stateDir: path.resolve(process.env.STORYHEAVEN_REVIEW_STATE_DIR || "./runtime"),
  workspace: path.resolve(process.env.STORYHEAVEN_REVIEW_WORKSPACE || "./workspace"),
  codexBinary: process.env.CODEX_BINARY || "codex",
  primaryModel: process.env.CODEX_PRIMARY_MODEL || "gpt-5.6-luna",
  secondaryModel: process.env.CODEX_SECONDARY_MODEL || "gpt-5.6-terra",
  reasoningEffort: process.env.CODEX_REASONING_EFFORT || "low",
  confidenceBelow: boundedInt(process.env.CODEX_ESCALATE_CONFIDENCE_BELOW, 1, 100, 80),
  approvalScoreBelow: boundedInt(process.env.CODEX_ESCALATE_APPROVAL_SCORE_BELOW, 1, 100, 75),
  schemaPath: path.join(packageRoot, "schemas", "review-results.schema.json"),
  serialEnabled: parseBoolean(process.env.STORYHEAVEN_SERIAL_ENGINE_ENABLED, false),
  serialWriterModel: process.env.CODEX_SERIAL_WRITER_MODEL || process.env.CODEX_SECONDARY_MODEL || "gpt-5.6-terra",
  serialEscalationModel: process.env.CODEX_SERIAL_ESCALATION_MODEL || "gpt-5.6-sol",
  serialEditorModel: process.env.CODEX_SERIAL_EDITOR_MODEL || process.env.CODEX_PRIMARY_MODEL || "gpt-5.6-luna",
  serialReasoningEffort: process.env.CODEX_SERIAL_REASONING_EFFORT || "medium",
  serialTimeoutMs: boundedInt(process.env.STORYHEAVEN_SERIAL_CODEX_TIMEOUT_MS, 60_000, 1_200_000, 480_000),
  serialSchemaPath: path.join(packageRoot, "schemas", "serial-result.schema.json")
};
config.pollMaxMs = Math.max(config.pollMs, config.pollMaxMs);

const runtime = { stopping: false, wakeSleep: null, interactiveStatus: null };
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => {
    runtime.stopping = true;
    runtime.wakeSleep?.();
  });
}

await mkdir(config.stateDir, { recursive: true });
await mkdir(config.workspace, { recursive: true });

console.log(
  `[storyheaven-review-worker] id=${config.workerId} claim=${config.batchSize} ` +
  `request=${config.requestMaxItems}/${config.requestMaxCharacters} primary=${config.primaryModel} ` +
  `serial=${config.serialEnabled ? `${config.serialWriterModel}/${config.serialEscalationModel}/${config.serialEditorModel}` : "off"}`
);

if (args.has("--once")) {
  await tick();
} else {
  const idleBaseMs = config.serialEnabled ? Math.min(config.pollMs, 10000) : config.pollMs;
  let idlePollMs = idleBaseMs;
  while (!runtime.stopping) {
    try {
      const worked = await tick();
      if (worked) {
        idlePollMs = idleBaseMs;
        continue;
      }
      await interruptibleSleep(withJitter(idlePollMs));
      idlePollMs = config.serialEnabled
        ? idleBaseMs
        : Math.min(config.pollMaxMs, Math.round(idlePollMs * 1.6));
    } catch (error) {
      console.error(`[storyheaven-review-worker] tick failed: ${safeErrorCode(error)}`);
      await interruptibleSleep(withJitter(idlePollMs));
      idlePollMs = Math.min(config.pollMaxMs, Math.round(idlePollMs * 1.6));
    }
  }
  console.log("[storyheaven-review-worker] stopped");
}

async function tick() {
  const lease = await apiRequest("/api/storyheaven/worker/reviews/claim", {
    workerId: config.workerId,
    limit: config.batchSize
  });
  const jobs = Array.isArray(lease.jobs) ? lease.jobs : [];
  if (!jobs.length) return config.serialEnabled ? tickSerial() : false;

  try {
    const primaryGroups = partitionModerationJobs(jobs, {
      maxCharacters: config.requestMaxCharacters,
      maxItems: config.requestMaxItems
    });
    const primary = [];
    for (const group of primaryGroups) {
      primary.push(...await runCodexReview(group, config.primaryModel, "primary"));
    }
    const escalationIds = new Set(primary
      .filter((review) => shouldEscalateReview(review, config))
      .map((review) => review.id));
    const finalById = new Map(primary.map((review) => [review.id, review]));

    if (escalationIds.size) {
      const escalationJobs = jobs.filter((job) => escalationIds.has(job.id));
      const secondaryGroups = partitionModerationJobs(escalationJobs, {
        maxCharacters: config.requestMaxCharacters,
        maxItems: config.requestMaxItems
      });
      for (const group of secondaryGroups) {
        const secondary = await runCodexReview(group, config.secondaryModel, "secondary");
        for (const review of secondary) {
          const original = finalById.get(review.id);
          finalById.set(review.id, finalizeSecondaryReview({
            ...review,
            audit: [...(original?.audit || []), ...(review.audit || [])]
          }));
        }
      }
    }

    const results = jobs.map((job) => toApiResult(finalById.get(job.id)));
    await apiRequest("/api/storyheaven/worker/reviews/complete", {
      workerId: config.workerId,
      leaseId: lease.leaseId,
      results
    });
    console.log(
      `[storyheaven-review-worker] completed ${results.length} review(s) in ${primaryGroups.length} request(s), ` +
      `escalated ${escalationIds.size}`
    );
    return true;
  } catch (error) {
    const errorCode = safeErrorCode(error);
    await apiRequest("/api/storyheaven/worker/reviews/fail", {
      workerId: config.workerId,
      leaseId: lease.leaseId,
      errorCode
    }).catch((reportError) => {
      console.error(`[storyheaven-review-worker] failure callback failed: ${safeErrorCode(reportError)}`);
    });
    throw error;
  }
}

async function tickInteractive(){
  const root=process.env.STORYHEAVEN_INTERACTIVE_ROOT
  if(!root)return false
  const endpoint="/api/storyheaven/worker/interactive/"
  let lease
  const books=await interactiveBooks(root).catch(()=>null)
  try{lease=await apiRequest(endpoint+"claim",books?.length?{books}:{issue:"catalog_unavailable"})}
  catch(error){if(error.message.includes("serial_system_paused"))return false;throw error}
  if(!Object.hasOwn(lease,"job")||!Array.isArray(lease.parts))throw Error("interactive_queue_invalid_response")
  const status=books?.length?"connected books="+books.length:"catalog_unavailable"
  if(status!==runtime.interactiveStatus){
    console.log("[storyheaven-review-worker] interactive queue "+status)
    runtime.interactiveStatus=status
  }
  const job=lease.job
  if(!job)return false
  const output=path.join(config.stateDir,"interactive-"+crypto.randomUUID()+".json")
  const schemaPath=output+".schema.json"
  const heartbeat=maintainSerialLease({
    leaseSeconds:900,
    renew:()=>apiRequest(endpoint+"heartbeat",job).catch(error=>{
      if(error.message.startsWith("review_api_409_"))return {renewed:false}
      throw error
    }),
    onError:err=>console.warn("Interactive heartbeat",safeErrorCode(err))
  })
  try{
    const {prompt,validate,schema}=await prepareChapter(root,lease)
    await writeFile(schemaPath,JSON.stringify(schema),{mode:0o600})
    await runProcess(config.codexBinary,["exec","--ephemeral","--skip-git-repo-check","--model",config.serialWriterModel,"--config",'model_reasoning_effort="'+config.serialReasoningEffort+'"',"--output-schema",schemaPath,"--output-last-message",output,"-"],prompt,config.serialTimeoutMs,heartbeat.signal)
    const part=validate(JSON.parse(await readFile(output,"utf8")))
    await submitChapter(()=>apiRequest(endpoint+"finish",{...job,part}),heartbeat.signal)
  }catch(error){
    if(heartbeat.signal.aborted||error.message.startsWith("review_api_409_"))return false
    const reason=error.message==="catalog_mismatch"?"워커의 공개 회차와 서버 기준이 다릅니다. 작품 폴더를 갱신하세요.":
      error.message==="codex_rate_limited"?"AI 사용 한도에 도달했습니다. 한도가 복구된 뒤 이어서 제작하세요.":
      error.message==="codex_auth_required"?"집필 서버에서 AI 계정에 다시 로그인한 뒤 이어서 제작하세요.":
      error.message==="codex_review_timeout"?"집필 제한 시간이 지났습니다. 마지막 저장 회차부터 이어서 제작하세요.":
      error.message==="invalid_length"?"이번 회차 분량이 기준을 벗어났습니다. 이어서 제작하면 해당 회차부터 다시 씁니다.":
      error.message==="repeated_route_ending"?"두 선택의 마지막 장면이 중복됩니다. 이어서 제작하면 이번 회차를 다시 씁니다.":
      error.message==="invalid_route_teaser"?"다른 길의 힌트가 빠졌거나 중복됩니다. 이어서 제작하면 이번 회차를 다시 씁니다.":
      /^(invalid|duplicate)_special$/.test(error.message)?"숨은 선택의 조건이나 특별 결말이 잘못 연결됐습니다. 이어서 제작하면 이번 회차를 다시 씁니다.":
      /^(invalid|repeated)_payoff$/.test(error.message)?"과거 선택에 따른 장면이 빠졌거나 겹칩니다. 이어서 제작하면 이 회차부터 다시 씁니다.":
      /^(invalid|repeated)_relationship$/.test(error.message)?"인물의 반응이 선택에 따라 달라지지 않거나 일부 장면이 비어 있습니다. 이어서 제작하면 해당 회차를 다시 씁니다.":
      /invalid_|repeated_|SyntaxError/.test(error.message+" "+error.name)?"원고 형식·선택 연결·분량을 확인한 뒤 다시 제작하세요.":"집필 연결 또는 모델 실행을 확인한 뒤 재개하세요."
    await apiRequest(endpoint+"finish",{...job,reason}).catch(()=>{})
    console.warn("Interactive generation",safeErrorCode(error))
  }finally{
    await heartbeat.stop()
    await unlink(schemaPath).catch(()=>{})
    await unlink(output).catch(()=>{})
  }
  return true
}

async function tickSerial() {
  const lease = await apiRequest("/api/storyheaven/worker/serial-engine/claim", {
    workerId: config.workerId
  });
  const job = lease.job;
  if (!job) return tickInteractive();
  const model = selectSerialModel(job, {
    writerModel: config.serialWriterModel,
    editorModel: config.serialEditorModel,
    escalationModel: config.serialEscalationModel
  });
  const heartbeat = maintainSerialLease({
    leaseSeconds: Number(lease.leaseSeconds || 900),
    renew: () => apiRequest("/api/storyheaven/worker/serial-engine/heartbeat", {
      workerId: config.workerId, leaseId: lease.leaseId, jobId: job.id
    }),
    onError: (error) => console.warn(`[storyheaven-review-worker] heartbeat retry: ${safeErrorCode(error)}`)
  });
  try {
    const parsed = await runCodexSerial(job, model, heartbeat.signal);
    await heartbeat.stop();
    if (heartbeat.signal.aborted) return false;
    const completion = {
      workerId: config.workerId,
      leaseId: lease.leaseId,
      jobId: job.id,
      inputHash: job.inputHash,
      result: parsed.result,
      model: parsed.model,
      usage: parsed.usage
    };
    for (let attempt = 0; ; attempt += 1) {
      try {
        await apiRequest("/api/storyheaven/worker/serial-engine/complete", completion);
        break;
      } catch (error) {
        if (attempt >= 1 || !/^(fetch_failed|review_api_5)/u.test(safeErrorCode(error))) throw error;
        await interruptibleSleep(500);
      }
    }
    if (parsed.identityCorrected) {
      console.warn(`[storyheaven-review-worker] serial envelope identity corrected job=${job.id} run=${job.runId}`);
    }
    console.log(`[storyheaven-review-worker] serial ${job.type} completed run=${job.runId} model=${model}`);
    return true;
  } catch (error) {
    if (heartbeat.signal.aborted || /^review_api_409_serial_(system_paused|job_lease_mismatch)$/u.test(safeErrorCode(error))) {
      console.log(`[storyheaven-review-worker] serial stopped by operator or expired lease job=${job.id}`);
      return false;
    }
    const errorCode = safeErrorCode(error);
    console.error(
      `[storyheaven-review-worker] serial failed job=${job.id} run=${job.runId} ` +
      `type=${job.type} attempt=${job.attemptCount} code=${errorCode}`
    );
    await apiRequest("/api/storyheaven/worker/serial-engine/fail", {
      workerId: config.workerId,
      leaseId: lease.leaseId,
      jobId: job.id,
      errorCode
    }).catch((reportError) => {
      console.error(`[storyheaven-review-worker] serial failure callback failed: ${safeErrorCode(reportError)}`);
    });
    throw error;
  } finally {
    await heartbeat.stop();
  }
}

async function runCodexReview(jobs, model, tier) {
  const outputPath = path.join(config.stateDir, `review-${crypto.randomUUID()}.json`);
  const prompt = buildModerationPrompt(jobs, { tier });
  const childArgs = [
    "exec",
    "--ephemeral",
    "--skip-git-repo-check",
    "--model",
    model,
    "--config",
    `model_reasoning_effort=\"${config.reasoningEffort}\"`,
    "--output-schema",
    config.schemaPath,
    "--output-last-message",
    outputPath,
    "-"
  ];

  try {
    await runProcess(config.codexBinary, childArgs, prompt, config.codexTimeoutMs);
    const output = await readFile(outputPath, "utf8");
    return parseModerationOutput(output, jobs, { model, tier });
  } finally {
    await unlink(outputPath).catch(() => {});
  }
}

async function runCodexSerial(job, model, signal) {
  const outputPath = path.join(config.stateDir, `serial-${crypto.randomUUID()}.json`);
  const prompt = buildSerialPrompt(job);
  const childArgs = [
    "exec",
    "--ephemeral",
    "--skip-git-repo-check",
    "--model",
    model,
    "--config",
    `model_reasoning_effort=\"${config.serialReasoningEffort}\"`,
    "--output-schema",
    config.serialSchemaPath,
    "--json",
    "--output-last-message",
    outputPath,
    "-"
  ];
  try {
    const processResult = await runProcess(config.codexBinary, childArgs, prompt, config.serialTimeoutMs, signal);
    const usage = parseCodexJsonlUsage(processResult.stdout);
    const output = await readFile(outputPath, "utf8");
    try {
      return { ...parseSerialOutput(output, job, { model }), usage };
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      console.warn(`[storyheaven-review-worker] repairing malformed serial JSON job=${job.id}`);
      const repaired = await repairSerialOutput(output, job, model, signal);
      return { ...repaired, usage: mergeCodexUsage(usage, repaired.usage) };
    }
  } finally {
    await unlink(outputPath).catch(() => {});
  }
}

async function repairSerialOutput(output, job, model, signal) {
  const outputPath = path.join(config.stateDir, `serial-repair-${crypto.randomUUID()}.json`);
  const childArgs = [
    "exec",
    "--ephemeral",
    "--skip-git-repo-check",
    "--model",
    model,
    "--config",
    `model_reasoning_effort=\"${config.serialReasoningEffort}\"`,
    "--output-schema",
    config.serialSchemaPath,
    "--json",
    "--output-last-message",
    outputPath,
    "-"
  ];
  try {
    const processResult = await runProcess(
      config.codexBinary,
      childArgs,
      buildSerialJsonRepairPrompt(output, job),
      config.serialTimeoutMs,
      signal
    );
    const repaired = await readFile(outputPath, "utf8");
    return {
      ...parseSerialOutput(repaired, job, { model }),
      usage: parseCodexJsonlUsage(processResult.stdout)
    };
  } finally {
    await unlink(outputPath).catch(() => {});
  }
}

async function runProcess(command, childArgs, stdin, timeoutMs, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new Error("serial_job_interrupted")); return; }
    const child = spawn(command, childArgs, {
      cwd: config.workspace,
      env: process.env,
      stdio: ["pipe", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    const abort = () => {
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 5000).unref();
    };
    signal?.addEventListener("abort", abort, { once: true });
    const timeout = setTimeout(() => {
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 5_000).unref();
    }, timeoutMs);
    timeout.unref();
    child.stdout.on("data", (chunk) => {
      stdout = `${stdout}${chunk}`.slice(-1_000_000);
    });
    child.stderr.on("data", (chunk) => {
      stderr = `${stderr}${chunk}`.slice(-8_000);
    });
    child.on("error", (error) => {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", abort);
      reject(error);
    });
    child.on("close", (code, exitSignal) => {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", abort);
      if (signal?.aborted) reject(new Error("serial_job_interrupted"));
      else if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(exitSignal ? "codex_review_timeout" : classifyCodexError(stderr, code)));
    });
    child.stdin.end(stdin);
  });
}

async function apiRequest(route, body) {
  const response = await fetch(`${config.apiBaseUrl}${route}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Webtoon-Worker-Token": config.workerToken
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(config.requestTimeoutMs)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`review_api_${response.status}_${payload.error || "failed"}`);
  return payload;
}

function classifyCodexError(stderr, code) {
  const text = String(stderr || "").toLowerCase();
  if (text.includes("login") || text.includes("authentication")) return "codex_auth_required";
  if (text.includes("rate limit") || text.includes("usage limit")) return "codex_rate_limited";
  if (text.includes("invalid_json_schema")) return "codex_output_schema_invalid";
  if (text.includes("model") && (text.includes("not found") || text.includes("unavailable") || text.includes("does not exist"))) {
    return "codex_model_unavailable";
  }
  return `codex_exit_${Number(code) || 1}`;
}

function safeErrorCode(error) {
  return String(error?.message || "codex_review_failed")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/gu, "_")
    .replace(/^_+|_+$/gu, "")
    .slice(0, 80) || "codex_review_failed";
}

function requiredEnv(name) {
  const value = String(process.env[name] || "").trim();
  if (!value) throw new Error(`${name} is required.`);
  return value;
}

function boundedInt(value, min, max, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

function parseBoolean(value, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  return new Set(["1", "true", "yes", "on"]).has(String(value).trim().toLowerCase());
}

async function loadDotEnv() {
  const filePath = path.resolve(process.cwd(), process.env.ENV_FILE || ".env");
  let source = "";
  try {
    source = await readFile(filePath, "utf8");
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
    return;
  }
  for (const line of source.split(/\r?\n/u)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const separator = trimmed.indexOf("=");
    if (separator < 1) continue;
    const name = trimmed.slice(0, separator).trim();
    let value = trimmed.slice(separator + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[name] === undefined) process.env[name] = value;
  }
}

function withJitter(ms) {
  return Math.max(250, Math.round(ms * (0.9 + Math.random() * 0.2)));
}

function interruptibleSleep(ms) {
  if (runtime.stopping) return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (runtime.wakeSleep === finish) runtime.wakeSleep = null;
      resolve();
    };
    const timer = setTimeout(finish, ms);
    runtime.wakeSleep = finish;
  });
}

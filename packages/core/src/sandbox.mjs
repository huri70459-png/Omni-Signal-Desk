/**
 * E2B execution engine: create a sandbox, write files into it, run commands
 * and code, browse a URL from inside it, and kill it.
 *
 * The `e2b` SDK is loaded lazily, so a server without the package (or without
 * E2B_API_KEY) reports one clear error instead of failing at import. Every
 * action is a real SDK call and emits a SANDBOX_* / TASK_WRITTEN_TO_SANDBOX
 * event into the unified telemetry queue; nothing here pretends work happened.
 */
import { emitTelemetryEvent } from "./memoryQueue.mjs";
import { createApprovalQueue } from "./approvalQueue.mjs";

export const MAX_CODE_CHARS = 100_000;
export const DEFAULT_COMMAND_TIMEOUT_MS = 30_000;
export const SANDBOX_LIFETIME_MS = 300_000;
export const DEFAULT_TEMPLATE = "base";

const LANGUAGES = {
  python: { ext: "py", command: "python3" },
  javascript: { ext: "mjs", command: "node" },
  node: { ext: "mjs", command: "node" },
  bash: { ext: "sh", command: "bash" },
  shell: { ext: "sh", command: "bash" },
};

const BLOCKED_HOSTS = [/^localhost$/i, /\.localhost$/i, /\.internal$/i, /\.local$/i];
// Networks with no route worth reaching from inside a sandbox.
const IPV4_BLOCKED = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.168.0.0", 16],
];

// A command longer than this is refused outright: no genuine sandbox command
// needs it, and refusing is the fail-closed direction.
export const MAX_COMMAND_CHARS = 8000;

const RM_REASON = "recursive or forced delete (rm -r/-f)";
const OVER_CAP_REASON = `command exceeds MAX_COMMAND_CHARS (${MAX_COMMAND_CHARS})`;

// Commands that can destroy data or escalate privileges are held for a human
// decision before they touch the sandbox. Matched on word boundaries so
// "sudo" inside "pseudonym" or a path does not trip the gate.
const DANGEROUS_COMMANDS = [
  { pattern: /\bmkfs(\.\w+)?\b/, riskLevel: "critical", reason: "filesystem format (mkfs)" },
  { pattern: /\bdd\s+[^\n]*\bof=\/dev\//, riskLevel: "critical", reason: "raw device write (dd of=/dev/...)" },
  { pattern: /\b(shutdown|reboot|halt|init\s+0|init\s+6)\b/, riskLevel: "high", reason: "power or reboot control" },
  { pattern: /\bchmod\s+(-[a-z]+\s+)?777\s+\/(\s|$)/, riskLevel: "high", reason: "world-writable root (chmod 777 /)" },
  { pattern: /\bchown\s+[^\n]*\s+\/(\s|$)/, riskLevel: "high", reason: "ownership change on /" },
  { pattern: /:\(\)\s*\{\s*:\|:&\s*\}\s*;?\s*:/, riskLevel: "critical", reason: "fork bomb" },
];

const DANGEROUS_TOKENS = [
  { token: "sudo", riskLevel: "high", reason: "privilege escalation (sudo)" },
  { token: "curl", riskLevel: "medium", reason: "network fetch inside the sandbox (curl … | sh pipes especially)" },
  { token: "wget", riskLevel: "medium", reason: "network fetch inside the sandbox (wget … | sh pipes especially)" },
];

export function classifyCommandRisk(command) {
  const text = String(command ?? "");
  if (text.length > MAX_COMMAND_CHARS) {
    return { dangerous: true, riskLevel: "critical", reason: OVER_CAP_REASON };
  }
  if (isRecursiveOrForcedDelete(text)) {
    return { dangerous: true, riskLevel: "critical", reason: RM_REASON };
  }
  for (const { pattern, riskLevel, reason } of DANGEROUS_COMMANDS) {
    if (pattern.test(text)) return { dangerous: true, riskLevel, reason };
  }
  for (const { token, riskLevel, reason } of DANGEROUS_TOKENS) {
    if (new RegExp(`\\b${token}\\b`).test(text)) return { dangerous: true, riskLevel, reason };
  }
  return { dangerous: false, riskLevel: "low", reason: "" };
}

// rm flags arrive in any order ("rm -v -rf", "rm --force"), so a pattern that
// requires them directly after "rm" misses real recursive deletes and
// backtracks quadratically on a long flag train. Parse the argument run as
// tokens instead; "--" ends the flags, and the first non-flag operand ends
// the options in practice.
//
// Shell operators and quoting glue "rm" to what precedes it ("a;rm", "$(rm",
// 'bash -c "rm"'), so break on them before splitting. This is a denylist
// heuristic, not a shell parser: quoted text is flattened too, so
// echo 'rm -rf' gates as well.
const TOKEN_BREAKS = /[;|&()`$"']/g;

function isRecursiveOrForcedDelete(text) {
  const tokens = text.replace(TOKEN_BREAKS, " ").split(/\s+/);
  for (let index = 0; index < tokens.length; index += 1) {
    if (!/(^|\/)rm$/.test(tokens[index])) continue;
    for (let i = index + 1; i < tokens.length; i += 1) {
      const arg = tokens[i];
      if (!arg || arg === "--" || arg === "-" || !arg.startsWith("-")) break;
      if (arg.startsWith("--")) {
        const flag = arg.slice(2);
        if (flag === "recursive" || flag === "force") return true;
      } else if (/[rRf]/.test(arg.slice(1))) {
        return true;
      }
    }
  }
  return false;
}

export function shellQuote(value) {
  return `'${String(value).replace(/'/g, "'\\''")}'`;
}

// WHATWG IPv4 literals take one to four parts: the last part fills the bytes
// the earlier ones leave, so "127.1" means 127.0.0.1 and "0x7f.0.0.1" means the
// same. A host that does not parse this way is not an IPv4 address at all.
function ipv4Value(host) {
  const text = host.endsWith(".") ? host.slice(0, -1) : host;
  const parts = text.split(".");
  if (parts.length > 4 || parts.some((part) => !/^(?:0x[0-9a-f]+|\d+)$/i.test(part))) return null;
  const values = parts.map(Number);
  const last = values.pop();
  if (values.some((value) => value > 255)) return null;
  if (!Number.isInteger(last) || last >= 2 ** (8 * (4 - values.length))) return null;
  return values.reduce((total, value, index) => total + value * 256 ** (3 - index), last);
}

function isPrivateV4(host) {
  const value = ipv4Value(host);
  if (value === null) return false;
  return IPV4_BLOCKED.some(([network, prefix]) => {
    const mask = (0xffffffff << (32 - prefix)) >>> 0;
    return (value & mask) === (ipv4Value(network) & mask);
  });
}

function isPrivateAddress(hostname) {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (BLOCKED_HOSTS.some((pattern) => pattern.test(host))) return true;
  if (host === "::1") return true;
  return isPrivateV4(host);
}

export function assertSafeUrl(raw) {
  const text = String(raw ?? "").trim();
  if (!text) throw new Error("no URL to browse");
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new Error(`not an absolute URL: ${text.slice(0, 80)}`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`refused ${url.protocol} URL: only http and https are allowed`);
  }
  if (isPrivateAddress(url.hostname)) {
    throw new Error(`refused private host ${url.hostname}`);
  }
  return url;
}

function normaliseRun(result, startedAt, now) {
  const stdout = String(result?.stdout ?? "");
  const stderr = String(result?.stderr ?? "");
  return {
    exitCode: Number.isInteger(result?.exitCode) ? result.exitCode : Number(result?.exitCode) || 0,
    stdout,
    stderr,
    output: `${stdout}${stderr}`.trim(),
    durationMs: now() - startedAt,
  };
}

export function createSandboxEngine({
  apiKey = process.env.E2B_API_KEY || "",
  templateId = process.env.E2B_TEMPLATE_ID || "",
  loadSdk = () => import("e2b"),
  emit = emitTelemetryEvent,
  now = Date.now,
  requestApproval = null,
} = {}) {
  const approvals = requestApproval ? { requestApproval } : createApprovalQueue({ emit });

  /** Holds a dangerous command for the operator; returns a refusal when rejected. */
  async function gateCommand(command, sandboxId) {
    const risk = classifyCommandRisk(command);
    if (!risk.dangerous) return null;
    if (!approvals.requestApproval) {
      throw new Error(`refused dangerous command without an approval gate: ${risk.reason}`);
    }
    const approved = await approvals.requestApproval({
      taskId: sandboxId,
      action: "execute_command",
      description: risk.reason,
      riskLevel: risk.riskLevel,
      code: command,
    });
    if (!approved) throw new Error(`operator rejected the command: ${risk.reason}`);
    return risk;
  }

  async function sandboxClass() {
    if (!apiKey) throw new Error("E2B_API_KEY is not set: cannot start a sandbox");
    let module;
    try {
      module = await loadSdk();
    } catch (error) {
      throw new Error(`the e2b SDK is unavailable: ${error?.message || String(error)}`);
    }
    const Sandbox = module?.Sandbox || module?.default?.Sandbox;
    if (typeof Sandbox?.create !== "function") throw new Error("the e2b SDK exports no Sandbox class");
    return Sandbox;
  }

  async function start({ plan = "" } = {}) {
    const Sandbox = await sandboxClass();
    const template = templateId || DEFAULT_TEMPLATE;
    const sandbox = await Sandbox.create(template, {
      apiKey,
      timeoutMs: SANDBOX_LIFETIME_MS,
      metadata: { plan: String(plan).slice(0, 480) },
    });
    if (!sandbox?.sandboxId) throw new Error("the e2b SDK returned no sandbox id");
    emit({
      type: "SANDBOX_START",
      payload: {
        sandboxId: sandbox.sandboxId,
        template,
        lifetimeMs: SANDBOX_LIFETIME_MS,
        timestamp: now(),
      },
    });
    return { sandbox, sandboxId: sandbox.sandboxId, template };
  }

  async function runCommand(sandbox, command, { timeoutMs = DEFAULT_COMMAND_TIMEOUT_MS, cwd } = {}) {
    if (!sandbox?.commands?.run) throw new Error("no live sandbox to run in");
    const text = String(command ?? "");
    if (text.length > MAX_COMMAND_CHARS) {
      throw new Error(`refused command before execution: ${OVER_CAP_REASON}`);
    }
    await gateCommand(text, sandbox?.sandboxId || null);
    return runCommandRaw(sandbox, text, { timeoutMs, cwd });
  }

  // The engine's own controlled actions (browse) run without the operator
  // gate; only agent-supplied commands go through runCommand.
  async function runCommandRaw(sandbox, command, { timeoutMs = DEFAULT_COMMAND_TIMEOUT_MS, cwd } = {}) {
    const startedAt = now();
    try {
      const result = await sandbox.commands.run(command, { timeoutMs, ...(cwd ? { cwd } : {}) });
      return normaliseRun(result, startedAt, now);
    } catch (error) {
      // commands.run throws for a non-zero exit; that is a result, not a crash.
      if (Number.isInteger(error?.exitCode)) return normaliseRun(error, startedAt, now);
      throw error;
    }
  }

  async function writeToSandbox({ sandbox, path, content, plan }) {
    if (!sandbox?.files?.write) throw new Error("no live sandbox to write into");
    if (!path) throw new Error("no path to write");
    const text = String(content ?? "");
    await sandbox.files.write(path, text);
    const bytes = Buffer.byteLength(text, "utf8");
    emit({
      type: "TASK_WRITTEN_TO_SANDBOX",
      payload: {
        sandboxId: sandbox.sandboxId || null,
        path,
        bytes,
        planLines: plan ? String(plan).split("\n").filter(Boolean).length : 0,
        timestamp: now(),
      },
    });
    return { path, bytes };
  }

  async function executeCodeInSandbox({
    sandbox,
    code = "",
    language = "python",
    timeoutMs = DEFAULT_COMMAND_TIMEOUT_MS,
  } = {}) {
    if (!sandbox?.files?.write) throw new Error("no live sandbox to execute in");
    const text = String(code ?? "");
    if (!text.trim()) throw new Error("no code to execute");
    if (text.length > MAX_CODE_CHARS) {
      throw new Error(`code is ${text.length} chars, over the ${MAX_CODE_CHARS} limit`);
    }
    const spec = LANGUAGES[String(language).toLowerCase()];
    if (!spec) throw new Error(`unsupported language ${language}: use python, javascript or bash`);

    const path = `/tmp/agent_task.${spec.ext}`;
    await sandbox.files.write(path, text);
    emit({
      type: "SANDBOX_EXEC_START",
      payload: { sandboxId: sandbox.sandboxId || null, path, language, bytes: Buffer.byteLength(text), timestamp: now() },
    });
    const run = await runCommand(sandbox, `${spec.command} ${shellQuote(path)}`, { timeoutMs });
    emit({
      type: "SANDBOX_EXEC_END",
      payload: {
        sandboxId: sandbox.sandboxId || null,
        path,
        language,
        exitCode: run.exitCode,
        durationMs: run.durationMs,
        output: run.output.slice(0, 300),
        timestamp: now(),
      },
    });
    return { ...run, path, language };
  }

  async function browseWebInSandbox({ sandbox, url, timeoutMs = 20_000 } = {}) {
    const safe = assertSafeUrl(url);
    const seconds = Math.max(1, Math.round(timeoutMs / 1000));
    const result = await runCommandRaw(
      sandbox,
      `curl -sS -L --max-time ${seconds} -o /tmp/page.html -w '%{http_code}' ${shellQuote(safe.href)}`,
      { timeoutMs },
    );
    const statusCode = Number(result.stdout.trim()) || 0;
    emit({
      type: "SANDBOX_BROWSE",
      payload: { sandboxId: sandbox.sandboxId || null, host: safe.hostname, statusCode, timestamp: now() },
    });
    return { ...result, url: safe.href, statusCode };
  }

  async function kill(sandbox) {
    if (!sandbox?.kill) return false;
    const startedAt = now();
    const killed = await sandbox.kill();
    emit({
      type: "SANDBOX_KILL",
      payload: { sandboxId: sandbox.sandboxId || null, durationMs: now() - startedAt, timestamp: now() },
    });
    return killed !== false;
  }

  return {
    start,
    runCommand,
    writeToSandbox,
    executeCodeInSandbox,
    browseWebInSandbox,
    kill,
    classifyCommandRisk,
    requestApproval: approvals.requestApproval,
    resolveApproval: approvals.resolveApproval,
    pendingApprovals: approvals.pendingApprovals,
    closeApprovals: approvals.closeAll,
  };
}

/**
 * 图片/文字服务网络错误分类（连接阶段重试的判定）
 *
 * 职责：判断一次 fetch 失败到底是「请求根本没发出去」（可安全重试、不计费），
 *       还是「请求可能已经送达」（重试会有重复计费风险）。
 * 谁可以改：只放纯函数，不依赖环境变量与 IO；改完跑 `node --test` 或项目 verify。
 * 依赖：无。
 * 被谁用：`scripts/workers/ppt-polish/ppt-polish-worker.mjs`。
 *
 * 背景（2026-11-16 实测）：本机直连 yzstudio.vip 连续 8 次 GET 有 6 次卡到超时，
 * 失败会连续出现几十秒。原来的判定只认 UND_ERR_CONNECT_TIMEOUT 与
 * "Connect Timeout Error"，漏掉了裸 `ETIMEDOUT: connect ...`，导致第 10 页
 * 明明是可安全重试的建连超时，却一次都没重试就判了失败。
 */

/** 连接阶段失败的重试退避：3 秒、8 秒、20 秒，最多空打四次。 */
export const CONNECT_RETRY_DELAYS = [3000, 8000, 20000];

/** 逐层收集错误链（undici 把真实原因放在 cause 上）。 */
export function errorChain(error) {
  const chain = [];
  let current = error;
  for (let depth = 0; current && typeof current === "object" && depth < 5; depth += 1) {
    chain.push(current);
    current = current.cause;
  }
  return chain;
}

export function errorCodes(error) {
  const codes = new Set();
  for (const item of errorChain(error)) {
    if (typeof item.code === "string") codes.add(item.code);
  }
  return codes;
}

const CONNECT_CODES = [
  "UND_ERR_CONNECT_TIMEOUT",
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ECONNABORTED",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "EADDRNOTAVAIL"
];

/**
 * 是否属于「TCP/TLS 连接根本没建立」。
 *
 * 只有这种失败可以安全重试：连接没建起来，请求就没发出去，中转站不会出图、不会重复计费。
 * ECONNRESET / socket hang up / 整体请求超时故意排除在外——它们可能发生在请求已送达之后。
 */
export function isConnectStageFailure(error) {
  const codes = errorCodes(error);
  if (CONNECT_CODES.some(code => codes.has(code))) return true;
  // 裸 ETIMEDOUT 只有在 connect 系统调用里发生，才代表“请求没发出去”；
  // 读写阶段的 ETIMEDOUT 可能已经开始生成，不能自动重试。
  for (const item of errorChain(error)) {
    if (typeof item.syscall === "string" && /^connect$/i.test(item.syscall)) return true;
  }
  const message = error instanceof Error ? error.message : String(error);
  return /UND_ERR_CONNECT_TIMEOUT|Connect Timeout Error|connect ETIMEDOUT/i.test(message);
}

/**
 * 连接刚建立就被重置：3 秒内断开，图片不可能已经生成完，视为链路抖动而不是“已出图”。
 * 只在这种情况允许重建连接重试一次；晚于 3 秒的 ECONNRESET 仍按可能已计费处理。
 */
export function isEarlyConnectionReset(error, elapsedMs) {
  if (elapsedMs > 3000) return false;
  const codes = errorCodes(error);
  if (codes.has("ECONNRESET") || codes.has("UND_ERR_SOCKET")) return true;
  const message = error instanceof Error ? error.message : String(error);
  return /socket hang up|other side closed|ECONNRESET/i.test(message);
}

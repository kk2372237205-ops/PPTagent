import { spawn, spawnSync } from "child_process";
import { existsSync, readFileSync } from "fs";
import { createServer } from "net";
import path from "path";

const root = process.cwd();
loadEnv();

const host = "127.0.0.1";
const port = Number(process.env.COMPONENT_EXTRACTOR_PORT || 8765);
const baseUrl = (process.env.COMPONENT_EXTRACTOR_URL || `http://${host}:${port}`).replace(/\/$/, "");

async function ready() {
  try {
    const response = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(1200) });
    return response.ok;
  } catch { return false; }
}

function loadEnv() {
  for (const fileName of [".env.local", ".env"]) {
    const filePath = path.join(root, fileName);
    if (!existsSync(filePath)) continue;
    for (const line of readFileSync(filePath, "utf8").split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (!match || match[1].startsWith("#") || process.env[match[1]]) continue;
      process.env[match[1]] = match[2].replace(/^["']|["']$/g, "");
    }
  }
}

if (await ready()) {
  console.log(`Component extractor is already ready at ${baseUrl}`);
  process.exit(0);
}

function canListen(port) {
  return new Promise(resolve => {
    const server = createServer();
    const finish = (available) => {
      server.removeAllListeners();
      resolve(available);
    };
    server.once("error", () => finish(false));
    server.listen({ host, port, exclusive: true }, () => server.close(() => finish(true)));
  });
}

if (!(await canListen(port))) {
  console.warn(`Component extractor port ${port} is not available. Set COMPONENT_EXTRACTOR_PORT to another port if legacy image-explode extraction is needed.`);
  process.exit(0);
}

const bundledGpuPython = path.join(root, ".venv-image-gpu", "Scripts", "python.exe");
function canRunExtractor(pythonPath) {
  // 绝对路径先确认文件在；不带路径的（例如 "python"）要交给 PATH 解析，不能先 existsSync。
  const looksLikePath = pythonPath.includes("/") || pythonPath.includes("\\");
  if (looksLikePath && !existsSync(pythonPath)) return false;
  return spawnSync(pythonPath, ["-c", "import cv2, numpy"], { stdio: "ignore", shell: false }).status === 0;
}
// Keep the optional CV runtime isolated from the system Python, then fall back
// to whatever `python` is on PATH. The extractor only needs OpenCV + NumPy: the
// SAM3 and Grounded-SAM2/SAM2 adapters were removed from this project.
//
// 但候选 python 必须**先验一遍依赖**再 spawn，不能直接拿 PATH 里的 `python`：
// 2026-11-05 从 conda (base) 终端 `npm run dev` 时，PATH 里的 python 是 conda 的、
// 没有 cv2，Python 子进程立刻以 1 退出，本脚本跟着 exit 1；而 dev.mjs 把任何子进程
// 非零退出都当成致命错误，于是整个开发服务（网站 + 四个后台脚本）被一起停掉。
// 组件提取是可选能力（只服务图片炸开，没有依赖时本来就走内置降级），
// 所以候选都不可用时应当明确警告并 exit 0，绝不能连锁停掉整套开发服务。
const configuredPython = process.env.COMPONENT_EXTRACTOR_PYTHON;
const pythonCandidates = configuredPython ? [configuredPython] : [bundledGpuPython, "python"];
const python = pythonCandidates.find(canRunExtractor);
if (!python) {
  console.warn(
    `组件提取服务已跳过：${pythonCandidates.map(item => `"${item}"`).join(" / ")} 都无法执行 "import cv2, numpy"。`
  );
  console.warn(
    "图片炸开仍可使用（走内置降级）。要启用本地 OpenCV 提取，请在 .env 里把 " +
    "COMPONENT_EXTRACTOR_PYTHON 设为装好 OpenCV + NumPy 的 python.exe 绝对路径，然后重启。"
  );
  process.exit(0);
}
const child = spawn(python, ["scripts/component-extractor.py", "--host", host, "--port", String(port)], {
  cwd: root,
  stdio: "inherit",
  shell: false,
  env: { ...process.env, COMPONENT_EXTRACTOR_DEVICE: process.env.COMPONENT_EXTRACTOR_DEVICE || "auto" }
});

let stopping = false;
function stop(signal) {
  if (stopping) return;
  stopping = true;
  child.kill(signal);
}
process.on("SIGINT", () => stop("SIGINT"));
process.on("SIGTERM", () => stop("SIGTERM"));
child.on("exit", code => { if (!stopping && code) process.exit(code || 1); });

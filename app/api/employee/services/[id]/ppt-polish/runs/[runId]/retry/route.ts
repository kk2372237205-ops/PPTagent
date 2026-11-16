import path from "path";
import { readFile, writeFile } from "fs/promises";
import { NextRequest, NextResponse } from "next/server";
import { authorizeEmployeeService } from "@/lib/employee-auth";
import { pptPolishWorkerHealth } from "@/lib/ppt-polish-worker-health";
import { workspaceRoot } from "@/lib/workspace-storage";

const polishRunRoot = path.join(workspaceRoot, "ppt-polish-runs");

export async function POST(_request: NextRequest, context: { params: Promise<{ id: string; runId: string }> }) {
  const { id, runId } = await context.params;
  const authorization = await authorizeEmployeeService(id, "smartPpt");
  if (!authorization.ok) return NextResponse.json({ error: authorization.error }, { status: authorization.status });
  const run = await readPolishRun(runId);
  if (!run || run.serviceId !== id) return NextResponse.json({ error: "美化任务不存在" }, { status: 404 });
  if (run.status !== "failed") {
    return NextResponse.json({ error: "请等待任务结束后再重新生成失败页面" }, { status: 400 });
  }

  const workerHealth = pptPolishWorkerHealth();
  if (!workerHealth.ok) {
    return NextResponse.json({ error: workerHealth.message || "PPT 美化 Worker 未运行/已停止，请重启 npm run dev" }, { status: 503 });
  }

  const now = new Date().toISOString();
  const slides = Array.isArray(run.slides) ? run.slides : [];
  const failedCount = slides.filter((slide: { status?: string }) => slide.status === "failed").length;
  if (!failedCount) return NextResponse.json({ error: "当前任务没有可重新生成的失败页面" }, { status: 400 });
  const nextSlides = slides.map((slide: { status?: string; [key: string]: unknown }) => (
    // retryCount 归零：用户主动重新提交一次，就该重新拿到“失败后自动补试一次”的机会。
    // 否则上一轮已经用掉补试的页，这次点击只会得到一次尝试，网络一抖就再次失败。
    slide.status === "failed" ? { ...slide, status: "queued", error: "", retryCount: 0, updatedAt: now } : slide
  ));
  const updated = {
    ...run,
    status: "generating",
    slides: nextSlides,
    error: "",
    updatedAt: now
  };
  await writePolishRun(runId, updated);
  return NextResponse.json({ run: updated }, { status: 202 });
}

async function readPolishRun(runId: string) {
  try {
    return JSON.parse(await readFile(path.join(polishRunRoot, `${path.basename(runId)}.json`), "utf8"));
  } catch {
    return null;
  }
}

async function writePolishRun(runId: string, run: unknown) {
  await writeFile(path.join(polishRunRoot, `${path.basename(runId)}.json`), JSON.stringify(run, null, 2), "utf8");
}

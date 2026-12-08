import path from "path";
import { readFile, writeFile } from "fs/promises";
import { NextRequest, NextResponse } from "next/server";
import { authorizeEmployeeService } from "@/lib/employee-auth";
import { pptPolishWorkerHealth } from "@/lib/ppt-polish-worker-health";
import { documentRoot, workspaceRoot } from "@/lib/workspace-storage";

const polishRunRoot = path.join(workspaceRoot, "ppt-polish-runs");

/**
 * 只生成 PDF：进入 pdf_queued，后台脚本生成完停在 pdf_ready。
 * 与“生成 PPT”区分开——那条链路会继续用 Codia 转 PPTX，这条只出 PDF。
 */
export async function POST(_request: NextRequest, context: { params: Promise<{ id: string; runId: string }> }) {
  const { id, runId } = await context.params;
  const authorization = await authorizeEmployeeService(id, "exports");
  if (!authorization.ok) return NextResponse.json({ error: authorization.error }, { status: authorization.status });
  const run = await readPolishRun(runId);
  if (!run || run.serviceId !== id) return NextResponse.json({ error: "美化任务不存在" }, { status: 404 });
  if (run.status === "pdf_ready") return NextResponse.json({ run });
  if (["pdf_queued", "ppt_queued", "ppt_processing"].includes(run.status)) return NextResponse.json({ run }, { status: 202 });
  if (run.status !== "review_ready") {
    return NextResponse.json({ error: "请等待全部页面预览图生成完成后再生成 PDF" }, { status: 400 });
  }
  const workerHealth = pptPolishWorkerHealth();
  if (!workerHealth.ok) {
    return NextResponse.json({ error: workerHealth.message || "PPT 美化 Worker 未运行/已停止，请重启 npm run dev:lite 或 npm run dev" }, { status: 503 });
  }
  const slides = run.slides || [];
  if (!slides.length || slides.some((slide: { status?: string; storedName?: string }) => slide.status !== "completed" || !slide.storedName)) {
    return NextResponse.json({ error: "还有页面没有生成完成" }, { status: 400 });
  }
  const updated = {
    ...run,
    status: "pdf_queued",
    // 明确只出 PDF，不要让后台脚本顺手继续走 Codia 转 PPTX。
    afterPdf: undefined,
    error: "",
    updatedAt: new Date().toISOString()
  };
  await writePolishRun(runId, updated);
  return NextResponse.json({ run: updated }, { status: 202 });
}

export async function GET(_request: NextRequest, context: { params: Promise<{ id: string; runId: string }> }) {
  const { id, runId } = await context.params;
  const authorization = await authorizeEmployeeService(id, "exports");
  if (!authorization.ok) return NextResponse.json({ error: authorization.error }, { status: authorization.status });
  const run = await readPolishRun(runId);
  if (!run || run.serviceId !== id) return NextResponse.json({ error: "美化任务不存在" }, { status: 404 });
  if (!run.pdfStoredName) return NextResponse.json({ error: "PDF 尚未生成完成" }, { status: 404 });
  const file = await readFile(path.join(documentRoot, path.basename(run.pdfStoredName)));
  return new NextResponse(new Uint8Array(file), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(`${baseName(run.sourceName)}-美化版.pdf`)}`,
      "Cache-Control": "private, no-store"
    }
  });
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

function baseName(value: string) {
  return String(value || "PPT").replace(/\.(pptx?|pdf)$/i, "").slice(0, 80) || "PPT";
}

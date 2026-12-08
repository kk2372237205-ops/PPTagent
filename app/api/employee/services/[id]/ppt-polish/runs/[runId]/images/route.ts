import path from "path";
import { readFile } from "fs/promises";
import JSZip from "jszip";
import { NextResponse } from "next/server";
import { authorizeEmployeeService } from "@/lib/employee-auth";
import { imageRoot, readStoredFile, workspaceRoot } from "@/lib/workspace-storage";

const polishRunRoot = path.join(workspaceRoot, "ppt-polish-runs");

type PolishSlide = { slideIndex: number; status?: string; storedName?: string };

function safeArchiveName(value: string) {
  return value
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")
    .replace(/[. ]+$/g, "")
    .trim()
    .slice(0, 80) || "美化预览图";
}

/**
 * 下载美化任务的整组预览图。
 *
 * 与生成 PPT 的“下载图组”保持一致：按页码顺序打包成一个 ZIP，
 * 图片命名为 01.png、02.png……，方便直接交付、归档或交给别的工具继续处理。
 */
export async function GET(_request: Request, context: { params: Promise<{ id: string; runId: string }> }) {
  const { id, runId } = await context.params;
  const authorization = await authorizeEmployeeService(id, "exports");
  if (!authorization.ok) return NextResponse.json({ error: authorization.error }, { status: authorization.status });
  const run = await readPolishRun(runId);
  if (!run || run.serviceId !== id) return NextResponse.json({ error: "美化任务不存在" }, { status: 404 });
  const slides = ((run.slides || []) as PolishSlide[]).slice().sort((a, b) => a.slideIndex - b.slideIndex);
  if (!slides.length || slides.some(slide => slide.status !== "completed" || !slide.storedName)) {
    return NextResponse.json({ error: "还有页面没有生成完成，暂时不能下载完整图组" }, { status: 400 });
  }

  const archiveBaseName = safeArchiveName(baseName(run.sourceName));
  const zip = new JSZip();
  const folder = zip.folder(`${archiveBaseName}-美化预览图`);
  if (!folder) return NextResponse.json({ error: "图组打包失败" }, { status: 500 });
  const digits = Math.max(2, String(slides.length).length);
  for (const slide of slides) {
    const file = await readStoredFile(imageRoot, slide.storedName as string);
    folder.file(`${String(slide.slideIndex).padStart(digits, "0")}.png`, file);
  }
  const archive = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", compressionOptions: { level: 6 } });
  return new NextResponse(new Uint8Array(archive), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(`${archiveBaseName}-美化预览图.zip`)}`,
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

function baseName(value: string) {
  return String(value || "PPT").replace(/\.(pptx?|pdf)$/i, "").slice(0, 80) || "PPT";
}

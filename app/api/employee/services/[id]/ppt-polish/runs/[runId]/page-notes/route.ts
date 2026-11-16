import path from "path";
import { randomUUID } from "crypto";
import { readFile, writeFile } from "fs/promises";
import { NextRequest, NextResponse } from "next/server";
import { authorizeEmployeeService } from "@/lib/employee-auth";
import { workspaceRoot } from "@/lib/workspace-storage";

const polishRunRoot = path.join(workspaceRoot, "ppt-polish-runs");
const clipRoot = path.join(workspaceRoot, "ppt-polish-clips");

type PolishClip = { id: string; name: string; prompt: string };

export async function POST(request: NextRequest, context: { params: Promise<{ id: string; runId: string }> }) {
  const { id, runId } = await context.params;
  const authorization = await authorizeEmployeeService(id, "smartPpt");
  if (!authorization.ok) return NextResponse.json({ error: authorization.error }, { status: authorization.status });
  const employee = authorization.access.employee;
  const run = await readPolishRun(runId);
  if (!run || run.serviceId !== id) return NextResponse.json({ error: "美化任务不存在" }, { status: 404 });
  if (run.status !== "source_ready") return NextResponse.json({ error: "请先完成 PPT 转 PNG，再添加逐页修改要求。" }, { status: 400 });

  const body = await request.json().catch(() => ({}));
  const pageCount = Number(run.pageCount || 0);
  const clips = await readClips(employee.id);
  const now = new Date().toISOString();

  // 「全部保存」逐页提交各自不同的要求。这里一次性合并写盘，避免逐页请求
  // 读改写同一份 JSON 时互相覆盖，也避免中间状态被后台取用。
  const rawNotes: unknown[] = Array.isArray(body.notes) ? body.notes : [];
  const batchEntries = readBatchEntries(rawNotes, pageCount);
  if (rawNotes.length && !batchEntries.length) return NextResponse.json({ error: "请先填写至少一页要求，或至少套用一个夹子。" }, { status: 400 });

  let pageNotes: { id?: string; pages?: string; note?: string; manualNote?: string; clipIds?: string[] }[];
  if (batchEntries.length) {
    pageNotes = run.pageNotes || [];
    for (const entry of batchEntries) {
      const entryClips = entry.clipIds
        .map(clipId => clips.find(clip => clip.id === clipId))
        .filter((clip): clip is PolishClip => Boolean(clip));
      const combined = cleanText([entry.note, ...entryClips.map(clip => clip.prompt)].filter(Boolean).join("；"), 3000);
      pageNotes = replacePageNotes(pageNotes, [entry.pageIndex], entry.note, entryClips.map(clip => clip.id), combined);
    }
    // 替换会保留旧条目再把新条目追加到末尾，这里按页码重排，保证逐页清单顺序稳定。
    pageNotes = [...pageNotes].sort((a, b) => (parsePages(a.pages)[0] ?? 999) - (parsePages(b.pages)[0] ?? 999));
  } else {
    const rawPageIndexes: unknown[] = Array.isArray(body.pageIndexes) ? body.pageIndexes : [];
    const pageIndexes = Array.from(new Set<number>(rawPageIndexes
      .map(item => Number(item))
      .filter((index): index is number => Number.isInteger(index) && index >= 1 && index <= pageCount)))
      .sort((a, b) => a - b)
      .slice(0, 30);
    const note = cleanText(String(body.note || ""), 1000);
    const rawClipIds: unknown[] = Array.isArray(body.clipIds) ? body.clipIds : [];
    const requestedClipIds = Array.from(new Set(rawClipIds
      .map(item => cleanText(String(item || ""), 80))
      .filter(Boolean)))
      .slice(0, 12);
    const selectedClips = requestedClipIds
      .map(clipId => clips.find(clip => clip.id === clipId))
      .filter((clip): clip is PolishClip => Boolean(clip));
    if (!pageIndexes.length || (!note && !selectedClips.length)) return NextResponse.json({ error: "请填写本页要求，或至少套用一个夹子。" }, { status: 400 });

    // 页面记录保留“手写内容”和“夹子引用”两份信息：前者供文本框显示，后者供
    // 已使用夹子标签与撤销操作使用；note 则是给后台生成任务的完整合成提示词。
    const combinedNote = cleanText([note, ...selectedClips.map(clip => clip.prompt)].filter(Boolean).join("；"), 3000);
    pageNotes = body.replace === true
      ? replacePageNotes(run.pageNotes || [], pageIndexes, note, selectedClips.map(clip => clip.id), combinedNote)
      : [...(run.pageNotes || []), { id: randomUUID(), pages: pageIndexes.join(","), note: combinedNote, manualNote: note, clipIds: selectedClips.map(clip => clip.id) }];
  }
  const slides = (run.slides || []).map((slide: { slideIndex: number }) => ({ ...slide, note: pageNoteFor(slide.slideIndex, pageNotes) }));
  const updated = { ...run, pageNotes, slides, updatedAt: now };
  await writeFile(path.join(polishRunRoot, `${path.basename(runId)}.json`), JSON.stringify(updated, null, 2), "utf8");
  return NextResponse.json({ run: updated });
}

/**
 * 竖向逐页工作台每次只保存该页的最新要求。旧版允许一次选多页，
 * 因此替换时需要保留同一旧条目里未被覆盖的其他页。
 */
function replacePageNotes(current: { id?: string; pages?: string; note?: string; manualNote?: string; clipIds?: string[] }[], pageIndexes: number[], manualNote: string, clipIds: string[], note: string) {
  const replacing = new Set(pageIndexes);
  const kept: { id: string; pages: string; note: string; manualNote?: string; clipIds?: string[] }[] = [];
  for (const item of current) {
    const pages = parsePages(item.pages);
    const remaining = pages.filter(page => !replacing.has(page));
    if (remaining.length) kept.push({ id: String(item.id || randomUUID()), pages: remaining.join(","), note: cleanText(String(item.note || ""), 3000), manualNote: cleanText(String(item.manualNote || ""), 1000), clipIds: Array.isArray(item.clipIds) ? item.clipIds.map(value => cleanText(String(value || ""), 80)).filter(Boolean).slice(0, 12) : [] });
  }
  return [...kept, ...pageIndexes.map(page => ({ id: randomUUID(), pages: String(page), note, manualNote, clipIds }))];
}

/** 批量条目：同一页以最后一次出现为准；空内容页不写入，避免堆出空记录。 */
function readBatchEntries(rawNotes: unknown[], pageCount: number) {
  const byPage = new Map<number, { pageIndex: number; note: string; clipIds: string[] }>();
  for (const value of rawNotes.slice(0, 60)) {
    if (!value || typeof value !== "object") continue;
    const item = value as { pageIndex?: unknown; note?: unknown; clipIds?: unknown };
    const pageIndex = Number(item.pageIndex);
    if (!Number.isInteger(pageIndex) || pageIndex < 1 || pageIndex > pageCount) continue;
    const note = cleanText(String(item.note || ""), 1000);
    const clipIds = Array.from(new Set((Array.isArray(item.clipIds) ? item.clipIds : [])
      .map(clipId => cleanText(String(clipId || ""), 80))
      .filter(Boolean)))
      .slice(0, 12);
    if (!note && !clipIds.length) continue;
    byPage.set(pageIndex, { pageIndex, note, clipIds });
  }
  return [...byPage.values()].sort((a, b) => a.pageIndex - b.pageIndex);
}

async function readClips(employeeId: string): Promise<PolishClip[]> {
  try {
    const value = JSON.parse(await readFile(path.join(clipRoot, `${path.basename(employeeId)}.json`), "utf8"));
    if (!Array.isArray(value)) return [];
    return value
      .map(item => ({ id: cleanText(String(item?.id || ""), 80), name: cleanText(String(item?.name || ""), 40), prompt: cleanText(String(item?.prompt || ""), 1200) }))
      .filter(item => item.id && item.name && item.prompt)
      .slice(0, 40);
  } catch {
    return [];
  }
}

function parsePages(value: unknown) {
  return Array.from(new Set(String(value || "").split(/[，,;；、\s]+/).map(Number).filter(page => Number.isInteger(page) && page >= 1))).sort((a, b) => a - b);
}

async function readPolishRun(runId: string) {
  try {
    return JSON.parse(await readFile(path.join(polishRunRoot, `${path.basename(runId)}.json`), "utf8"));
  } catch {
    return null;
  }
}

function pageNoteFor(index: number, pageNotes: { pages?: string; note?: string }[]) {
  const matched = (pageNotes || []).filter(item => String(item.pages || "").split(/[，,;；、\s]+/).map(Number).includes(index));
  return cleanText(matched.map(item => item.note).join("；"), 3000);
}

function cleanText(value: string, maxLength: number) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, maxLength);
}

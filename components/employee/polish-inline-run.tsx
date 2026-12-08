/* eslint-disable @next/next/no-img-element */
/**
 * 美化 PPT 运行面板（可复用 UI 组件）
 *
 * 职责：一次美化任务进入执行阶段后的界面——状态与进度、方案摘要与逐页修改清单、
 *       逐页预览图、单页重新生成 / 更贴近上一页、继续生成与转 PPT / 下载。
 * 谁可以改：本模块单独维护；改动不要顺手改生成 PPT 链路。
 * 依赖：@/lib/employee-api、@/lib/employee-deck-constants、@/lib/employee-deck-shared、
 *       ./polish-types、lucide-react。
 * 被谁用：components/employee-app.tsx 的小 W 智能模式。
 * 验证方式：npm run verify。
 */

import { useEffect, useState } from "react";
import { Check, ChevronLeft, Download, FileText, LoaderCircle, OctagonX, Paperclip, Pencil, Plus, Save, X } from "lucide-react";
import { employeeApi } from "@/lib/employee-api";
import { deckStatusText } from "@/lib/employee-deck-shared";
import type { Service } from "@/lib/employee-api-types";
import type { PolishPromptClip, PptPolishRun } from "./polish-types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function responseJson(response: Response): Promise<Record<string, any>> {
  const text = await response.text();
  if (!text.trim()) return { error: `服务暂时没有返回内容（HTTP ${response.status}）` };
  try { return JSON.parse(text); } catch { return { error: `服务返回了无法识别的内容（HTTP ${response.status}）` }; }
}

export function PolishInlineRun({ service, run, busy, workerWarning, onBack, onConfirm, onCreatePpt, onRunUpdate, onAddPageNotes, onSaveAllPageNotes, onCancel, onRegenerate, onRetry, onPreview }: {
  service: Service;
  run: PptPolishRun;
  busy: boolean;
  workerWarning?: string;
  onBack: () => void;
  onConfirm: () => void;
  onCreatePpt: () => void;
  onRunUpdate: (run: PptPolishRun) => void;
  onAddPageNotes: (pageIndexes: number[], note: string | { manualNote: string; clipIds: string[]; replace?: boolean }, replace?: boolean) => void;
  onSaveAllPageNotes: (entries: { pageIndex: number; note: string; clipIds: string[] }[]) => void;
  onCancel: () => void;
  onRegenerate: (slideIndex: number, action: "reroll" | "closer_previous") => void;
  onRetry: () => void;
  onPreview: (image: { url: string; title: string }) => void;
}) {
  const [pageDrafts, setPageDrafts] = useState<Record<number, string>>({});
  const [pageClipIds, setPageClipIds] = useState<Record<number, string[]>>({});
  const [openClipPage, setOpenClipPage] = useState<number | null>(null);
  const [clips, setClips] = useState<PolishPromptClip[]>([]);
  const [clipEditorOpen, setClipEditorOpen] = useState(false);
  const [editingClipId, setEditingClipId] = useState<string | null>(null);
  const [clipName, setClipName] = useState("");
  const [clipPrompt, setClipPrompt] = useState("");
  const [clipColor, setClipColor] = useState<PolishPromptClip["color"]>("blue");
  const [clipSaving, setClipSaving] = useState(false);
  // 和“生成 PPT”保持一致：下载图组 / 生成 PDF / 生成 PPT 三个出口放在同一排。
  const [exportBusy, setExportBusy] = useState(false);
  const [exportError, setExportError] = useState("");
  const done = run.slides?.filter(slide => slide.status === "completed").length || 0;
  const total = run.pageCount || run.slides?.length || 0;
  const workerBlocked = Boolean(workerWarning && ["confirmed", "planning", "generating", "pdf_queued", "ppt_queued", "ppt_processing"].includes(run.status));
  const statusText = workerBlocked ? "等待 Worker 启动" : deckStatusText(run.status);
  const pdfUrl = employeeApi.urls.polish.pdf(service.id, run.id);
  const pptUrl = employeeApi.urls.polish.ppt(service.id, run.id);
  const imagesUrl = employeeApi.urls.polish.images(service.id, run.id);
  const previewsReady = Boolean(run.slides?.length) && (run.slides || []).every(slide => slide.status === "completed" && Boolean(slide.storedName));
  const hasPdf = Boolean(run.pdfStoredName);
  const actionsBusy = busy || exportBusy;
  const sourcePages = run.sourceSnapshot?.pages || [];
  const sourcePageCount = run.sourceSnapshot?.pageCount || sourcePages.length;
  const selectingSourcePages = run.status === "source_ready" && sourcePages.length > 0;
  const sourceConverting = ["confirmed", "planning"].includes(run.status) && run.options?.convertSourcePages !== false;
  // 「全部保存」只提交真正有改动且有内容的页面，避免覆盖已保存内容或写入空记录。
  const savablePages = selectingSourcePages ? sourcePages.map(page => {
    const draft = pageDraft(page.pageIndex).trim();
    const clipIds = selectedClipIds(page.pageIndex);
    const saved = savedPageNote(page.pageIndex);
    const savedDraft = String(saved?.manualNote ?? "").trim();
    const savedClipIds = Array.isArray(saved?.clipIds) ? saved.clipIds : [];
    const changed = draft !== savedDraft
      || clipIds.length !== savedClipIds.length
      || clipIds.some((clipId, index) => clipId !== savedClipIds[index]);
    return { pageIndex: page.pageIndex, note: draft, clipIds, changed };
  }).filter(page => page.changed && (page.note || page.clipIds.length)) : [];
  useEffect(() => {
    if (!selectingSourcePages) return;
    let live = true;
    void (async () => {
      const response = await employeeApi.polish.clips.list(service.id);
      const result = await responseJson(response);
      if (live && response.ok) setClips((result.clips || []) as PolishPromptClip[]);
    })();
    return () => { live = false; };
  }, [selectingSourcePages, service.id]);

  function savedPageNote(pageIndex: number) {
    return run.pageNotes?.find(item => String(item.pages || "").split(/[，,;；、\s]+/).map(Number).includes(pageIndex));
  }

  function pageDraft(pageIndex: number) {
    if (pageIndex in pageDrafts) return pageDrafts[pageIndex];
    const saved = savedPageNote(pageIndex);
    return saved?.manualNote ?? saved?.note ?? (run.slides?.find(slide => slide.slideIndex === pageIndex)?.note || "");
  }

  function selectedClipIds(pageIndex: number) {
    return pageClipIds[pageIndex] ?? savedPageNote(pageIndex)?.clipIds ?? [];
  }

  function savedRequirementSummary(note?: { note?: string; manualNote?: string; clipIds?: string[] }) {
    const manualLength = String(note?.manualNote || "").trim().length;
    const clipCount = Array.isArray(note?.clipIds) ? note.clipIds.length : 0;
    if (manualLength && clipCount) return `已保存手写要求与 ${clipCount} 个夹子`;
    if (manualLength) return "已保存手写要求";
    if (clipCount) return `已套用 ${clipCount} 个夹子`;
    return note?.note ? "已保存页面要求" : "尚未填写";
  }

  function appendClip(pageIndex: number, clip: PolishPromptClip) {
    setPageClipIds(current => {
      const existing = current[pageIndex] ?? selectedClipIds(pageIndex);
      return existing.includes(clip.id) ? current : { ...current, [pageIndex]: [...existing, clip.id] };
    });
    setOpenClipPage(null);
  }

  function removeClip(pageIndex: number, clipId: string) {
    setPageClipIds(current => ({ ...current, [pageIndex]: (current[pageIndex] ?? selectedClipIds(pageIndex)).filter(id => id !== clipId) }));
  }

  function startNewClip() {
    setEditingClipId(null);
    setClipName("");
    setClipPrompt("");
    setClipColor("blue");
    setClipEditorOpen(true);
  }

  function editClip(clip: PolishPromptClip) {
    setEditingClipId(clip.id);
    setClipName(clip.name);
    setClipPrompt(clip.prompt);
    setClipColor(clip.color);
    setClipEditorOpen(true);
  }

  async function saveClip() {
    if (!clipName.trim() || !clipPrompt.trim()) return;
    setClipSaving(true);
    try {
      const response = await employeeApi.polish.clips.save(service.id, { id: editingClipId || undefined, name: clipName, prompt: clipPrompt, color: clipColor });
      const result = await responseJson(response);
      if (!response.ok) return;
      setClips((result.clips || []) as PolishPromptClip[]);
      setClipEditorOpen(false);
      setEditingClipId(null);
    } finally { setClipSaving(false); }
  }

  /**
   * 只生成 PDF（不继续转 PPTX）。
   *
   * 和“生成 PPT”走的是两段路：这里把任务置为 pdf_queued，后台脚本合完 PDF 会停在
   * pdf_ready 等用户下载；用户再点“生成 PPT”才会继续用 Codia 转 PPTX。
   */
  async function createPdf() {
    setExportBusy(true);
    setExportError("");
    try {
      const response = await employeeApi.polish.createPdf(service.id, run.id);
      const result = await responseJson(response);
      if (!response.ok) {
        setExportError(String(result.error || "PDF 生成失败"));
        return;
      }
      if (result.run) onRunUpdate(result.run as PptPolishRun);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : "PDF 生成失败");
    } finally {
      setExportBusy(false);
    }
  }
  return <section className="design-run design-deck-run polish-inline-run">
    <div className="design-run-head">
      <div>
        <span className={`design-status ${run.status}`}>{statusText}</span>
        <h2>{run.sourceName}</h2>
        <small>{total ? `${done}/${total} 页` : `${run.pageNotes?.length || 0} 条页级要求`} · {new Date(run.createdAt).toLocaleString("zh-CN")}</small>
      </div>
      <div className="deck-export-actions">
        {run.status === "plan_ready" && <><button className="design-secondary polish-plan-back" onClick={onBack} disabled={busy}><ChevronLeft/>返回修改</button><button className="design-apply" onClick={onConfirm} disabled={busy}>确认并转换页面</button></>}
        {run.status === "source_ready" && <><button className="design-secondary polish-save-all-notes" onClick={() => onSaveAllPageNotes(savablePages.map(({ pageIndex, note, clipIds }) => ({ pageIndex, note, clipIds })))} disabled={busy || !savablePages.length} title={savablePages.length ? `一次保存这 ${savablePages.length} 页的要求` : "没有需要保存的改动"}><Save/>全部保存</button><button className="design-apply" onClick={onConfirm} disabled={busy}>开始生成页面</button></>}
        {["plan_ready", "confirmed", "planning", "source_ready", "generating"].includes(run.status) && <button className="polish-emergency-cancel" onClick={onCancel} disabled={busy}><OctagonX/>取消任务（紧急）</button>}
        {run.status === "failed" && run.slides?.length > 0 && <button className="design-apply" onClick={onRetry} disabled={busy}>重新生成失败页面</button>}
        {previewsReady && ["review_ready", "pdf_ready", "ppt_ready", "failed"].includes(run.status) && <a className="design-secondary" href={imagesUrl}><Download/>下载图组</a>}
        {run.status === "review_ready" && !hasPdf && <button className="design-secondary" onClick={() => void createPdf()} disabled={actionsBusy}>{exportBusy ? <LoaderCircle className="spin"/> : <FileText/>}生成 PDF</button>}
        {hasPdf && ["review_ready", "pdf_ready", "ppt_ready", "failed"].includes(run.status) && <a className="design-secondary" href={pdfUrl}><Download/>下载 PDF</a>}
        {["review_ready", "pdf_ready"].includes(run.status) && <button className="design-apply" onClick={onCreatePpt} disabled={actionsBusy}>生成 PPT</button>}
        {run.status === "ppt_ready" && run.pptStoredName && <a className="design-apply" href={pptUrl}><Download/>下载 PPTX</a>}
      </div>
    </div>
    {exportError && <div className="design-error">{exportError}</div>}
    {run.error && <div className="design-error">{run.error}</div>}
    {workerBlocked && <div className="design-error">{workerWarning}</div>}
    {sourceConverting && <section className="polish-source-converting" aria-live="polite">
      <div className="polish-source-converting-orbit"><LoaderCircle className="spin"/><i/><i/><i/></div>
      <div><span>正在准备逐页工作台</span><h3>原稿正在转换为 PNG 页面集</h3><p>{run.pageCount ? `正在整理 ${run.pageCount} 页原稿；完成后会自动打开逐页提示词与夹子。` : "正在读取原稿结构并建立页面图片集；请保持此页面打开。"}</p></div>
      <ol><li className="done">读取 PPTX</li><li className="active">固化逐页 PNG</li><li>准备逐页修改</li></ol>
    </section>}
    {!sourceConverting && run.status !== "source_ready" && <section className="deck-plan-review inline polish-plan-review">
      <article>
        <span>美化方式</span>
        <h3>按原页图片与逐页要求重绘</h3>
        <p>每一页原始 PNG 会连同该页已保存的要求一对一发送给图片模型。</p>
      </article>
      <article>
        <span>逐页修改清单</span>
        {run.pageNotes?.length ? <ol className="polish-page-note-summary-list">{run.pageNotes.map(item => <li key={item.id}><b>第 {item.pages} 页</b><small>{savedRequirementSummary(item)}</small></li>)}</ol> : <p>确认后可从页面缩略图中点选并填写要求。</p>}
      </article>
    </section>}
    {(sourcePages.length > 0 || run.status === "source_ready") && <section className={`deck-plan-review inline polish-source-pages ${selectingSourcePages ? "is-selecting" : ""}`}>
      <article className="polish-source-pages-intro">
        <span>{selectingSourcePages ? "逐页美化工作台" : "原稿页面已固化"}</span>
        <h3>{sourcePageCount ? `${sourcePageCount} 页 PNG` : "已跳过转换"}</h3>
        <p>{selectingSourcePages ? "点击左侧缩略图放大核对；在右侧写该页提示词，可随时从夹子一键追加已保存的规则。" : "页面图仅保存在本次美化任务中，用于人工核对与后续逐页处理。"}</p>
      </article>
      {selectingSourcePages && <div className="polish-source-page-stack">{sourcePages.map(page => {
        const url = employeeApi.urls.polish.sourcePageImage(service.id, run.id, page.pageIndex, run.updatedAt);
        const draft = pageDraft(page.pageIndex);
        const appliedClipIds = selectedClipIds(page.pageIndex);
        const appliedClips = appliedClipIds.map(clipId => clips.find(clip => clip.id === clipId)).filter((clip): clip is PolishPromptClip => Boolean(clip));
        const islandOpen = openClipPage === page.pageIndex;
        return <article className="polish-source-page-row" key={page.pageIndex}>
          <button type="button" className="polish-source-page-preview" onClick={() => onPreview({ url, title: `原稿第 ${page.pageIndex} 页` })}><img src={url} alt={`原稿第 ${page.pageIndex} 页`}/><span>第 {page.pageIndex} 页 · 点击放大预览</span></button>
          <div className="polish-source-page-workspace">
            <header><b>第 {page.pageIndex} 页提示词</b><small>{draft || appliedClipIds.length ? "已填写，可继续修改" : "未填写"}</small></header>
            <textarea value={draft} onChange={event => setPageDrafts(current => ({ ...current, [page.pageIndex]: event.target.value }))} placeholder="这一页怎么改，例如：保留关键数字，压缩小字，改成图文对照。"/>
            {appliedClips.length > 0 && <div className="polish-applied-clip-list" aria-label={`第 ${page.pageIndex} 页已使用夹子`}><span>已套用夹子</span>{appliedClips.map(clip => <button key={clip.id} type="button" className={`polish-applied-clip-chip color-${clip.color}`} onClick={() => removeClip(page.pageIndex, clip.id)} title={`取消使用夹子：${clip.name}`}><span className="polish-applied-clip-name">{clip.name}</span><X/></button>)}</div>}
            <div className={`polish-clip-island ${islandOpen ? "is-open" : ""}`}>
              <button type="button" className="polish-clip-island-trigger" onClick={() => { setOpenClipPage(islandOpen ? null : page.pageIndex); setClipEditorOpen(false); }}><Paperclip/><b>夹子</b><span>{clips.length ? `${clips.length} 个可用` : "新建可复用提示词"}</span></button>
              {islandOpen && <div className="polish-clip-island-content">
                <div className="polish-clip-rail">{clips.map(clip => <div key={clip.id} className={`polish-clip color-${clip.color} ${appliedClipIds.includes(clip.id) ? "is-applied" : ""}`}><button type="button" disabled={appliedClipIds.includes(clip.id)} onClick={() => appendClip(page.pageIndex, clip)} title={appliedClipIds.includes(clip.id) ? "本页已使用此夹子" : "套用此夹子到本页"}><span>{clip.name}</span>{appliedClipIds.includes(clip.id) && <Check/>}</button>{appliedClipIds.includes(clip.id) ? <button type="button" aria-label={`取消使用夹子 ${clip.name}`} onClick={() => removeClip(page.pageIndex, clip.id)}><X/></button> : <button type="button" aria-label={`编辑夹子 ${clip.name}`} onClick={() => editClip(clip)}><Pencil/></button>}</div>)}<button type="button" className="polish-clip-new" onClick={startNewClip}><Plus/>新建夹子</button></div>
                {clipEditorOpen && <section className="polish-clip-editor"><header><b>{editingClipId ? "编辑夹子" : "新建夹子"}</b><button type="button" onClick={() => setClipEditorOpen(false)}>收起</button></header><input value={clipName} maxLength={40} onChange={event => setClipName(event.target.value)} placeholder="夹子名称，例如：统一页脚"/><textarea value={clipPrompt} onChange={event => setClipPrompt(event.target.value)} placeholder="夹子提示词：写入每页需要追加的美化规则。"/><div><span>夹子颜色</span>{(["blue", "green", "gold", "rose"] as const).map(color => <button key={color} type="button" className={`color-${color} ${clipColor === color ? "selected" : ""}`} onClick={() => setClipColor(color)}>{({ blue: "蓝", green: "绿", gold: "金", rose: "红" })[color]}</button>)}<button type="button" className="polish-clip-save" disabled={clipSaving || !clipName.trim() || !clipPrompt.trim()} onClick={() => void saveClip()}><Save/>{clipSaving ? "保存中" : "保存夹子"}</button></div></section>}
              </div>}
            </div>
            <button type="button" className="polish-save-page-note" disabled={busy || (!draft.trim() && !appliedClipIds.length)} onClick={() => onAddPageNotes([page.pageIndex], { manualNote: draft.trim(), clipIds: appliedClipIds, replace: true })}><Check/>保存第 {page.pageIndex} 页要求</button>
          </div>
        </article>;
      })}</div>}
    </section>}
    {["generating", "review_ready", "pdf_queued", "pdf_ready", "ppt_queued", "ppt_processing", "ppt_ready", "failed"].includes(run.status) && run.slides?.length > 0 && <section className="deck-slide-review inline polish-slide-review">
      <div className="deck-progress"><b>{done}/{total || "?"}</b><span>{statusText}</span></div>
      <div className="deck-slide-grid">{(run.slides || []).map(slide => {
        const canRegenerate = ["completed", "failed"].includes(slide.status) && !["pdf_queued", "ppt_queued", "ppt_processing"].includes(run.status);
        const slidePending = ["queued", "waiting", "generating"].includes(slide.status);
        const slideImageUrl = employeeApi.urls.polish.slideImage(service.id, run.id, slide.slideIndex, slide.updatedAt);
        return <article key={slide.slideIndex}>
        <header><b>{`第 ${slide.slideIndex} 页`}</b></header>
        <button className="deck-slide-preview" disabled={!slide.storedName} onClick={() => slide.storedName && onPreview({ url: slideImageUrl, title: `第 ${slide.slideIndex} 页` })}>{slide.storedName ? <img src={slideImageUrl} alt={`第 ${slide.slideIndex} 页`}/> : <><LoaderCircle className={!workerBlocked && slidePending ? "spin" : ""}/><span>{workerBlocked ? "等待 Worker" : slide.status === "waiting" ? "等待后续生成" : slide.status === "generating" ? "正在生成中" : "排队中"}</span></>}</button>
        <p className={`polish-slide-status ${slide.status}`}>
          {slide.status === "waiting" ? "等待后续生成" : slide.status === "queued" ? "排队中" : slide.status === "generating" ? "正在生成中" : slide.status === "completed" ? "已生成" : slide.status === "failed" ? "生成失败" : slide.status}
        </p>
        <footer><button onClick={() => onRegenerate(slide.slideIndex, "reroll")} disabled={busy || !canRegenerate}>重新生成本页</button><button onClick={() => onRegenerate(slide.slideIndex, "closer_previous")} disabled={busy || !canRegenerate}>更贴近上一页</button></footer>
      </article>;
      })}</div>
    </section>}
  </section>;
}

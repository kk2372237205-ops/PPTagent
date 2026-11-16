import { NextResponse } from "next/server";
import { currentEmployeeAccess, hasEmployeeFeature } from "@/lib/employee-auth";
import { aiImageConfig, aiImageFetch, aiTextConfig, aiTextFetch, openAiDiagnosticsConfig, readProviderError } from "@/lib/ai-providers";

export const runtime = "nodejs";

export async function GET() {
  const access = await currentEmployeeAccess();
  if (!access) return NextResponse.json({ error: "请先登录员工模式" }, { status: 401 });
  if (!hasEmployeeFeature(access, "aiAssistant")) {
    return NextResponse.json({ error: "你的账号未开通 AI 助手权限" }, { status: 403 });
  }

  const services = openAiDiagnosticsConfig();
  const [textProbe, imageProbe] = await Promise.all([
    probeService("text"),
    probeService("image")
  ]);
  const text = { ...services.text, ...textProbe };
  const image = { ...services.image, ...imageProbe };
  const errors = [text.error, image.error].filter(Boolean);

  return NextResponse.json({
    ok: text.ok && image.ok,
    text,
    image,
    error: errors.join("；")
  });
}

async function probeService(kind: "text" | "image") {
  const config = kind === "text" ? aiTextConfig() : aiImageConfig();
  const keyName = kind === "text" ? "AI_TEXT_API_KEY" : "AI_IMAGE_API_KEY";
  if (!config.apiKey) return { ok: false, error: `尚未配置 ${keyName}` };

  try {
    const fetcher = kind === "text" ? aiTextFetch : aiImageFetch;
    const response = await fetcher(`${config.baseUrl}/models`, {
      method: "GET",
      headers: { Authorization: `Bearer ${config.apiKey}` }
    }, 15000);
    if (response.ok) return { ok: true, error: "" };
    // 部分中转站不实现 /models；这只能说明“探测不到”，不能据此判定服务不可用。
    if (response.status === 404 || response.status === 405) {
      return { ok: true, error: "" };
    }

    const body = await response.json().catch(() => null);
    return {
      ok: false,
      error: readProviderError(body, `${config.serviceName} 握手失败（HTTP ${response.status}）`)
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : `${config.serviceName} 握手失败`
    };
  }
}

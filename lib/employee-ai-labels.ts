/**
 * 面向员工的 AI 服务显示名。
 *
 * 实际中转服务名称只用于服务端配置和诊断；界面不暴露供应商与内部实现细节。
 *
 * 命名规则：界面只写**品牌级专用名词**，不带版本号。
 * 换模型时只改 .env 里的模型 ID（AI_TEXT_MODEL / AI_IMAGE_MODEL /
 * DEEPSEEK_TEXT_MODEL / DOUBAO_TEXT_MODEL / DOUBAO_IMAGE_MODEL），
 * 界面文案不用跟着改，也不会出现"界面写 V4 Pro、实际跑 V4.1 Flash"的错位。
 */
export const AI_TEXT_DISPLAY_NAME = "ChatGPT";
export const AI_IMAGE_DISPLAY_NAME = "ChatGPT";

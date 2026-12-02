import { pool } from "../_shared.js";
import { getErrorMessage } from "../_types.js";
import type { TelegramApiResponse } from "../_types.js";
import fs from "fs";
import path from "path";
import crypto from "crypto";

export interface TelegramConfig {
  botToken: string;
  chatId: string;
  dailyEnabled: boolean;
  webhookUrl: string;
}

function cleanEnvValue(val?: string): string {
  return (val || "").trim().replace(/^["']|["']$/g, "").trim();
}

/**
 * Get current Telegram settings from DB, local store, or environment
 */
export async function getTelegramConfig(): Promise<TelegramConfig> {
  const envToken = cleanEnvValue(process.env.TELEGRAM_BOT_TOKEN);
  const envChatId = cleanEnvValue(process.env.TELEGRAM_CHAT_ID);
  let botToken = envToken;
  let chatId = envChatId;
  let dailyEnabled = true;
  let webhookUrl = cleanEnvValue(process.env.TELEGRAM_WEBHOOK_URL);

  if (pool) {
    try {
      const res = await pool.query(
        "SELECT telegram_bot_token, telegram_chat_id, daily_telegram_enabled, webhook_url FROM public.health_checks_config WHERE id = 'default' LIMIT 1;"
      );
      if (res.rows.length > 0) {
        const row = res.rows[0];
        if (!botToken && row.telegram_bot_token) botToken = row.telegram_bot_token;
        if (!chatId && row.telegram_chat_id) chatId = row.telegram_chat_id;
        if (row.daily_telegram_enabled !== undefined && row.daily_telegram_enabled !== null) {
          dailyEnabled = Boolean(row.daily_telegram_enabled);
        }
        if (row.webhook_url) webhookUrl = row.webhook_url;
      }
    } catch (err: unknown) {
      console.warn("Notice reading telegram config from DB:", getErrorMessage(err));
    }
  }

  // Fallback to local file config if DB had no values (non-production only)
  if ((!botToken || !chatId) && process.env.NODE_ENV !== "production") {
    try {
      const localFile = path.resolve(process.cwd(), "data", "telegram_config.json");
      if (fs.existsSync(localFile)) {
        const data = JSON.parse(fs.readFileSync(localFile, "utf-8"));
        if (!botToken && data.botToken) botToken = data.botToken;
        if (!chatId && data.chatId) chatId = data.chatId;
        if (data.dailyEnabled !== undefined) dailyEnabled = Boolean(data.dailyEnabled);
        if (data.webhookUrl) webhookUrl = data.webhookUrl;
      }
    } catch {}
  }

  return { botToken, chatId, dailyEnabled, webhookUrl };
}

/**
 * Save Telegram settings to PostgreSQL (only daily_telegram_enabled and webhook_url; never writes token or chat_id)
 */
export async function saveTelegramConfig(config: Partial<TelegramConfig>): Promise<TelegramConfig> {
  const current = await getTelegramConfig();
  const updated: TelegramConfig = {
    botToken: current.botToken,
    chatId: current.chatId,
    dailyEnabled: config.dailyEnabled !== undefined ? Boolean(config.dailyEnabled) : current.dailyEnabled,
    webhookUrl: config.webhookUrl !== undefined ? config.webhookUrl.trim() : current.webhookUrl,
  };

  if (pool) {
    try {
      await pool.query(
        `INSERT INTO public.health_checks_config (id, daily_telegram_enabled, webhook_url, updated_at)
         VALUES ('default', $1, $2, NOW())
         ON CONFLICT (id) DO UPDATE SET
           daily_telegram_enabled = EXCLUDED.daily_telegram_enabled,
           webhook_url = EXCLUDED.webhook_url,
           updated_at = NOW();`,
        [updated.dailyEnabled, updated.webhookUrl]
      );
    } catch (err: unknown) {
      console.warn("Notice saving telegram config to DB:", getErrorMessage(err));
    }
  } else if (process.env.NODE_ENV !== "production") {
    try {
      const dir = path.resolve(process.cwd(), "data");
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(
        path.resolve(dir, "telegram_config.json"),
        JSON.stringify(
          {
            dailyEnabled: updated.dailyEnabled,
            webhookUrl: updated.webhookUrl,
          },
          null,
          2
        ),
        "utf-8"
      );
    } catch {}
  }

  return updated;
}

/**
 * Send message via Telegram Bot API
 */
export async function sendTelegramMessage(
  text: string,
  options?: {
    inlineKeyboard?: Array<Array<{ text: string; callback_data: string }>>;
    customChatId?: string;
    customToken?: string;
  }
): Promise<{ success: boolean; data?: TelegramApiResponse; error?: string }> {
  const config = await getTelegramConfig();
  const token = options?.customToken || config.botToken;
  const chatId = options?.customChatId || config.chatId;

  if (!token || !chatId) {
    return { success: false, error: "Telegram Bot Token and Chat ID must be configured" };
  }

  const url = `https://api.telegram.org/bot${token}/sendMessage`;
  const body: {
    chat_id: string;
    text: string;
    parse_mode: string;
    disable_web_page_preview: boolean;
    reply_markup?: { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> };
  } = {
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
  };

  if (options?.inlineKeyboard && options.inlineKeyboard.length > 0) {
    body.reply_markup = {
      inline_keyboard: options.inlineKeyboard,
    };
  }

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = (await res.json()) as TelegramApiResponse;
    if (!data.ok) {
      return { success: false, error: data.description || "Failed to send Telegram message", data };
    }
    return { success: true, data };
  } catch (err: unknown) {
    return { success: false, error: getErrorMessage(err) };
  }
}

/**
 * Edit an existing message in-place in Telegram
 */
export async function editTelegramMessage(
  chatId: string | number,
  messageId: number,
  text: string,
  inlineKeyboard?: Array<Array<{ text: string; callback_data: string }>>,
  customToken?: string
): Promise<{ success: boolean; data?: TelegramApiResponse; error?: string }> {
  const config = await getTelegramConfig();
  const token = customToken || config.botToken;
  if (!token) return { success: false, error: "No bot token configured" };

  const url = `https://api.telegram.org/bot${token}/editMessageText`;
  const body: {
    chat_id: string | number;
    message_id: number;
    text: string;
    parse_mode: string;
    disable_web_page_preview: boolean;
    reply_markup?: { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> };
  } = {
    chat_id: chatId,
    message_id: messageId,
    text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
  };

  if (inlineKeyboard) {
    body.reply_markup = { inline_keyboard: inlineKeyboard };
  }

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = (await res.json()) as TelegramApiResponse;
    if (!data.ok) {
      return { success: false, error: data.description || "Failed to edit message", data };
    }
    return { success: true, data };
  } catch (err: unknown) {
    return { success: false, error: getErrorMessage(err) };
  }
}

/**
 * Answer callback queries (button clicks) with a quiet toast in Telegram
 */
export async function answerCallbackQuery(
  callbackQueryId: string,
  text: string,
  showAlert = false,
  customToken?: string
): Promise<{ success: boolean; error?: string }> {
  const config = await getTelegramConfig();
  const token = customToken || config.botToken;
  if (!token) return { success: false, error: "No bot token configured" };

  const url = `https://api.telegram.org/bot${token}/answerCallbackQuery`;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        callback_query_id: callbackQueryId,
        text,
        show_alert: showAlert,
      }),
    });
    const data = (await res.json()) as TelegramApiResponse;
    return { success: data.ok, error: data.description };
  } catch (err: unknown) {
    return { success: false, error: getErrorMessage(err) };
  }
}

/**
 * Get or derive secure Telegram Webhook secret token
 * Telegram setWebhook requires 1-256 chars using only A-Z, a-z, 0-9, _ and -
 */
export function getTelegramWebhookSecret(): string {
  const rawSecret = cleanEnvValue(process.env.TELEGRAM_WEBHOOK_SECRET);
  if (rawSecret) {
    const sanitized = rawSecret.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 256);
    if (sanitized.length > 0) {
      return sanitized;
    }
  }
  if (process.env.NODE_ENV === "production") {
    return "";
  }
  return crypto
    .createHmac(
      "sha256",
      process.env.SESSION_SECRET || process.env.AUTH_SECRET || "tripsplit_auth_token_secret_seed"
    )
    .update("telegram_webhook_secret_token")
    .digest("hex")
    .slice(0, 32);
}

/**
 * Validate a Telegram webhook URL against SSRF, private/loopback/metadata addresses, and embedded credentials.
 */
export function validatePublicWebhookUrl(
  rawUrl: string,
  requireHttps = true
): { valid: boolean; url?: string; error?: string } {
  if (!rawUrl || typeof rawUrl !== "string") {
    return { valid: false, error: "Webhook URL is required" };
  }
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: "Invalid webhook URL" };
  }
  if (parsed.username || parsed.password) {
    return { valid: false, error: "Webhook URL must not contain embedded credentials" };
  }
  if (requireHttps) {
    if (parsed.protocol !== "https:") {
      return { valid: false, error: "Webhook URL must use HTTPS" };
    }
  } else if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { valid: false, error: "Webhook URL must use HTTP or HTTPS" };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const isBlockedHost =
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host === "::" ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
    /^100\.(6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])\./.test(host) ||
    /^(fc|fd)[0-9a-f]{2}:/i.test(host) ||
    /^fe[89ab][0-9a-f]:/i.test(host) ||
    host.startsWith("::ffff:");

  if (isBlockedHost) {
    return { valid: false, error: "Webhook URL cannot point to loopback, private, or metadata addresses" };
  }

  return { valid: true, url: parsed.toString() };
}

/**
 * Derive a trusted webhook URL from server-configured origins rather than untrusted X-Forwarded-Host headers.
 */
export function resolveTrustedWebhookUrl(fallbackUrl?: string): string {
  const candidates = [
    process.env.VERCEL_PROJECT_PRODUCTION_URL,
    process.env.APP_URL,
    process.env.VERCEL_URL,
  ]
    .map((v) => cleanEnvValue(v))
    .filter(Boolean);

  for (const raw of candidates) {
    const withProto = raw.startsWith("http://") || raw.startsWith("https://") ? raw : `https://${raw}`;
    try {
      const origin = new URL(withProto).origin;
      const candidateWebhook = `${origin}/api/telegram/webhook`;
      if (validatePublicWebhookUrl(candidateWebhook, true).valid) {
        return candidateWebhook;
      }
    } catch {}
  }

  if (fallbackUrl && validatePublicWebhookUrl(fallbackUrl, true).valid) {
    return fallbackUrl;
  }
  return "";
}

/**
 * Register public webhook URL with Telegram Bot API
 */
export async function registerTelegramWebhook(
  webhookUrl: string,
  customToken?: string
): Promise<{ success: boolean; description?: string; error?: string }> {
  const config = await getTelegramConfig();
  const token = customToken || config.botToken;
  if (!token) return { success: false, error: "No bot token configured" };

  const secretToken = getTelegramWebhookSecret();
  if (!secretToken) {
    return { success: false, error: "TELEGRAM_WEBHOOK_SECRET is not configured" };
  }

  const urlCheck = validatePublicWebhookUrl(webhookUrl, true);
  if (!urlCheck.valid || !urlCheck.url) {
    return { success: false, error: urlCheck.error || "Invalid webhook URL" };
  }
  const safeWebhookUrl = urlCheck.url;

  const url = `https://api.telegram.org/bot${token}/setWebhook`;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: safeWebhookUrl,
        allowed_updates: ["callback_query", "message"],
        secret_token: secretToken,
      }),
    });
    const data = await res.json();
    if (data.ok) {
      await saveTelegramConfig({ webhookUrl });
      return { success: true, description: data.description || "Webhook registered successfully" };
    }
    return { success: false, error: "Failed to register webhook" };
  } catch {
    return { success: false, error: "Failed to reach Telegram API" };
  }
}

import { ApiError, Content, GenerateContentConfig, GoogleGenAI } from "@google/genai";
import { env } from "../config/environment";
import { AppError } from "../errors/app-error";

export type ResolvedAiProvider = "gemini" | "openai" | "ollama" | "none";

export interface AiChatMessage {
  role: "user" | "assistant" | "system";
  content: string;
}

export interface AiCompletionOptions {
  systemPrompt?: string;
  temperature?: number;
  maxTokens?: number;
  responseFormat?: "text" | "json";
  timeoutMs?: number;
  messages?: AiChatMessage[];
}

export interface AiCompletionResult {
  text: string;
  model: string;
  tokensUsed: number;
}

class NonRetryableAiError extends AppError {
  constructor(statusCode: number, errorType: string, message: string) {
    super(statusCode, errorType, message);
  }
}

export class AiProviderManager {
  private static readonly TIMEOUT_MS = 90000;
  private static readonly MAX_RETRIES = 2;

  private static hasOpenAiKey(): boolean {
    return Boolean(env.OPENAI_API_KEY && env.OPENAI_API_KEY.trim().length > 0);
  }

  private static hasGeminiKey(): boolean {
    return Boolean(env.GEMINI_API_KEY && env.GEMINI_API_KEY.trim().length > 0);
  }

  private static hasOllamaUrl(): boolean {
    return Boolean(env.OLLAMA_BASE_URL && env.OLLAMA_BASE_URL.trim().length > 0);
  }

  private static getGeminiModel(): string {
    const model = env.GEMINI_MODEL?.trim();
    return model && model.length > 0 ? model : "gemini-2.5-flash";
  }

  /**
   * Resolves which AI provider should be active based on AI_PROVIDER and configured credentials.
   */
  public static resolveProvider(): ResolvedAiProvider {
    const mode = (env.AI_PROVIDER || "auto").trim().toLowerCase();

    if (mode === "none") {
      return "none";
    }
    if (mode === "gemini") {
      return "gemini";
    }
    if (mode === "openai") {
      return "openai";
    }
    if (mode === "ollama") {
      return "ollama";
    }

    // "auto" or unspecified mode: pick first configured provider
    if (this.hasOpenAiKey()) {
      return "openai";
    }
    if (this.hasGeminiKey()) {
      return "gemini";
    }
    if (this.hasOllamaUrl()) {
      return "ollama";
    }
    return "none";
  }

  /**
   * Strips API keys and sensitive query strings from error messages before logging or returning.
   */
  private static sanitizeErrorMessage(rawMessage: string): string {
    let cleaned = rawMessage || "Unknown AI provider error";

    if (env.GEMINI_API_KEY && env.GEMINI_API_KEY.trim().length > 0) {
      cleaned = cleaned.split(env.GEMINI_API_KEY.trim()).join("[REDACTED]");
    }
    if (env.OPENAI_API_KEY && env.OPENAI_API_KEY.trim().length > 0) {
      cleaned = cleaned.split(env.OPENAI_API_KEY.trim()).join("[REDACTED]");
    }
    if (env.OLLAMA_API_KEY && env.OLLAMA_API_KEY.trim().length > 0) {
      cleaned = cleaned.split(env.OLLAMA_API_KEY.trim()).join("[REDACTED]");
    }

    cleaned = cleaned.replace(/([?&]key=)[^&\s]+/gi, "$1[REDACTED]");
    cleaned = cleaned.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]");
    cleaned = cleaned.replace(/AIza[0-9A-Za-z_-]{10,}/g, "[REDACTED_KEY]");
    cleaned = cleaned.replace(/sk-[0-9A-Za-z_-]{10,}/g, "[REDACTED_KEY]");
    return cleaned;
  }

  /**
   * Returns whether a valid AI provider is actively configured.
   */
  public static isConfigured(): boolean {
    const provider = this.resolveProvider();
    if (provider === "gemini") return this.hasGeminiKey();
    if (provider === "openai") return this.hasOpenAiKey();
    if (provider === "ollama") return this.hasOllamaUrl();
    return false;
  }

  /**
   * Checks the health and availability of configured providers.
   */
  public static async getProviderStatus(): Promise<{
    configured: boolean;
    activeProvider: string;
    model: string;
  }> {
    const provider = this.resolveProvider();

    if (provider === "gemini") {
      return {
        configured: this.hasGeminiKey(),
        activeProvider: "gemini",
        model: this.getGeminiModel(),
      };
    }

    if (provider === "openai") {
      return {
        configured: this.hasOpenAiKey(),
        activeProvider: "openai",
        model: "gpt-4o-mini",
      };
    }

    if (provider === "ollama") {
      return {
        configured: this.hasOllamaUrl(),
        activeProvider: "ollama",
        model: env.OLLAMA_MODEL || "qwen3:1.7b",
      };
    }

    return {
      configured: false,
      activeProvider: "none",
      model: "none",
    };
  }

  /**
   * Executes an AI completion against the configured provider with retries and timeout.
   */
  public static async generateCompletion(
    prompt: string,
    options: AiCompletionOptions = {}
  ): Promise<AiCompletionResult> {
    const mode = (env.AI_PROVIDER || "auto").trim().toLowerCase();
    const provider = this.resolveProvider();

    if (provider === "none" || !this.isConfigured()) {
      throw new AppError(
        503,
        "AiProviderUnavailable",
        "No AI provider is configured. Please configure an API key (e.g., OPENAI_API_KEY or GEMINI_API_KEY) in the backend environment."
      );
    }

    let lastError: any = null;
    for (let attempt = 0; attempt <= this.MAX_RETRIES; attempt++) {
      try {
        if (provider === "ollama") {
          return await this.callOllama(prompt, options);
        }

        if (provider === "openai") {
          try {
            return await this.callOpenAi(prompt, options);
          } catch (openAiErr: any) {
            // Preserve existing OpenAI -> Ollama failover only in auto mode
            if (
              mode === "auto" &&
              openAiErr?.message &&
              (openAiErr.message.includes("429") ||
                openAiErr.message.includes("quota") ||
                openAiErr.message.includes("insufficient_quota")) &&
              this.hasOllamaUrl()
            ) {
              return await this.callOllama(prompt, options);
            }
            throw openAiErr;
          }
        }

        if (provider === "gemini") {
          // Never silently fall back to Ollama or OpenAI when Gemini is selected
          return await this.callGemini(prompt, options);
        }
      } catch (err: any) {
        lastError = err;
        if (err instanceof NonRetryableAiError) {
          throw err;
        }
        if (err instanceof AppError && (err.statusCode === 503 || err.statusCode === 504)) {
          // Do not retry explicit unavailability or request timeouts
          if (err.errorType === "AiProviderUnavailable" || err.errorType === "AiTimeout") {
            throw err;
          }
        }
        if (attempt < this.MAX_RETRIES) {
          await new Promise((res) => setTimeout(res, 500 * Math.pow(2, attempt)));
        }
      }
    }

    if (lastError instanceof AppError) {
      throw new AppError(
        lastError.statusCode,
        lastError.errorType,
        this.sanitizeErrorMessage(lastError.message)
      );
    }

    throw new AppError(
      502,
      "AiServiceError",
      `AI completion failed after ${this.MAX_RETRIES + 1} attempts: ${this.sanitizeErrorMessage(
        lastError?.message || "Unknown error"
      )}`
    );
  }

  /**
   * OpenAI Chat Completions API
   */
  private static async callOpenAi(
    prompt: string,
    options: AiCompletionOptions
  ): Promise<AiCompletionResult> {
    const messages: Array<{ role: string; content: string }> = [];
    if (options.systemPrompt) {
      messages.push({ role: "system", content: options.systemPrompt });
    }
    if (options.messages && options.messages.length > 0) {
      for (const msg of options.messages) {
        messages.push({ role: msg.role, content: msg.content });
      }
    } else {
      messages.push({ role: "user", content: prompt });
    }

    const model = "gpt-4o-mini";
    const body: any = {
      model,
      messages,
      temperature: options.temperature ?? 0.3,
      max_tokens: options.maxTokens ?? 2000,
    };

    if (options.responseFormat === "json") {
      body.response_format = { type: "json_object" };
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? this.TIMEOUT_MS);

    try {
      const response = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${env.OPENAI_API_KEY}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errText = await response.text();
        throw new Error(`OpenAI HTTP ${response.status}: ${this.sanitizeErrorMessage(errText)}`);
      }

      const json: any = await response.json();
      const text = json.choices?.[0]?.message?.content?.trim() || "";
      const tokensUsed = json.usage?.total_tokens || Math.ceil(prompt.length / 4);

      return {
        text,
        model,
        tokensUsed,
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  /**
   * Google Gemini API using official @google/genai SDK
   */
  private static async callGemini(
    prompt: string,
    options: AiCompletionOptions
  ): Promise<AiCompletionResult> {
    const apiKey = env.GEMINI_API_KEY.trim();
    if (!apiKey) {
      throw new NonRetryableAiError(
        503,
        "AiProviderUnavailable",
        "Gemini API key is not configured. Set GEMINI_API_KEY in the backend environment."
      );
    }

    const model = this.getGeminiModel();
    const timeoutMs = options.timeoutMs ?? env.GEMINI_TIMEOUT_MS ?? 30000;
    const ai = new GoogleGenAI({ apiKey });

    const systemParts: string[] = [];
    if (options.systemPrompt && options.systemPrompt.trim().length > 0) {
      systemParts.push(options.systemPrompt.trim());
    }

    let contents: string | Content[];
    if (options.messages && options.messages.length > 0) {
      const mappedContents: Content[] = [];
      for (const msg of options.messages) {
        if (msg.role === "system") {
          if (msg.content.trim().length > 0) {
            systemParts.push(msg.content.trim());
          }
          continue;
        }
        mappedContents.push({
          role: msg.role === "assistant" ? "model" : "user",
          parts: [{ text: msg.content }],
        });
      }
      contents = mappedContents.length > 0 ? mappedContents : prompt;
    } else {
      contents = prompt;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    const config: GenerateContentConfig = {
      temperature: options.temperature ?? 0.3,
      maxOutputTokens: options.maxTokens ?? 2000,
      abortSignal: controller.signal,
    };

    if (systemParts.length > 0) {
      config.systemInstruction = systemParts.join("\n\n");
    }

    if (options.responseFormat === "json") {
      config.responseMimeType = "application/json";
    }

    try {
      const response = await ai.models.generateContent({
        model,
        contents,
        config,
      });

      const text = (response.text || "").trim();
      const tokensUsed =
        response.usageMetadata?.totalTokenCount || Math.ceil(prompt.length / 4);

      return {
        text,
        model,
        tokensUsed,
      };
    } catch (err: any) {
      if (controller.signal.aborted || err?.name === "AbortError") {
        throw new NonRetryableAiError(
          504,
          "AiTimeout",
          `Gemini request timed out after ${timeoutMs}ms.`
        );
      }

      const status =
        err instanceof ApiError
          ? err.status
          : typeof err?.status === "number"
          ? err.status
          : undefined;
      const sanitizedMsg = this.sanitizeErrorMessage(err?.message || String(err));
      const lowerMsg = sanitizedMsg.toLowerCase();

      // Invalid API key / authentication / permission errors (non-retryable)
      if (
        status === 401 ||
        status === 403 ||
        lowerMsg.includes("api key not valid") ||
        lowerMsg.includes("api_key_invalid") ||
        lowerMsg.includes("invalid api key") ||
        lowerMsg.includes("permission denied") ||
        lowerMsg.includes("permission_denied")
      ) {
        throw new NonRetryableAiError(
          502,
          "AiAuthenticationError",
          "Gemini API authentication failed. Please verify GEMINI_API_KEY configuration."
        );
      }

      // Unavailable / unsupported model (non-retryable)
      if (
        status === 404 ||
        lowerMsg.includes("not found") ||
        lowerMsg.includes("not supported for generatecontent") ||
        (status === 400 && lowerMsg.includes("model"))
      ) {
        throw new NonRetryableAiError(
          502,
          "AiModelUnavailable",
          `Configured Gemini model '${model}' is unavailable or not supported.`
        );
      }

      // Rate limit / quota exceeded (retryable at caller loop, surfaces clean 503 if exhausted)
      if (
        status === 429 ||
        lowerMsg.includes("resource_exhausted") ||
        lowerMsg.includes("quota") ||
        lowerMsg.includes("rate limit")
      ) {
        throw new AppError(
          503,
          "AiRateLimitExceeded",
          "Gemini API rate limit or quota exceeded. Please try again later."
        );
      }

      // Other client-side 4xx validation errors (non-retryable)
      if (status !== undefined && status >= 400 && status < 500) {
        throw new NonRetryableAiError(
          400,
          "AiBadRequest",
          `Gemini request rejected (HTTP ${status}): ${sanitizedMsg}`
        );
      }

      throw new Error(`Gemini error${status ? ` (HTTP ${status})` : ""}: ${sanitizedMsg}`);
    } finally {
      clearTimeout(timeout);
    }
  }

  /**
   * Local Ollama API (real LLM execution)
   */
  private static async callOllama(
    prompt: string,
    options: AiCompletionOptions
  ): Promise<AiCompletionResult> {
    const baseUrl = (env.OLLAMA_BASE_URL || "http://127.0.0.1:11434").replace(/\/+$/, "");
    const model = env.OLLAMA_MODEL || "qwen3:1.7b";
    const fullPrompt = options.systemPrompt
      ? `${options.systemPrompt}\n\n${prompt}`
      : prompt;

    const body: any = {
      model,
      prompt: fullPrompt,
      stream: false,
      options: {
        temperature: options.temperature ?? 0.2,
        num_predict: options.maxTokens ?? 2000,
      },
    };

    if (options.responseFormat === "json") {
      body.format = "json";
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? this.TIMEOUT_MS);

    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      const apiKey = env.OLLAMA_API_KEY?.trim();
      if (apiKey) {
        headers.Authorization = `Bearer ${apiKey}`;
      }

      let response: globalThis.Response;
      try {
        response = await fetch(`${baseUrl}/api/generate`, {
          method: "POST",
          headers,
          body: JSON.stringify(body),
          signal: controller.signal,
        });
      } catch (fetchErr: any) {
        if (fetchErr?.name === "AbortError") {
          throw new AppError(504, "AiTimeout", "Ollama completion request timed out.");
        }
        throw new AppError(
          503,
          "AiProviderUnavailable",
          `Ollama service is unreachable: ${this.sanitizeErrorMessage(fetchErr?.message || "Connection failed")}`
        );
      }

      if (!response.ok) {
        const errText = await response.text();
        throw new Error(`Ollama HTTP ${response.status}: ${this.sanitizeErrorMessage(errText)}`);
      }

      const json: any = await response.json();
      const text = json.response?.trim() || "";
      const tokensUsed = json.eval_count || Math.ceil(fullPrompt.length / 4);

      return {
        text,
        model,
        tokensUsed,
      };
    } finally {
      clearTimeout(timeout);
    }
  }
}

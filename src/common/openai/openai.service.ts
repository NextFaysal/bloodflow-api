import { Injectable, Logger } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"

/* ------------------------------------------------------------------ */
/*  OpenAI Service – shared wrapper for all OpenAI API calls          */
/*  Used by: AiUrgencyService (NLP scoring), SocialKitService (AI)    */
/* ------------------------------------------------------------------ */

export interface OpenAiChatMessage {
  role: "system" | "user" | "assistant"
  content: string
}

export interface OpenAiChatResponse {
  content: string
  model: string
  usage: {
    prompt_tokens: number
    completion_tokens: number
    total_tokens: number
  }
}

@Injectable()
export class OpenAiService {
  private readonly logger = new Logger(OpenAiService.name)

  private readonly enabled: boolean
  private readonly apiKey: string
  private readonly model: string
  private readonly maxTokens: number
  private readonly baseUrl = "https://api.openai.com/v1/chat/completions"

  constructor(private readonly configService: ConfigService) {
    this.enabled = this.configService.get<string>("OPENAI_ENABLED") === "true"
    this.apiKey = this.configService.get<string>("OPENAI_API_KEY") ?? ""
    this.model = this.configService.get<string>("OPENAI_MODEL") ?? "gpt-4o-mini"
    this.maxTokens = Math.min(
      Math.max(
        Number(this.configService.get<string>("OPENAI_MAX_TOKENS") ?? "500"),
        50,
      ),
      4000,
    )

    if (this.enabled) {
      this.logger.log(`OpenAI integration enabled (model: ${this.model})`)
    } else {
      this.logger.warn(
        "OpenAI integration is DISABLED. Set OPENAI_ENABLED=true to enable.",
      )
    }
  }

  /**
   * Send a chat completion request to OpenAI.
   * Returns the assistant's response content and usage metadata.
   */
  async chat(
    messages: OpenAiChatMessage[],
    options?: {
      model?: string
      maxTokens?: number
      temperature?: number
    },
  ): Promise<OpenAiChatResponse> {
    if (!this.enabled || !this.apiKey) {
      throw new Error(
        "OpenAI integration is not enabled or API key is missing.",
      )
    }

    const model = options?.model ?? this.model
    const maxTokens = options?.maxTokens ?? this.maxTokens
    const temperature = options?.temperature ?? 0.3

    const body = {
      model,
      messages,
      max_tokens: maxTokens,
      temperature,
    }

    const response = await fetch(this.baseUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify(body),
    })

    if (!response.ok) {
      const text = await response.text()
      this.logger.error(`OpenAI API request failed: ${response.status} ${text}`)
      throw new Error(`OpenAI API error: ${response.status}`)
    }

    const data = (await response.json()) as {
      choices: Array<{ message: { content: string } }>
      model: string
      usage: {
        prompt_tokens: number
        completion_tokens: number
        total_tokens: number
      }
    }

    return {
      content: data.choices[0]?.message?.content ?? "",
      model: data.model,
      usage: data.usage,
    }
  }

  /**
   * Send a chat request with a fallback.
   * If OpenAI is disabled or the request fails, returns the fallback value.
   */
  async chatWithFallback<T>(
    messages: OpenAiChatMessage[],
    fallback: T,
    parser: (content: string) => T,
    options?: {
      model?: string
      maxTokens?: number
      temperature?: number
    },
  ): Promise<T> {
    if (!this.enabled) {
      return fallback
    }

    try {
      const response = await this.chat(messages, options)
      return parser(response.content)
    } catch (error) {
      this.logger.warn(
        `OpenAI request failed, using fallback: ${
          error instanceof Error ? error.message : String(error)
        }`,
      )
      return fallback
    }
  }

  /**
   * Check if OpenAI is enabled and configured.
   */
  isEnabled(): boolean {
    return this.enabled && !!this.apiKey
  }

  /**
   * Get OpenAI health status.
   */
  async getHealth(): Promise<{
    enabled: boolean
    configured: boolean
    model: string
  }> {
    const configured = !!this.apiKey
    return {
      enabled: this.enabled,
      configured,
      model: this.model,
    }
  }
}

import { ForbiddenException, Injectable, Logger, NotFoundException } from "@nestjs/common"
import { BloodGroup, Prisma, UrgencyLevel, UserRole } from "@prisma/client"
import { PrismaService } from "../../common/prisma/prisma.service"
import { OpenAiService } from "../../common/openai/openai.service"
import { AuthUser } from "../auth/types/auth-user.type"
import { PreviewUrgencyDto } from "./dto/preview-urgency.dto"

type UrgencyInput = {
  blood: BloodGroup
  quantity: number
  dateTime: Date
  urgencyLevel: UrgencyLevel
  patientProblem?: string
  isRareGroup: boolean
}

type NlpAnalysisResult = {
  nlpScore: number
  nlpLevel: UrgencyLevel
  nlpReason: string
  keywords: string[]
  model: string
}

const MODEL_NAME_RULES = "rules-v1"
const MODEL_NAME_NLP = "openai-nlp"

@Injectable()
export class AiUrgencyService {
  private readonly logger = new Logger(AiUrgencyService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly openAiService: OpenAiService,
  ) {}

  async preview(dto: PreviewUrgencyDto, _actor: AuthUser) {
    const input: UrgencyInput = {
      blood: dto.blood,
      quantity: dto.quantity,
      dateTime: new Date(dto.dateTime),
      urgencyLevel: dto.urgencyLevel ?? UrgencyLevel.NORMAL,
      patientProblem: dto.patientProblem,
      isRareGroup: dto.isRareGroup ?? this.isRareBloodGroup(dto.blood),
    }

    // Step 1: Rules-based scoring (always runs)
    const rulesScore = this.calculateScore(input)
    const rulesLevel = this.levelFromScore(rulesScore)

    // Step 2: NLP-based scoring (if OpenAI enabled and patientProblem provided)
    const nlpResult = await this.runNlpAnalysis(input)

    // Step 3: Combine scores
    const finalScore = nlpResult
      ? this.combineScores(rulesScore, nlpResult.nlpScore)
      : rulesScore
    const derivedLevel = this.levelFromScore(finalScore)
    const finalLevel = this.maxUrgency(input.urgencyLevel, derivedLevel)

    return {
      score: finalScore,
      rulesScore,
      derivedLevel,
      finalLevel,
      reason: this.buildReason(input, finalScore, finalLevel, nlpResult),
      modelName: nlpResult
        ? `${MODEL_NAME_RULES}+${MODEL_NAME_NLP}`
        : MODEL_NAME_RULES,
      nlpAnalysis: nlpResult
        ? {
            score: nlpResult.nlpScore,
            level: nlpResult.nlpLevel,
            reason: nlpResult.nlpReason,
            keywords: nlpResult.keywords,
            model: nlpResult.model,
          }
        : null,
    }
  }

  async scoreAndPersist(requestId: string, actor: AuthUser) {
    const request = await this.prisma.bloodRequest.findUnique({
      where: { id: requestId },
      select: {
        id: true,
        blood: true,
        quantity: true,
        dateTime: true,
        urgencyLevel: true,
        patientProblem: true,
        isRareGroup: true,
        creatorId: true,
      },
    })

    if (!request) {
      throw new NotFoundException("Blood request not found.")
    }

    this.assertCanScore(actor, request.creatorId)

    const input: UrgencyInput = {
      blood: request.blood,
      quantity: request.quantity,
      dateTime: request.dateTime,
      urgencyLevel: request.urgencyLevel,
      patientProblem: request.patientProblem,
      isRareGroup: request.isRareGroup,
    }

    // Rules-based scoring
    const rulesScore = this.calculateScore(input)

    // NLP-based scoring
    const nlpResult = await this.runNlpAnalysis(input)

    // Combine
    const finalScore = nlpResult
      ? this.combineScores(rulesScore, nlpResult.nlpScore)
      : rulesScore
    const derivedLevel = this.levelFromScore(finalScore)
    const finalLevel = this.maxUrgency(request.urgencyLevel, derivedLevel)
    const reason = this.buildReason(input, finalScore, finalLevel, nlpResult)
    const modelName = nlpResult
      ? `${MODEL_NAME_RULES}+${MODEL_NAME_NLP}`
      : MODEL_NAME_RULES

    return this.prisma.$transaction(async (tx) => {
      const log = await tx.aiUrgencyLog.create({
        data: {
          requestId,
          inputData: {
            blood: input.blood,
            quantity: input.quantity,
            dateTime: input.dateTime.toISOString(),
            urgencyLevel: input.urgencyLevel,
            patientProblem: input.patientProblem ?? null,
            isRareGroup: input.isRareGroup,
            rulesScore,
            nlpScore: nlpResult?.nlpScore ?? null,
            nlpModel: nlpResult?.model ?? null,
          } as Prisma.InputJsonValue,
          urgencyScore: finalScore,
          modelName,
          reason,
        },
      })

      const updatedRequest = await tx.bloodRequest.update({
        where: { id: requestId },
        data: {
          urgencyScore: finalScore,
          urgencyLevel: finalLevel,
        },
        select: {
          id: true,
          urgencyLevel: true,
          urgencyScore: true,
        },
      })

      return {
        request: updatedRequest,
        log,
      }
    })
  }

  async listLogs(requestId: string, actor: AuthUser, page = 1, limit = 20) {
    const request = await this.prisma.bloodRequest.findUnique({
      where: { id: requestId },
      select: {
        id: true,
        creatorId: true,
      },
    })

    if (!request) {
      throw new NotFoundException("Blood request not found.")
    }

    this.assertCanScore(actor, request.creatorId)

    const skip = (page - 1) * limit

    const [data, total] = await Promise.all([
      this.prisma.aiUrgencyLog.findMany({
        where: { requestId },
        skip,
        take: limit,
        orderBy: { createdAt: "desc" },
      }),
      this.prisma.aiUrgencyLog.count({
        where: { requestId },
      }),
    ])

    return {
      data,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    }
  }

  /* ---------- NLP Analysis via OpenAI ---------- */

  private async runNlpAnalysis(
    input: UrgencyInput,
  ): Promise<NlpAnalysisResult | null> {
    if (!this.openAiService.isEnabled() || !input.patientProblem) {
      return null
    }

    const systemPrompt = `You are a medical urgency analyzer for a blood donation platform in Bangladesh.
Given a patient's medical problem description, analyze the urgency of needing blood.
Return a JSON object with exactly these fields:
- "score": a number between 0 and 1 (0 = not urgent, 1 = critically urgent)
- "level": one of "NORMAL", "URGENT", or "CRITICAL"
- "reason": a brief explanation of the urgency assessment (max 100 words)
- "keywords": an array of medical keywords found that influenced the score

Scoring guidelines:
- Normal routine procedures: 0.0-0.4
- Urgent but stable: 0.4-0.7
- Critical/emergency/life-threatening: 0.7-1.0

Consider: surgical emergencies, hemorrhage, trauma, ICU admissions, childbirth complications,
blood disorders (thalassemia, hemophilia), cancer treatments, organ transplants.

Always respond with valid JSON only, no markdown.`

    const userPrompt = `Patient problem: "${input.patientProblem}"
Blood group needed: ${input.blood}
Quantity needed: ${input.quantity} bags
Time sensitivity: ${input.urgencyLevel}
Rare blood group: ${input.isRareGroup}

Analyze the urgency and return the JSON.`

    const fallback: NlpAnalysisResult = {
      nlpScore: 0,
      nlpLevel: UrgencyLevel.NORMAL,
      nlpReason: "NLP analysis unavailable",
      keywords: [],
      model: "none",
    }

    try {
      const result =
        await this.openAiService.chatWithFallback<NlpAnalysisResult>(
          [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt },
          ],
          fallback,
          (content) => {
            // Strip markdown code fences if present
            const cleaned = content
              .replace(/```json\n?/g, "")
              .replace(/```\n?/g, "")
              .trim()

            const parsed = JSON.parse(cleaned) as Record<string, unknown>

            return {
              nlpScore: Math.max(0, Math.min(1, Number(parsed["score"] ?? 0))),
              nlpLevel: this.validateUrgencyLevel(parsed["level"]),
              nlpReason: String(parsed["reason"] ?? "NLP analysis completed"),
              keywords: Array.isArray(parsed["keywords"]) ? (parsed["keywords"] as string[]) : [],
              model: MODEL_NAME_NLP,
            }
          },
          { maxTokens: 300, temperature: 0.2 },
        )

      if (result !== fallback) {
        this.logger.log(
          `NLP analysis: score=${result.nlpScore}, level=${result.nlpLevel}, keywords=${result.keywords.join(",")}`,
        )
      }

      return result === fallback ? null : result
    } catch (error) {
      this.logger.warn(
        `NLP analysis failed: ${error instanceof Error ? error.message : String(error)}`,
      )
      return null
    }
  }

  /* ---------- Score Combination ---------- */

  private combineScores(rulesScore: number, nlpScore: number): number {
    // Weighted combination: rules-based gets 60%, NLP gets 40%
    // This ensures the deterministic rules always have primary influence
    const combined = rulesScore * 0.6 + nlpScore * 0.4
    return Math.max(0, Math.min(1, Number(combined.toFixed(3))))
  }

  /* ---------- Existing Rules-Based Scoring ---------- */

  private assertCanScore(actor: AuthUser, creatorId: string) {
    if (actor.sub === creatorId || this.isAdmin(actor.role)) {
      return
    }

    throw new ForbiddenException(
      "You can score urgency only for your own request or as an admin.",
    )
  }

  private isAdmin(role: UserRole): boolean {
    return (
      role === UserRole.SUPER_ADMIN ||
      role === UserRole.ADMIN_SYSTEM ||
      role === UserRole.ADMIN_BF
    )
  }

  private calculateScore(input: UrgencyInput): number {
    let score = 0

    score += this.urgencyBaseScore(input.urgencyLevel)
    score += this.quantityFactor(input.quantity)
    score += this.timeFactor(input.dateTime)

    if (input.isRareGroup) {
      score += 0.15
    }

    if (this.hasCriticalKeywords(input.patientProblem)) {
      score += 0.1
    }

    return Math.max(0, Math.min(1, Number(score.toFixed(3))))
  }

  private urgencyBaseScore(level: UrgencyLevel): number {
    if (level === UrgencyLevel.CRITICAL) {
      return 0.8
    }
    if (level === UrgencyLevel.URGENT) {
      return 0.6
    }
    return 0.35
  }

  private quantityFactor(quantity: number): number {
    return Math.min(quantity / 4, 1) * 0.1
  }

  private timeFactor(dateTime: Date): number {
    const diffMs = dateTime.getTime() - Date.now()
    const hours = diffMs / (1000 * 60 * 60)

    if (hours <= 2) return 0.2
    if (hours <= 6) return 0.15
    if (hours <= 12) return 0.1
    if (hours <= 24) return 0.05

    return 0
  }

  private hasCriticalKeywords(problem?: string): boolean {
    if (!problem) {
      return false
    }

    return /(accident|surgery|operation|hemorrhage|bleeding|icu|emergency|critical|trauma|delivery|newborn)/i.test(
      problem,
    )
  }

  private levelFromScore(score: number): UrgencyLevel {
    if (score >= 0.8) {
      return UrgencyLevel.CRITICAL
    }
    if (score >= 0.6) {
      return UrgencyLevel.URGENT
    }
    return UrgencyLevel.NORMAL
  }

  private maxUrgency(a: UrgencyLevel, b: UrgencyLevel): UrgencyLevel {
    const rank = {
      [UrgencyLevel.NORMAL]: 1,
      [UrgencyLevel.URGENT]: 2,
      [UrgencyLevel.CRITICAL]: 3,
    }

    return rank[a] >= rank[b] ? a : b
  }

  private isRareBloodGroup(group: BloodGroup): boolean {
    return (
      group === BloodGroup.AB_NEG ||
      group === BloodGroup.O_NEG ||
      group === BloodGroup.B_NEG
    )
  }

  private validateUrgencyLevel(value: unknown): UrgencyLevel {
    if (
      value === UrgencyLevel.NORMAL ||
      value === UrgencyLevel.URGENT ||
      value === UrgencyLevel.CRITICAL
    ) {
      return value
    }
    return UrgencyLevel.NORMAL
  }

  private buildReason(
    input: UrgencyInput,
    score: number,
    finalLevel: UrgencyLevel,
    nlpResult?: NlpAnalysisResult | null,
  ): string {
    const components: string[] = []

    components.push(`base:${input.urgencyLevel}`)
    components.push(`quantity:${input.quantity}`)
    components.push(`score:${score}`)
    components.push(`final:${finalLevel}`)

    if (input.isRareGroup) {
      components.push("rare-group")
    }

    if (this.hasCriticalKeywords(input.patientProblem)) {
      components.push("critical-keywords")
    }

    if (nlpResult) {
      components.push(`nlp:${nlpResult.nlpScore}`)
      components.push(`nlp-level:${nlpResult.nlpLevel}`)
      if (nlpResult.keywords.length > 0) {
        components.push(`nlp-keywords:${nlpResult.keywords.join(",")}`)
      }
    }

    return components.join(" | ")
  }
}

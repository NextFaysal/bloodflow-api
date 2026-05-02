import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { Prisma, SocialKitStatus, UserRole } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { OpenAiService } from '../../common/openai/openai.service';
import { AuthUser } from '../auth/types/auth-user.type';
import { CreateSocialKitDto } from './dto/create-social-kit.dto';
import { UpdateSocialKitDto } from './dto/update-social-kit.dto';

type ListSocialKitOptions = {
  mine: boolean;
  requestId?: string;
  status?: SocialKitStatus;
  page: number;
  limit: number;
};

type AiGeneratedContent = {
  caption: string;
  hashtags: string[];
};

const socialKitInclude = {
  creator: {
    select: {
      id: true,
      slug: true,
      role: true,
      profile: {
        select: {
          name: true,
          profileImage: true,
          division: true,
          district: true,
        },
      },
    },
  },
  request: {
    select: {
      id: true,
      slug: true,
      title: true,
      blood: true,
      hospitalName: true,
      status: true,
      creatorId: true,
      creator: {
        select: {
          id: true,
          slug: true,
          profile: {
            select: {
              name: true,
            },
          },
        },
      },
    },
  },
} satisfies Prisma.SocialMediaKitInclude;

@Injectable()
export class SocialKitService {
  private readonly logger = new Logger(SocialKitService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly openAiService: OpenAiService,
  ) {}

  async create(actor: AuthUser, dto: CreateSocialKitDto) {
    const requestId = dto.requestId?.trim();
    const request = requestId
      ? await this.resolveRequestForKitCreation(requestId, actor)
      : null;

    // Try AI generation first, fall back to template-based
    const aiContent = await this.generateAiContent(dto, request);

    const caption = aiContent?.caption ?? this.buildCaption(dto.caption, request);
    const hashtags = aiContent?.hashtags ?? this.buildHashtags(dto.hashtags, request?.blood);

    return this.prisma.socialMediaKit.create({
      data: {
        requestId: request?.id,
        creatorId: actor.sub,
        caption,
        hashtags,
        graphicUrl: dto.graphicUrl?.trim(),
        storyUrl: dto.storyUrl?.trim(),
        status: SocialKitStatus.GENERATED,
      },
      include: socialKitInclude,
    });
  }

  /**
   * Generate AI content for a social media kit.
   * Uses OpenAI to create compelling captions and relevant hashtags.
   */
  async generateAiContent(
    dto: CreateSocialKitDto,
    request: {
      blood: string;
      title: string;
      hospitalName: string;
    } | null,
  ): Promise<AiGeneratedContent | null> {
    if (!this.openAiService.isEnabled()) {
      return null;
    }

    const contextParts: string[] = [];
    if (request) {
      contextParts.push(`Blood group needed: ${request.blood}`);
      contextParts.push(`Request title: ${request.title}`);
      contextParts.push(`Hospital: ${request.hospitalName}`);
    }
    if (dto.caption?.trim()) {
      contextParts.push(`User's draft caption: ${dto.caption.trim()}`);
    }

    const systemPrompt = `You are a social media content creator for "BloodFlow", a blood donation platform in Bangladesh.
Generate compelling social media content to encourage blood donation.

Rules:
- Write in a mix of English and Bengali (Banglish) that resonates with Bangladeshi youth
- Caption should be emotional, urgent but hopeful, max 280 characters
- Include 5-8 relevant hashtags
- Include #BloodFlow and #DonateBlood always
- If a blood group is mentioned, include it as a hashtag (e.g., #A_Positive, #O_Negative)
- Keep the tone compassionate and community-oriented

Return a JSON object with:
- "caption": the generated caption text
- "hashtags": array of hashtag strings (with # prefix)

Always respond with valid JSON only, no markdown.`;

    const userPrompt = contextParts.length > 0
      ? `Generate social media content for this blood donation request:\n${contextParts.join('\n')}`
      : 'Generate a general blood donation awareness social media post.';

    try {
      const result = await this.openAiService.chatWithFallback<AiGeneratedContent>(
        [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        null as unknown as AiGeneratedContent,
        (content) => {
          const cleaned = content
            .replace(/```json\n?/g, '')
            .replace(/```\n?/g, '')
            .trim();

          const parsed = JSON.parse(cleaned) as Record<string, unknown>;

          return {
            caption: String(parsed['caption'] ?? ''),
            hashtags: Array.isArray(parsed['hashtags'])
              ? (parsed['hashtags'] as string[])
              : [],
          };
        },
        { maxTokens: 300, temperature: 0.7 },
      );

      if (result && result.caption) {
        this.logger.log('AI-generated social media content successfully');
        return result;
      }

      return null;
    } catch (error) {
      this.logger.warn(
        `AI content generation failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }

  async list(actor: AuthUser, options: ListSocialKitOptions) {
    const skip = (options.page - 1) * options.limit;

    const where: Prisma.SocialMediaKitWhereInput = {
      requestId: options.requestId,
      status: options.status,
    };

    if (!this.isAdmin(actor.role) || options.mine) {
      where.creatorId = actor.sub;
    }

    const [data, total] = await Promise.all([
      this.prisma.socialMediaKit.findMany({
        where,
        skip,
        take: options.limit,
        orderBy: [{ createdAt: 'desc' }],
        include: socialKitInclude,
      }),
      this.prisma.socialMediaKit.count({ where }),
    ]);

    return {
      data,
      meta: {
        total,
        page: options.page,
        limit: options.limit,
        totalPages: Math.ceil(total / options.limit),
      },
    };
  }

  async getById(id: string, actor: AuthUser) {
    const kit = await this.prisma.socialMediaKit.findUnique({
      where: { id },
      include: socialKitInclude,
    });

    if (!kit) {
      throw new BadRequestException('Social kit not found.');
    }

    if (!this.canViewKit(actor, kit)) {
      throw new ForbiddenException('You do not have access to this social kit.');
    }

    return kit;
  }

  async update(id: string, actor: AuthUser, dto: UpdateSocialKitDto) {
    const existing = await this.prisma.socialMediaKit.findUnique({
      where: { id },
      include: socialKitInclude,
    });

    if (!existing) {
      throw new BadRequestException('Social kit not found.');
    }

    this.assertCanManageKit(actor, existing);

    if (existing.status === SocialKitStatus.SHARED) {
      throw new BadRequestException('Shared social kit can no longer be updated.');
    }

    const nextHashtags =
      dto.hashtags !== undefined
        ? this.buildHashtags(dto.hashtags, existing.request?.blood)
        : undefined;

    const updated = await this.prisma.socialMediaKit.update({
      where: { id },
      data: {
        caption: dto.caption?.trim(),
        hashtags: nextHashtags,
        graphicUrl: dto.graphicUrl?.trim(),
        storyUrl: dto.storyUrl?.trim(),
      },
      include: socialKitInclude,
    });

    return updated;
  }

  async markShared(id: string, actor: AuthUser) {
    const existing = await this.prisma.socialMediaKit.findUnique({
      where: { id },
      include: socialKitInclude,
    });

    if (!existing) {
      throw new BadRequestException('Social kit not found.');
    }

    this.assertCanManageKit(actor, existing);

    if (existing.status === SocialKitStatus.SHARED) {
      return existing;
    }

    return this.prisma.socialMediaKit.update({
      where: { id },
      data: {
        status: SocialKitStatus.SHARED,
      },
      include: socialKitInclude,
    });
  }

  async remove(id: string, actor: AuthUser) {
    const existing = await this.prisma.socialMediaKit.findUnique({
      where: { id },
      include: socialKitInclude,
    });

    if (!existing) {
      throw new BadRequestException('Social kit not found.');
    }

    this.assertCanManageKit(actor, existing);

    await this.prisma.socialMediaKit.delete({
      where: { id },
    });

    return { id, deleted: true };
  }

  private async resolveRequestForKitCreation(requestId: string, actor: AuthUser) {
    const request = await this.prisma.bloodRequest.findUnique({
      where: { id: requestId },
      select: {
        id: true,
        blood: true,
        title: true,
        hospitalName: true,
        creatorId: true,
      },
    });

    if (!request) {
      throw new BadRequestException('Blood request not found.');
    }

    if (request.creatorId !== actor.sub && !this.isAdmin(actor.role)) {
      throw new ForbiddenException(
        'You can generate social kit only for your own request unless you are an admin.',
      );
    }

    return request;
  }

  private buildCaption(caption: string | undefined, request: {
    blood: string;
    title: string;
    hospitalName: string;
  } | null): string {
    const custom = caption?.trim();
    if (custom && custom.length > 0) {
      return custom;
    }

    if (request) {
      return `I just helped with a ${request.blood} blood request at ${request.hospitalName}. Keep donating and save lives.`;
    }

    return 'I donated blood today. You can do it too and save a life.';
  }

  private buildHashtags(
    hashtags: string[] | undefined,
    bloodGroup?: string,
  ): string[] {
    const fromInput = hashtags
      ?.map((tag) => tag.trim())
      .filter((tag) => tag.length > 0);

    if (fromInput && fromInput.length > 0) {
      return Array.from(new Set(fromInput));
    }

    const generated = ['#BloodFlow', '#DonateBlood', '#SaveLife'];
    if (bloodGroup) {
      generated.push(`#${bloodGroup}`);
    }

    return generated;
  }

  private canViewKit(
    actor: AuthUser,
    kit: Prisma.SocialMediaKitGetPayload<{ include: typeof socialKitInclude }>,
  ): boolean {
    if (this.isAdmin(actor.role)) {
      return true;
    }

    if (kit.creatorId === actor.sub) {
      return true;
    }

    return kit.request?.creatorId === actor.sub;
  }

  private assertCanManageKit(
    actor: AuthUser,
    kit: Prisma.SocialMediaKitGetPayload<{ include: typeof socialKitInclude }>,
  ): void {
    if (this.isAdmin(actor.role) || kit.creatorId === actor.sub) {
      return;
    }

    throw new ForbiddenException(
      'You can modify only your own social kit unless you are an admin.',
    );
  }

  private isAdmin(role: UserRole): boolean {
    return (
      role === UserRole.SUPER_ADMIN ||
      role === UserRole.ADMIN_SYSTEM ||
      role === UserRole.ADMIN_BF
    );
  }
}

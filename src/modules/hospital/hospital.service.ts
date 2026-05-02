import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { BloodRequestStatus, Hospital, Prisma, UserRole } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthUser } from '../auth/types/auth-user.type';
import { CreateHospitalDto, UpdateHospitalDto } from './dto/hospital.dto';

const BANGLA_TO_LATIN_MAP: Record<string, string> = {
  '\u0985': 'o',
  '\u0986': 'a',
  '\u0987': 'i',
  '\u0988': 'i',
  '\u0989': 'u',
  '\u098A': 'u',
  '\u098B': 'ri',
  '\u098F': 'e',
  '\u0990': 'oi',
  '\u0993': 'o',
  '\u0994': 'ou',
  '\u0995': 'k',
  '\u0996': 'kh',
  '\u0997': 'g',
  '\u0998': 'gh',
  '\u0999': 'ng',
  '\u099A': 'c',
  '\u099B': 'ch',
  '\u099C': 'j',
  '\u099D': 'jh',
  '\u099E': 'n',
  '\u099F': 't',
  '\u09A0': 'th',
  '\u09A1': 'd',
  '\u09A2': 'dh',
  '\u09A3': 'n',
  '\u09A4': 't',
  '\u09A5': 'th',
  '\u09A6': 'd',
  '\u09A7': 'dh',
  '\u09A8': 'n',
  '\u09AA': 'p',
  '\u09AB': 'f',
  '\u09AC': 'b',
  '\u09AD': 'bh',
  '\u09AE': 'm',
  '\u09AF': 'y',
  '\u09B0': 'r',
  '\u09B2': 'l',
  '\u09B6': 'sh',
  '\u09B7': 'sh',
  '\u09B8': 's',
  '\u09B9': 'h',
  '\u09DC': 'r',
  '\u09DD': 'rh',
  '\u09DF': 'y',
  '\u0982': 'ng',
  '\u0983': 'h',
  '\u0981': 'n',
  '\u09BE': 'a',
  '\u09BF': 'i',
  '\u09C0': 'i',
  '\u09C1': 'u',
  '\u09C2': 'u',
  '\u09C3': 'ri',
  '\u09C7': 'e',
  '\u09C8': 'oi',
  '\u09CB': 'o',
  '\u09CC': 'ou',
  '\u09CD': '',
  '\u09E6': '0',
  '\u09E7': '1',
  '\u09E8': '2',
  '\u09E9': '3',
  '\u09EA': '4',
  '\u09EB': '5',
  '\u09EC': '6',
  '\u09ED': '7',
  '\u09EE': '8',
  '\u09EF': '9',
};
const TOKEN_CANONICAL_MAP: Record<string, string> = {
  city: 'city',
  siti: 'city',
  sity: 'city',
  medical: 'medical',
  medikel: 'medical',
  hospital: 'hospital',
  haspatal: 'hospital',
  hospitol: 'hospital',
  clinic: 'clinic',
  klinik: 'clinic',
  general: 'general',
  jeneral: 'general',
  diagnostic: 'diagnostic',
  dayagnostic: 'diagnostic',
  nursing: 'nursing',
  narsing: 'nursing',
  college: 'college',
  kolej: 'college',
  blood: 'blood',
  blad: 'blood',
};

type HospitalWithActivity = Hospital & {
  requestCount: number;
  donationCount: number;
  donatedUnits: number;
};

@Injectable()
export class HospitalService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateHospitalDto, actor: AuthUser) {
    const isAdmin = this.isAdmin(actor);

    try {
      return await this.prisma.hospital.create({
        data: {
          name: dto.name,
          slug: dto.slug,
          division: dto.division,
          district: dto.district,
          thana: dto.thana,
          address: dto.address,
          contact: dto.contact,
          latitude: dto.latitude,
          longitude: dto.longitude,
          isVerified: isAdmin ? dto.isVerified : false,
          verifiedBy: isAdmin && dto.isVerified ? actor.sub : undefined,
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new BadRequestException('Hospital with this slug already exists.');
      }
      throw error;
    }
  }

  async list(
    division?: string,
    district?: string,
    search?: string,
    page = 1,
    limit = 20,
  ) {
    const skip = (page - 1) * limit;

    const normalizedSearch = search?.trim();

    if (!normalizedSearch) {
      return this.listWithoutSearch(division, district, skip, limit, page);
    }

    const where: Prisma.HospitalWhereInput = {
      division,
      district,
      ...(normalizedSearch
        ? {
            OR: [
              { name: { contains: normalizedSearch, mode: 'insensitive' } },
              { address: { contains: normalizedSearch, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [hospitals, total] = await Promise.all([
      this.prisma.hospital.findMany({
        where,
        skip,
        take: limit,
        orderBy: { name: 'asc' },
      }),
      this.prisma.hospital.count({ where }),
    ]);

    if (total > 0) {
      return {
        data: await this.attachActivityStats(hospitals),
        meta: {
          total,
          page,
          limit,
          totalPages: Math.ceil(total / limit),
        },
      };
    }

    return this.listWithCrossLanguageFallback(
      division,
      district,
      normalizedSearch,
      skip,
      limit,
      page,
    );
  }

  async findById(id: string) {
    const hospital = await this.prisma.hospital.findUnique({
      where: { id },
    });

    if (!hospital) {
      throw new NotFoundException('Hospital not found.');
    }

    const [hospitalWithStats] = await this.attachActivityStats([hospital]);

    const [
      activeRequestCount,
      pendingRequestCount,
      fulfilledRequestCount,
      lastDonation,
      lastRequest,
      recentRequests,
      recentDonations,
    ] = await Promise.all([
      this.prisma.bloodRequest.count({
        where: { hospitalId: id, status: 'ACTIVE' },
      }),
      this.prisma.bloodRequest.count({
        where: { hospitalId: id, status: 'PENDING' },
      }),
      this.prisma.bloodRequest.count({
        where: { hospitalId: id, status: 'FULFILLED' },
      }),
      this.prisma.donationHistory.findFirst({
        where: {
          request: {
            hospitalId: id,
          },
        },
        orderBy: { donatedAt: 'desc' },
        select: { donatedAt: true },
      }),
      this.prisma.bloodRequest.findFirst({
        where: { hospitalId: id },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
      }),
      this.getRecentRequestsForHospital(id),
      this.getRecentDonationsForHospital(id),
    ]);

    return {
      ...hospitalWithStats,
      activeRequestCount,
      pendingRequestCount,
      fulfilledRequestCount,
      lastDonationAt: lastDonation?.donatedAt ?? null,
      lastRequestAt: lastRequest?.createdAt ?? null,
      recentRequests,
      recentDonations,
    };
  }

  async update(id: string, dto: UpdateHospitalDto, actor: AuthUser) {
    this.assertAdmin(actor);
    await this.findById(id);

    try {
      return await this.prisma.hospital.update({
        where: { id },
        data: {
          slug: dto.slug,
          name: dto.name,
          division: dto.division,
          district: dto.district,
          thana: dto.thana,
          address: dto.address,
          contact: dto.contact,
          latitude: dto.latitude,
          longitude: dto.longitude,
          isVerified: dto.isVerified,
          verifiedBy: dto.isVerified ? actor.sub : undefined,
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new BadRequestException('Hospital with this slug already exists.');
      }
      throw error;
    }
  }

  async remove(id: string, actor: AuthUser) {
    this.assertAdmin(actor);
    const hospital = await this.findById(id);

    const linkedRequestCount = await this.prisma.bloodRequest.count({
      where: { hospitalId: id },
    });

    if (linkedRequestCount > 0 && hospital.isVerified) {
      throw new BadRequestException(
        'Cannot delete verified hospital linked to blood requests.',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      if (linkedRequestCount > 0) {
        await tx.bloodRequest.updateMany({
          where: {
            hospitalId: id,
            status: BloodRequestStatus.PENDING,
          },
          data: {
            hospitalId: null,
          },
        });
      }

      const remainingLinkedRequestCount = await tx.bloodRequest.count({
        where: { hospitalId: id },
      });

      if (remainingLinkedRequestCount > 0) {
        throw new BadRequestException(
          'Cannot delete hospital linked to published or historical blood requests.',
        );
      }

      await tx.hospital.delete({ where: { id } });
    });

    return { id, deleted: true, detachedRequestCount: linkedRequestCount };
  }

  private async listWithoutSearch(
    division: string | undefined,
    district: string | undefined,
    skip: number,
    limit: number,
    page: number,
  ) {
    const where: Prisma.HospitalWhereInput = {
      division,
      district,
    };

    const [hospitals, total] = await Promise.all([
      this.prisma.hospital.findMany({
        where,
        skip,
        take: limit,
        orderBy: { name: 'asc' },
      }),
      this.prisma.hospital.count({ where }),
    ]);

    return {
      data: await this.attachActivityStats(hospitals),
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  private async listWithCrossLanguageFallback(
    division: string | undefined,
    district: string | undefined,
    search: string,
    skip: number,
    limit: number,
    page: number,
  ) {
    const fallbackTake = Math.min(Math.max(400, page * limit * 3), 2000);

    const scopedHospitals = await this.prisma.hospital.findMany({
      where: {
        division,
        district,
      },
      orderBy: { name: 'asc' },
      take: fallbackTake,
    });

    const scored = scopedHospitals
      .map((hospital) => ({
        hospital,
        score: this.calculateSearchScore(hospital, search),
      }))
      .filter((item) => item.score > 0)
      .sort(
        (left, right) =>
          right.score - left.score ||
          left.hospital.name.localeCompare(right.hospital.name),
      );

    const total = scored.length;
    const hospitals = scored.slice(skip, skip + limit).map((item) => item.hospital);

    return {
      data: await this.attachActivityStats(hospitals),
      meta: {
        total,
        page,
        limit,
        totalPages: total > 0 ? Math.ceil(total / limit) : 0,
      },
    };
  }

  private calculateSearchScore(hospital: Hospital, search: string): number {
    const query = this.buildSearchVector(search);
    if (query.tokens.size === 0) {
      return 0;
    }

    const haystack = this.buildSearchVector(
      `${hospital.name} ${hospital.address} ${hospital.division} ${hospital.district} ${hospital.thana ?? ''} ${hospital.slug}`,
    );

    let score = 0;
    if (haystack.raw.includes(query.raw)) {
      score += 120;
    }
    if (query.latin.length >= 2 && haystack.latin.includes(query.latin)) {
      score += 100;
    }

    let matchedTokenCount = 0;
    for (const token of query.tokens) {
      if (haystack.tokens.has(token)) {
        matchedTokenCount += 1;
      }
    }

    score += matchedTokenCount * 14;

    const minimumTokenMatch =
      query.tokens.size <= 2 ? 1 : Math.ceil(query.tokens.size * 0.6);
    const passesTokenMatch = matchedTokenCount >= minimumTokenMatch;
    const passesContains =
      haystack.raw.includes(query.raw) ||
      (query.latin.length >= 2 && haystack.latin.includes(query.latin));

    if (!passesContains && !passesTokenMatch) {
      return 0;
    }

    if (haystack.raw.startsWith(query.raw)) {
      score += 20;
    }
    if (query.latin.length >= 2 && haystack.latin.startsWith(query.latin)) {
      score += 15;
    }

    return score;
  }

  private async attachActivityStats(hospitals: Hospital[]): Promise<HospitalWithActivity[]> {
    if (hospitals.length === 0) {
      return [];
    }

    return Promise.all(
      hospitals.map(async (hospital) => {
        const [requestCount, donationCount, donatedUnitsAggregate] =
          await Promise.all([
            this.prisma.bloodRequest.count({
              where: { hospitalId: hospital.id },
            }),
            this.prisma.donationHistory.count({
              where: {
                request: {
                  hospitalId: hospital.id,
                },
              },
            }),
            this.prisma.donationHistory.aggregate({
              where: {
                request: {
                  hospitalId: hospital.id,
                },
              },
              _sum: {
                units: true,
              },
            }),
          ]);

        return {
          ...hospital,
          requestCount,
          donationCount,
          donatedUnits: donatedUnitsAggregate._sum.units ?? 0,
        };
      }),
    );
  }

  private getRecentRequestsForHospital(hospitalId: string) {
    return this.prisma.bloodRequest.findMany({
      where: { hospitalId },
      orderBy: { createdAt: 'desc' },
      take: 10,
      select: {
        id: true,
        slug: true,
        title: true,
        blood: true,
        quantity: true,
        name: true,
        contact: true,
        hospitalName: true,
        patientProblem: true,
        dateTime: true,
        urgencyLevel: true,
        status: true,
        createdAt: true,
        _count: {
          select: {
            donors: true,
            donationHistory: true,
          },
        },
      },
    });
  }

  private getRecentDonationsForHospital(hospitalId: string) {
    return this.prisma.donationHistory.findMany({
      where: {
        request: {
          hospitalId,
        },
      },
      orderBy: { donatedAt: 'desc' },
      take: 10,
      select: {
        id: true,
        bloodGroup: true,
        units: true,
        donatedAt: true,
        locationName: true,
        notes: true,
        donor: {
          select: {
            id: true,
            slug: true,
            number: true,
            profile: {
              select: {
                name: true,
                profileImage: true,
              },
            },
          },
        },
        confirmedBy: {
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
        request: {
          select: {
            id: true,
            title: true,
            blood: true,
            status: true,
            dateTime: true,
          },
        },
      },
    });
  }

  private buildSearchVector(value: string): {
    raw: string;
    latin: string;
    tokens: Set<string>;
  } {
    const raw = this.normalizeText(value);
    const latin = this.normalizeText(this.transliterateBanglaToLatin(value));
    const tokens = new Set<string>();

    for (const token of this.tokenize(raw)) {
      const canonical = this.canonicalizeToken(token);
      if (canonical) {
        tokens.add(canonical);
      }
    }

    for (const token of this.tokenize(latin)) {
      const canonical = this.canonicalizeToken(token);
      if (canonical) {
        tokens.add(canonical);
      }
    }

    return {
      raw,
      latin,
      tokens,
    };
  }

  private normalizeText(value: string): string {
    return value
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private tokenize(value: string): string[] {
    return value
      .split(' ')
      .map((item) => item.trim())
      .filter((item) => item.length >= 2);
  }

  private canonicalizeToken(token: string): string {
    return TOKEN_CANONICAL_MAP[token] ?? token;
  }

  private transliterateBanglaToLatin(value: string): string {
    let output = '';
    for (const ch of value) {
      output += BANGLA_TO_LATIN_MAP[ch] ?? ch;
    }
    return output;
  }

  private isAdmin(actor: AuthUser) {
    const adminRoles: UserRole[] = [
      UserRole.SUPER_ADMIN,
      UserRole.ADMIN_SYSTEM,
      UserRole.ADMIN_BF,
    ];

    return adminRoles.includes(actor.role);
  }

  private assertAdmin(actor: AuthUser) {
    if (!this.isAdmin(actor)) {
      throw new ForbiddenException('Only admins can manage hospitals.');
    }
  }
}



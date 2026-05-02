import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  BadgeLevel,
  BloodGroup,
  Gender,
  PrismaClient,
  UserRole,
} from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { Pool } from 'pg';
import { buildUserSlug } from '../modules/auth/auth.utils';

function getRequiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is required.`);
  }
  return value;
}

async function main(): Promise<void> {
  const databaseUrl = getRequiredEnv('DATABASE_URL');
  const email = getRequiredEnv('BOOTSTRAP_ADMIN_EMAIL');
  const number = getRequiredEnv('BOOTSTRAP_ADMIN_NUMBER');
  const password = getRequiredEnv('BOOTSTRAP_ADMIN_PASSWORD');
  const name = process.env.BOOTSTRAP_ADMIN_NAME ?? 'BloodFlow Admin';
  const division = process.env.BOOTSTRAP_ADMIN_DIVISION ?? 'Dhaka';
  const district = process.env.BOOTSTRAP_ADMIN_DISTRICT ?? 'Dhaka';

  const pool = new Pool({ connectionString: databaseUrl });
  const prisma = new PrismaClient({
    adapter: new PrismaPg(pool),
  });

  try {
    const passwordHash = await bcrypt.hash(password, 12);

    const existing = await prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });

    const admin = existing
      ? await prisma.user.update({
          where: { id: existing.id },
          data: {
            number,
            role: UserRole.SUPER_ADMIN,
            passwordHash,
            isActive: true,
            isBanned: false,
          },
        })
      : await prisma.user.create({
          data: {
            slug: buildUserSlug(name),
            email,
            number,
            passwordHash,
            role: UserRole.SUPER_ADMIN,
            blood: BloodGroup.O_POS,
          },
        });

    await prisma.userProfile.upsert({
      where: { userId: admin.id },
      create: {
        userId: admin.id,
        name,
        gender: Gender.OTHER,
        dob: new Date('1990-01-01'),
        division,
        district,
        badgeLevel: BadgeLevel.NONE,
      },
      update: {
        name,
        division,
        district,
      },
    });

    await prisma.rewardAccount.upsert({
      where: { userId: admin.id },
      create: {
        userId: admin.id,
        totalPoints: 0,
        badgeLevel: BadgeLevel.NONE,
      },
      update: {},
    });

    console.log(
      `Super admin ready: ${admin.email} (${admin.id}) with role ${admin.role}.`,
    );
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'Unknown error';
  console.error(`Admin seed failed: ${message}`);
  process.exit(1);
});

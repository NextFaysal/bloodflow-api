import { BadgeLevel } from '@prisma/client';

const USER_SLUG_SANITIZE_REGEX = /[^a-z0-9]+/g;

function randomSuffix(size: number): string {
  return Math.random().toString(36).slice(2, 2 + size);
}

export function buildUserSlug(name: string): string {
  const base = name
    .toLowerCase()
    .trim()
    .replace(USER_SLUG_SANITIZE_REGEX, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30);

  const normalized = base.length > 0 ? base : 'user';
  return `${normalized}-${randomSuffix(6)}`;
}

export function badgeLevelForPoints(totalPoints: number): BadgeLevel {
  if (totalPoints >= 5000) {
    return BadgeLevel.LEGEND;
  }
  if (totalPoints >= 2000) {
    return BadgeLevel.HERO;
  }
  if (totalPoints >= 500) {
    return BadgeLevel.LIFE_SAVER;
  }
  return BadgeLevel.NONE;
}


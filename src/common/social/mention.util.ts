const MENTION_PATTERN = /(^|[\s(])@([a-z0-9][a-z0-9_-]{1,31})/gi;

export function extractMentionSlugs(content: string): string[] {
  if (!content || typeof content !== 'string') {
    return [];
  }

  const normalized = content.trim();
  if (normalized.length === 0) {
    return [];
  }

  const mentions = new Set<string>();
  let match: RegExpExecArray | null;

  while ((match = MENTION_PATTERN.exec(normalized)) !== null) {
    const slug = match[2]?.toLowerCase();
    if (slug) {
      mentions.add(slug);
    }
  }

  return [...mentions];
}

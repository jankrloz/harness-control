const INVALID_AUTHORS = new Set(["agents", ".agents", "skills", "local", "none", ""]);

export function normalizeSkillId(name: string, author?: string): string {
  const cleanName = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-");
  if (author && author !== "unknown") {
    const cleanAuthor = author
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-");
    return `${cleanAuthor}/${cleanName}`;
  }
  return cleanName;
}

export function sanitizeAuthor(raw?: string): string {
  const trimmed = raw?.trim();
  if (!trimmed || INVALID_AUTHORS.has(trimmed.toLowerCase())) return "unknown";
  return trimmed;
}

export function inferAuthorFromRepo(sourceRepo?: string): string | undefined {
  if (!sourceRepo) return undefined;
  const match = sourceRepo.match(/[:/]([^/]+)\/[^/]+?(?:\.git)?$/);
  const candidate = match?.[1]?.trim();
  if (!candidate || INVALID_AUTHORS.has(candidate.toLowerCase())) return undefined;
  return candidate;
}

/**
 * Validates and normalizes user-entered or Markdown-parsed link URLs.
 * Blocks unsafe protocols (javascript:, data:, vbscript:, file:) while
 * allowing http:, https:, mailto:, and in-document #heading anchors.
 */
export function sanitizeSafeHref(rawHref?: string | null): string | null {
  if (!rawHref) return null;
  const trimmed = rawHref.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('#')) {
    return trimmed.length > 1 ? trimmed : null;
  }

  // Strip control chars and whitespace before checking protocol prefixes
  const compact = trimmed.replace(/[\u0000-\u0020]+/g, '');
  if (/^(javascript|data|vbscript|file):/i.test(compact)) {
    return null;
  }

  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.href;
      }
      if (parsed.protocol === 'mailto:') {
        const addr = trimmed.slice('mailto:'.length).split('?')[0].trim();
        return addr.includes('@') ? trimmed : null;
      }
    } catch {
      return null;
    }
    return null;
  }

  // Bare domain or host without scheme (e.g. "example.com" or "localhost:3000")
  if (/\s/.test(trimmed)) {
    return null;
  }

  try {
    const candidate = trimmed.startsWith('//') ? `https:${trimmed}` : `https://${trimmed}`;
    const parsed = new URL(candidate);
    const host = parsed.hostname.toLowerCase();
    if (
      (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      (host.includes('.') || host === 'localhost')
    ) {
      return parsed.href;
    }
  } catch {
    return null;
  }

  return null;
}

export function looksLikeUrl(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  return /^(https?:\/\/|mailto:|www\.)/i.test(trimmed) || Boolean(sanitizeSafeHref(trimmed) && trimmed.includes('.'));
}

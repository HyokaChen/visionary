export type NormalizedLink =
  | { valid: true; url: string | null }
  | { valid: false; reason: string };

const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/;
const HOST_PORT = /^[A-Za-z0-9.-]+:\d+(?:\/|$)/;

/**
 * One normalization path for the inline link dialog and the editor command.
 * Empty input means "remove the link"; schemeless input defaults to https.
 * Anything that is not http(s) with a hostname is rejected.
 */
export function normalizeLinkUrl(raw: string): NormalizedLink {
  const value = raw.trim();
  if (!value) return { valid: true, url: null };
  let candidate = value;
  if (value.startsWith("//")) candidate = `https:${value}`;
  else if (SCHEME.test(value) && !HOST_PORT.test(value)) {
    if (!/^https?:\/\//i.test(value)) {
      return { valid: false, reason: "Only http(s) URLs are supported" };
    }
  } else if (!SCHEME.test(value) || HOST_PORT.test(value)) {
    candidate = `https://${value}`;
  }
  try {
    const url = new URL(candidate);
    if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname) {
      return { valid: false, reason: "Only http(s) URLs are supported" };
    }
    return { valid: true, url: url.toString() };
  } catch {
    return { valid: false, reason: "Enter a valid URL" };
  }
}

/**
 * A short, human description of a browser user-agent string, such as "Safari on iPhone".
 * Only for display: it is never used to identify a phone (the device cookie does that).
 */
export function describePhone(userAgent: string | null | undefined): string {
  if (!userAgent) return "Unknown phone";
  const ua = userAgent;

  const device = /iPhone/.test(ua)
    ? "iPhone"
    : /iPad/.test(ua)
      ? "iPad"
      : /Android/.test(ua)
        ? /Mobile/.test(ua)
          ? "Android phone"
          : "Android tablet"
        : /Macintosh|Mac OS X/.test(ua)
          ? "Mac"
          : /Windows/.test(ua)
            ? "Windows computer"
            : /CrOS/.test(ua)
              ? "Chromebook"
              : /Linux/.test(ua)
                ? "Linux computer"
                : null;

  const browser = /EdgiOS|EdgA|Edg\//.test(ua)
    ? "Edge"
    : /SamsungBrowser/.test(ua)
      ? "Samsung Internet"
      : /OPR\/|OPiOS/.test(ua)
        ? "Opera"
        : /FxiOS|Firefox\//.test(ua)
          ? "Firefox"
          : /CriOS|Chrome\//.test(ua)
            ? "Chrome"
            : /Safari\//.test(ua) || /iPhone|iPad/.test(ua)
              ? "Safari"
              : null;

  if (browser && device) return `${browser} on ${device}`;
  return browser ?? device ?? "Unknown phone";
}

/** Only allow same-site relative paths as post-sign-in destinations. */
export function safeNext(value: string | null | undefined): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return "/";
  return value;
}

/**
 * Full page load after a change to what the server lets this session see (sign-in gates, sign-out).
 * Client-side navigation could replay a cached redirect from before the change.
 */
export function reloadTo(path: string) {
  window.location.assign(path);
}

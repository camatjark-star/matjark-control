export function safeLocalSupplierImageUrl(value: unknown) {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    if (url.username || url.password) return null;
    if (url.protocol === "https:") return url.toString();
    if (
      process.env.NODE_ENV !== "production"
      && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
      && ["http:", "https:"].includes(url.protocol)
      && url.pathname.startsWith("/storage/v1/")
    ) return url.toString();
    return null;
  } catch {
    return null;
  }
}

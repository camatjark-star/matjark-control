export function safeAuthDestination(value: string | null, fallback: string) {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")
    || /[\u0000-\u001f\u007f]/.test(value) || /%(?:25)*(?:2f|5c)/i.test(value)) return fallback;
  try {
    const destination = new URL(value, "https://control.local");
    if (destination.origin !== "https://control.local") return fallback;
    let pathname = destination.pathname;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const decoded = decodeURIComponent(pathname);
      if (decoded === pathname) break;
      pathname = decoded;
    }
    if (/[\\\u0000-\u001f\u007f]/.test(pathname)) return fallback;
    return `${destination.pathname}${destination.search}${destination.hash}`;
  } catch {
    return fallback;
  }
}

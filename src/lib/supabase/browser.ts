import { createBrowserClient } from "@supabase/ssr";

export function createClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("Supabase is not configured");
  return createBrowserClient(url, key, {
    // localhost cookies otherwise span ports; production keeps Supabase's
    // existing host-only cookie name so deployed sessions are not rotated.
    cookieOptions: process.env.NODE_ENV === "production"
      ? { sameSite: "lax", secure: true }
      : { name: "matjark-control-auth" },
    auth: {
      flowType: "pkce",
      autoRefreshToken: true,
      detectSessionInUrl: false,
      persistSession: true,
    },
  });
}

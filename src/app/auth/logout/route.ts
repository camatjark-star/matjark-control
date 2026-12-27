import { NextResponse } from "next/server";
import { appOrigins } from "@/lib/app-origins";
import { createClient } from "@/lib/supabase/server";

export async function POST() {
  const supabase = await createClient();
  await supabase.auth.signOut({ scope: "local" });
  const login = new URL("/login", appOrigins.control);
  return NextResponse.redirect(login, { status: 303 });
}

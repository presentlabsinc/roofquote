import { NextResponse } from "next/server";
import { CLIENT_VIEW_COOKIE } from "@/lib/client-view-cookie";
import { supabaseServer } from "@/lib/supabase-server";

/**
 * POST /api/auth/logout — sign the user out and redirect to /login.
 * Wired up to a button in the settings page.
 */
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const supabase = await supabaseServer();
  await supabase.auth.signOut();
  const url = new URL("/login", req.url);
  const res = NextResponse.redirect(url, { status: 303 });
  res.cookies.set(CLIENT_VIEW_COOKIE, "", { path: "/", maxAge: 0 });
  return res;
}

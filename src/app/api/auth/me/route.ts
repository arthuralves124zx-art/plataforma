import { NextRequest } from "next/server";
import { userFromRequest } from "@/lib/auth";
import { json } from "@/lib/http";

export async function GET(request: NextRequest) {
  return json({ user: await userFromRequest(request) });
}

import { NextRequest, NextResponse } from "next/server";

/**
 * Clientes OAuth do tipo "Desktop app" devem usar uma URI de loopback na raiz
 * (ex.: http://localhost:3000). O Google devolve o código em `/?code=...`;
 * este middleware encaminha para a rota de callback sem alterar cookies.
 */
export function middleware(request: NextRequest) {
  const { pathname, searchParams } = request.nextUrl;
  if (pathname !== "/") return NextResponse.next();
  if (!searchParams.has("state") || (!searchParams.has("code") && !searchParams.has("error"))) {
    return NextResponse.next();
  }
  const url = request.nextUrl.clone();
  url.pathname = "/api/admin/drive/callback";
  return NextResponse.rewrite(url);
}

export const config = { matcher: ["/"] };

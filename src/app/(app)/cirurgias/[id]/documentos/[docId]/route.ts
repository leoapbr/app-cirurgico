import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

// Abre um documento: confere o acesso pela tabela (RLS da cirurgia) e
// redireciona para uma URL assinada que vale 60 segundos.
export async function GET(req: NextRequest, { params }: RouteContext<"/cirurgias/[id]/documentos/[docId]">) {
  const { id, docId } = await params;
  const uuid = /^[0-9a-f-]{36}$/;
  if (!uuid.test(id) || !uuid.test(docId)) return new NextResponse("Não encontrado", { status: 404 });
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims?.sub) {
    return NextResponse.redirect(new URL(`/entrar?next=${encodeURIComponent(`/cirurgias/${id}?aba=documentos`)}`, req.nextUrl.origin));
  }
  const { data } = await supabase.from("documents").select("storage_key, name").eq("id", docId).eq("surgery_id", id).maybeSingle();
  const doc = data as { storage_key: string; name: string } | null;
  if (!doc) return new NextResponse("Não encontrado", { status: 404 });
  const download = req.nextUrl.searchParams.get("baixar") === "1";
  const { data: signed, error } = await supabase.storage
    .from("documentos")
    .createSignedUrl(doc.storage_key, 60, download ? { download: doc.name } : undefined);
  if (error || !signed?.signedUrl) return new NextResponse("Não encontrado", { status: 404 });
  const res = NextResponse.redirect(signed.signedUrl, 302);
  res.headers.set("Cache-Control", "no-store");
  return res;
}

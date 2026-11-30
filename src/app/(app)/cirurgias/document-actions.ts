"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOrg } from "@/lib/auth/dal";
import { DOCUMENT_KINDS, DOCUMENT_MAX_BYTES, DOCUMENT_TYPES, cleanFileName, sniffDocumentType } from "@/lib/authorizations";
import { friendlyError, type FormState } from "@/lib/form-state";
import { createClient } from "@/lib/supabase/server";

// Documentos da cirurgia no bucket privado "documentos". O envio usa a sessão
// da pessoa: as políticas do Storage e da tabela conferem o acesso à cirurgia.

const BUCKET = "documentos";
const DENIED = "Você não tem permissão para esta ação.";

const uploadSchema = z.object({
  surgery_id: z.uuid(),
  kind: z.enum(DOCUMENT_KINDS, "Escolha o tipo do documento"),
  authorization_id: z.preprocess((v) => (v === "" ? null : v), z.uuid().nullable()),
});

function refresh(surgeryId: string) {
  revalidatePath(`/cirurgias/${surgeryId}`, "layout");
  revalidatePath("/autorizacoes");
}

export async function uploadDocument(_: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireOrg("/agenda");
  const parsed = uploadSchema.safeParse({
    surgery_id: formData.get("surgery_id"),
    kind: formData.get("kind"),
    authorization_id: formData.get("authorization_id") ?? "",
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Escolha um arquivo." };
  if (file.size > DOCUMENT_MAX_BYTES) return { error: "O arquivo passa de 10 MB." };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = sniffDocumentType(bytes);
  if (!mime) return { error: "Envie PDF, JPG ou PNG." };

  const supabase = await createClient();
  const key = `${ctx.activeOrg.organization_id}/${parsed.data.surgery_id}/${randomUUID()}.${DOCUMENT_TYPES[mime]}`;
  const up = await supabase.storage.from(BUCKET).upload(key, bytes, { contentType: mime, upsert: false });
  if (up.error) return { error: DENIED };
  const { error } = await supabase.from("documents").insert({
    surgery_id: parsed.data.surgery_id,
    authorization_id: parsed.data.authorization_id,
    kind: parsed.data.kind,
    name: cleanFileName(file.name),
    mime_type: mime,
    size_bytes: bytes.byteLength,
    storage_key: key,
  });
  if (error) {
    await supabase.storage.from(BUCKET).remove([key]);
    return { error: friendlyError(error, DENIED) };
  }
  refresh(parsed.data.surgery_id);
  return { success: "Documento enviado." };
}

export async function removeDocument(_: FormState, formData: FormData): Promise<FormState> {
  await requireOrg("/agenda");
  const ids = z.object({ document_id: z.uuid(), surgery_id: z.uuid() }).safeParse(Object.fromEntries(formData));
  if (!ids.success) return { error: "Pedido inválido." };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("documents")
    .delete()
    .eq("id", ids.data.document_id)
    .eq("surgery_id", ids.data.surgery_id)
    .select("storage_key");
  if (error) return { error: friendlyError(error, DENIED) };
  const row = (data as { storage_key: string }[] | null)?.[0];
  if (!row) return { error: DENIED };
  await supabase.storage.from(BUCKET).remove([row.storage_key]);
  refresh(ids.data.surgery_id);
  return { success: "Documento removido." };
}

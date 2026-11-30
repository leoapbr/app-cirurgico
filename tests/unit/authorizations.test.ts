import { describe, expect, it } from "vitest";
import {
  TUSS_SUGGESTIONS,
  authorizationItemSchema,
  authorizationSchema,
  cleanFileName,
  foldSearch,
  formatBytes,
  itemOutcome,
  sniffDocumentType,
  suggestStatus,
} from "@/lib/authorizations";

const uuid = "8f8e2c1a-1111-4a4a-9b9b-123456789abc";

describe("itens da autorização", () => {
  it("resultado do item pela quantidade autorizada", () => {
    expect(itemOutcome({ requested_quantity: 2, authorized_quantity: null })).toBe("aguardando");
    expect(itemOutcome({ requested_quantity: 2, authorized_quantity: 0 })).toBe("negado");
    expect(itemOutcome({ requested_quantity: 2, authorized_quantity: 1 })).toBe("parcial");
    expect(itemOutcome({ requested_quantity: 2, authorized_quantity: 2 })).toBe("autorizado");
  });

  it("sugere status só quando todos os itens têm resposta e o atual não bate", () => {
    const item = (r: number, a: number | null) => ({ requested_quantity: r, authorized_quantity: a });
    expect(suggestStatus("em_analise", [item(1, 1), item(1, null)])).toBeNull();
    expect(suggestStatus("em_analise", [item(1, 1), item(2, 2)])).toBe("aprovado");
    expect(suggestStatus("em_analise", [item(1, 1), item(2, 1)])).toBe("parcialmente_aprovado");
    expect(suggestStatus("em_analise", [item(1, 1), item(2, 0)])).toBe("parcialmente_aprovado");
    expect(suggestStatus("pendente", [item(1, 0)])).toBe("negado");
    expect(suggestStatus("aprovado", [item(1, 1)])).toBeNull();
    expect(suggestStatus("nao_solicitado", [item(1, 1)])).toBeNull();
    expect(suggestStatus("cancelado", [item(1, 0)])).toBeNull();
  });
});

describe("validação dos formulários", () => {
  it("autorização: campos vazios viram nulo; status precisa ser válido", () => {
    const ok = authorizationSchema.parse({
      authorization_id: uuid, surgery_id: uuid, status: "solicitado",
      protocol: " 123 ", password: "", requested_on: "2026-11-30", responded_on: "", valid_until: "", notes: "",
    });
    expect(ok).toMatchObject({ protocol: "123", password: null, responded_on: null, notes: null });
    expect(authorizationSchema.safeParse({ authorization_id: uuid, surgery_id: uuid, status: "aprovadíssimo" }).success).toBe(false);
    expect(authorizationSchema.safeParse({ authorization_id: uuid, surgery_id: uuid, status: "aprovado", requested_on: "30/11/2026" }).success).toBe(false);
  });

  it("item: código e quantidade autorizados", () => {
    expect(authorizationItemSchema.parse({ item_id: uuid, surgery_id: uuid, authorized_code: "", authorized_quantity: "" }))
      .toMatchObject({ authorized_code: null, authorized_quantity: null });
    expect(authorizationItemSchema.parse({ item_id: uuid, surgery_id: uuid, authorized_code: "31303218", authorized_quantity: "0" }))
      .toMatchObject({ authorized_code: "31303218", authorized_quantity: 0 });
    expect(authorizationItemSchema.safeParse({ item_id: uuid, surgery_id: uuid, authorized_quantity: "100" }).success).toBe(false);
    expect(authorizationItemSchema.safeParse({ item_id: uuid, surgery_id: uuid, authorized_code: "a b", authorized_quantity: "1" }).success).toBe(false);
  });
});

describe("documentos", () => {
  it("tipo pelo conteúdo, não pela extensão", () => {
    expect(sniffDocumentType(new TextEncoder().encode("%PDF-1.7 ..."))).toBe("application/pdf");
    expect(sniffDocumentType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffDocumentType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe("image/png");
    expect(sniffDocumentType(new TextEncoder().encode("<html><script>"))).toBeNull();
    expect(sniffDocumentType(new TextEncoder().encode("MZ executável"))).toBeNull();
  });

  it("nome limpo e tamanho legível", () => {
    expect(cleanFileName("C:\\fakepath\\pedido\u0000 médico.pdf")).toBe("pedido médico.pdf");
    expect(cleanFileName("../../etc/passwd")).toBe("passwd");
    expect(cleanFileName("")).toBe("documento");
    expect(cleanFileName("a".repeat(300))).toHaveLength(200);
    expect(formatBytes(500)).toBe("500 B");
    expect(formatBytes(2048)).toBe("2 KB");
    expect(formatBytes(3.5 * 1024 * 1024)).toBe("3,5 MB");
  });
});

describe("TUSS", () => {
  it("busca sem acento e sem curingas do filtro", () => {
    expect(foldSearch("Histerectomia  LAPAROSCÓPICA")).toEqual(["histerectomia", "laparoscopica"]);
    expect(foldSearch("100%_(x),y")).toEqual(["100", "x", "y"]);
  });

  it("sugestões cobrem a amostra, inclusive os robóticos, com códigos de 8 dígitos", () => {
    expect(TUSS_SUGGESTIONS["Histerectomia total por laparoscopia robótica"]).toContain("31303218");
    expect(TUSS_SUGGESTIONS["Tratamento de endometriose por laparoscopia robótica"].length).toBeGreaterThan(0);
    expect(Object.keys(TUSS_SUGGESTIONS)).toHaveLength(14);
    for (const codes of Object.values(TUSS_SUGGESTIONS)) for (const c of codes) expect(c).toMatch(/^\d{8}$/);
  });
});

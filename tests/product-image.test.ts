import assert from "node:assert/strict";
import test from "node:test";

import { parseImageDataUrl, productImageUrl } from "../lib/product-image.js";
import { validateProdutoPayload } from "../lib/produtos.js";

test("o endereço da foto muda quando o produto é editado", () => {
  const antes = productImageUrl({ id: "abc", updatedAt: new Date("2026-11-25T10:00:00Z") });
  const depois = productImageUrl({ id: "abc", updatedAt: new Date("2026-11-25T10:00:01Z") });
  assert.match(antes, /^\/api\/produtos\/abc\/imagem\/\d+$/);
  assert.notEqual(antes, depois);
});

test("a foto salva em base64 vira arquivo", () => {
  const image = parseImageDataUrl(`data:image/jpeg;base64,${Buffer.from("foto").toString("base64")}`);
  assert.equal(image?.contentType, "image/jpeg");
  assert.equal(image?.bytes.toString(), "foto");
  assert.equal(parseImageDataUrl("data:text/html;base64,PGI+"), null);
  assert.equal(parseImageDataUrl(""), null);
});

test("editar um produto sem enviar foto mantém a atual; criar exige foto", () => {
  const body = { nome: "Cento", descricao: "100 salgados", preco: 100, categoria: "CENTO", totalUnidades: 100, maxTiposSalgado: 4 };
  const edicao = validateProdutoPayload(body, { imagemOpcional: true });
  assert.ok("data" in edicao);
  assert.equal(edicao.data?.imagemBase64, undefined);
  assert.ok("error" in validateProdutoPayload(body));
  assert.ok("error" in validateProdutoPayload({ ...body, imagemBase64: "/api/produtos/abc/imagem/1" }, { imagemOpcional: true }));
});

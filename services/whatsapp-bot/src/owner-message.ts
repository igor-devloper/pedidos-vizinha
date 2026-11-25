// O que conta como "a Vizinha respondeu". Tudo que não for conteúdo de conversa (reação, apagar, aviso do
// WhatsApp, mensagem ainda não decifrada) é ignorado e não pausa o bot.

const REPLY_KINDS: Array<[key: string, description: string]> = [
  ["audioMessage", "(enviou um áudio)"],
  ["imageMessage", "(enviou uma imagem)"],
  ["videoMessage", "(enviou um vídeo)"],
  ["ptvMessage", "(enviou um vídeo)"],
  ["documentMessage", "(enviou um documento)"],
  ["stickerMessage", "(enviou uma figurinha)"],
  ["contactMessage", "(enviou um contato)"],
  ["contactsArrayMessage", "(enviou contatos)"],
  ["locationMessage", "(enviou a localização)"],
  ["liveLocationMessage", "(enviou a localização)"],
  ["productMessage", "(enviou um produto)"],
  ["conversation", ""],
  ["extendedTextMessage", ""],
];

/** Texto da resposta da Vizinha para o histórico, ou null se não for uma resposta dela. */
export function describeOwnerMessage(content: Record<string, unknown> | null | undefined, text: string) {
  const kind = REPLY_KINDS.find(([key]) => content?.[key]);
  if (!kind) return null;
  return text.trim() || kind[1] || null;
}

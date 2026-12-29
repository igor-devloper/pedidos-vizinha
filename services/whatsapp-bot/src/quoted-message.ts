const MAX = 400;

/** Texto da mensagem que o cliente citou ao responder ("arrastar para responder"), ou undefined. */
export function quotedText(content: Record<string, unknown> | null | undefined): string | undefined {
  for (const part of Object.values(content ?? {})) {
    const quoted = (part as { contextInfo?: { quotedMessage?: Record<string, unknown> | null } } | null)?.contextInfo?.quotedMessage;
    if (!quoted) continue;
    const media = (key: string) => (quoted[key] as { caption?: string; text?: string } | undefined);
    const text = (quoted.conversation as string | undefined)
      || media("extendedTextMessage")?.text
      || media("imageMessage")?.caption
      || media("videoMessage")?.caption
      || media("documentMessage")?.caption;
    const clean = text?.replace(/\s+/g, " ").trim();
    if (clean) return clean.length > MAX ? `${clean.slice(0, MAX)}…` : clean;
  }
  return undefined;
}

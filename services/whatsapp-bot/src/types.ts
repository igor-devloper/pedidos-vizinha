export type InstanceStatus =
  | "idle"
  | "connecting"
  | "reconnecting"
  | "standby"
  | "qr"
  | "connected"
  | "disconnected"
  | "error";

export type InstanceRecord = {
  id: string;
  name: string;
  phoneNumber?: string;
  connectedJid?: string;
  connectedNumber?: string;
  status: InstanceStatus;
  webhookUrl?: string;
  createdAt: string;
  updatedAt: string;
  lastConnectedAt?: string;
  lastDisconnectReason?: string;
  /** Subir sozinho depois de um deploy/reinício. Só um "parar" manual desliga. */
  autoStart?: boolean;
};

export type QrSnapshot = {
  instanceId: string;
  qr: string;
  dataUrl: string;
  expiresAt: number;
};

export type SendTextPayload = {
  number: string;
  text: string;
};

export type InboundMessageJob = {
  instanceId: string;
  remoteJid: string;
  /** O outro identificador do mesmo contato (telefone ou "@lid"), quando o WhatsApp informa. */
  remoteJidAlt?: string;
  phoneNumber?: string;
  pushName?: string;
  text: string;
  originalText?: string;
  /** Mensagem que o cliente citou ao responder. */
  quotedText?: string;
  mediaKind?: "audio" | "image";
  mediaMimeType?: string;
  mediaBase64?: string;
  messageId: string;
  receivedAt: string;
};

export type ScheduledMessageJob = {
  instanceId: string;
  number: string;
  text: string;
  runAt: string;
};

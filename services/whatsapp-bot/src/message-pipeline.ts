import { createBatcher } from "./agent/batcher.js";
import { mergeInboundJobs } from "./agent/merge-jobs.js";
import { processInboundMessage } from "./automation.js";
import { config } from "./config.js";
import { listUnansweredMessages, logMessage, markMessageSeen } from "./conversation-repository.js";
import { markInboundMessageIfNew } from "./inbound-dedupe.js";
import { enrichInboundMedia } from "./media-understanding.js";
import { emitWebhook } from "./webhook.js";
import { logger } from "./logger.js";
import type { InboundMessageJob } from "./types.js";

async function runAutomation(job: InboundMessageJob, turn?: { hasNewer: () => boolean }) {
  try {
    const outcome = await processInboundMessage(job, turn);
    if (outcome === "refazer") {
      logger.info({ instanceId: job.instanceId, remoteJid: job.remoteJid }, "Customer kept writing; answering everything together");
      return outcome;
    }
    logger.info(
      { instanceId: job.instanceId, remoteJid: job.remoteJid, messageId: job.messageId },
      "Automation pipeline completed"
    );
  } catch (error) {
    logger.error({ error, instanceId: job.instanceId }, "Automation pipeline failed");
  }
}

// Cliente que manda várias mensagens seguidas recebe UMA resposta, depois de alguns segundos de silêncio.
const batcher = createBatcher<InboundMessageJob>({
  quietMs: config.batchQuietMs,
  maxWaitMs: config.batchMaxWaitMs,
  onFlush: async (_key, jobs, turn) => {
    if (jobs.length > 1) {
      logger.info({ remoteJid: jobs[0].remoteJid, messages: jobs.length }, "Answering a burst of messages at once");
    }
    return runAutomation(mergeInboundJobs(jobs), turn);
  },
  onError: (key, error) => logger.error({ error, key }, "Batched conversation turn failed"),
});

function isOwnerChat(remoteJid: string) {
  const owner = config.ownerApprovalNumber.replace(/\D/g, "");
  return Boolean(owner) && remoteJid.replace(/\D/g, "") === owner;
}

/** Mensagens que este processo já recebeu, só até a retomada rodar (para não responder duas vezes). */
let receivedHere: Set<string> | null = new Set();

/**
 * O bot reiniciou com cliente esperando: a mensagem ficou no histórico, mas a espera para responder estava só na
 * memória. Roda uma vez, logo depois de conectar, e responde o que ficou para trás.
 */
export async function resumeUnansweredConversations(instanceId: string) {
  const alreadyHere = receivedHere;
  if (!alreadyHere) return 0;
  const messages = await listUnansweredMessages(instanceId, config.maxInboundAgeSeconds);
  receivedHere = null;
  const lost = messages.filter((job) => !alreadyHere.has(job.messageId) && !isOwnerChat(job.remoteJid));
  for (const job of lost) batcher.push(`${job.instanceId}:${job.remoteJid}`, job);
  if (lost.length) logger.info({ instanceId, messages: lost.length }, "Resuming messages left unanswered by a restart");
  return lost.length;
}

export async function handleInboundMessage(job: InboundMessageJob) {
  if (!markInboundMessageIfNew(job) || !(await markMessageSeen(job.instanceId, job.messageId))) {
    logger.info(
      {
        instanceId: job.instanceId,
        remoteJid: job.remoteJid,
        messageId: job.messageId,
        mediaKind: job.mediaKind,
      },
      "Skipping duplicated inbound WhatsApp message"
    );
    return;
  }

  receivedHere?.add(job.messageId);
  const enrichedJob = await enrichInboundMedia(job);

  logger.info(
    {
      instanceId: enrichedJob.instanceId,
      remoteJid: enrichedJob.remoteJid,
      messageId: enrichedJob.messageId,
      text: enrichedJob.text,
    },
    "Inbound pipeline started"
  );

  await logMessage(enrichedJob.instanceId, enrichedJob.remoteJid, "in", enrichedJob.text, {
    messageId: enrichedJob.messageId,
    mediaKind: enrichedJob.mediaKind,
  });

  try {
    await emitWebhook(enrichedJob);
  } catch (error) {
    logger.error({ error, instanceId: enrichedJob.instanceId }, "Webhook pipeline failed");
  }

  // Comandos da Vizinha respondem na hora; clientes entram na fila de rajada.
  if (isOwnerChat(enrichedJob.remoteJid)) {
    await runAutomation(enrichedJob);
    return;
  }

  batcher.push(`${enrichedJob.instanceId}:${enrichedJob.remoteJid}`, enrichedJob);
}

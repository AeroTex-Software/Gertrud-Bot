export async function deleteBotMessages(channel, botId, max = 500) {
  let deleted = 0;
  let before = null;

  while (deleted < max) {
    const batch = await channel.messages
      .fetch({
        limit: Math.min(100, max - deleted),
        ...(before ? { before } : {}),
      })
      .catch(() => null);

    if (!batch || batch.size === 0) break;

    for (const message of batch.values()) {
      if (message.author.id !== botId) continue;
      const ok = await message.delete().then(() => true).catch(() => false);
      if (ok) deleted += 1;
    }

    before = batch.last()?.id ?? null;
    if (batch.size < 100) break;
  }

  return deleted;
}

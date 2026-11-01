import messageCreate from './messageCreate.js';

export default async function messageUpdate(_oldMessage, newMessage) {
  const message = newMessage.partial
    ? await newMessage.fetch().catch(() => null)
    : newMessage;

  if (!message) return;
  await messageCreate(message);
}

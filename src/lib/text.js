export function truncate(value, max) {
  const text = String(value ?? '');
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 3))}...`;
}

export function splitMessage(text, limit = 1900) {
  const chunks = [];
  let current = '';

  for (const line of text.split('\n')) {
    if (line.length > limit) {
      if (current) {
        chunks.push(current);
        current = '';
      }
      for (let index = 0; index < line.length; index += limit) {
        chunks.push(line.slice(index, index + limit));
      }
      continue;
    }

    const next = current ? `${current}\n${line}` : line;
    if (next.length > limit) {
      chunks.push(current);
      current = line;
    } else {
      current = next;
    }
  }

  if (current.trim() || chunks.length === 0) chunks.push(current);
  return chunks.filter((chunk) => chunk.trim().length > 0);
}

export function formatMinutes(minutes) {
  const value = Math.round(Number(minutes) || 0);
  if (value < 60) return `${value} Minuten`;
  if (value % 1440 === 0) {
    const days = value / 1440;
    return days === 1 ? '1 Tag' : `${days} Tage`;
  }
  if (value % 60 === 0) {
    const hours = value / 60;
    return hours === 1 ? '1 Stunde' : `${hours} Stunden`;
  }
  return `${value} Minuten`;
}

export function threadSlug(value) {
  return (
    String(value ?? '')
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 80) || 'nutzer'
  );
}

export function escapeSpoiler(value) {
  return String(value ?? '').replaceAll('||', '\\|\\|');
}

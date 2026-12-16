export function timestampToMillis(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.abs(value) < 100_000_000_000 ? value * 1000 : value;
  }
  if (typeof value === "string") {
    const numeric = Number(value);
    if (value.trim() && Number.isFinite(numeric)) {
      return Math.abs(numeric) < 100_000_000_000 ? numeric * 1000 : numeric;
    }
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  if (value instanceof Date) {
    const parsed = value.getTime();
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  if (value && typeof value === "object") {
    const timestamp = value as { toMillis?: () => number; seconds?: unknown; nanoseconds?: unknown; _seconds?: unknown; _nanoseconds?: unknown };
    if (typeof timestamp.toMillis === "function") {
      try {
        const parsed = timestamp.toMillis();
        return Number.isFinite(parsed) ? parsed : undefined;
      } catch {
        return undefined;
      }
    }
    const seconds = Number(timestamp.seconds ?? timestamp._seconds);
    const nanoseconds = Number(timestamp.nanoseconds ?? timestamp._nanoseconds ?? 0);
    if (Number.isFinite(seconds) && Number.isFinite(nanoseconds)) {
      return seconds * 1000 + nanoseconds / 1_000_000;
    }
  }
  return undefined;
}

/** Reads historical reply-event aliases without changing the stored Firestore document. */
export function normalizeReplyEventFields(raw: Record<string, unknown>) {
  if (raw.type !== "reaction_reply_post" && raw.type !== "reaction_reply_delete") return {};
  const pickString = (...values: unknown[]) => values.find((value): value is string => typeof value === "string");
  return {
    replyComment: pickString(raw.replyComment, raw.comment),
    replyAuthorName: pickString(raw.replyAuthorName, raw.userName, raw.username, raw.participantName),
    replyReactionAuthorName: pickString(raw.replyReactionAuthorName, raw.reactionAuthorName),
    replyReactionEmoji: pickString(raw.replyReactionEmoji, raw.reactionEmoji),
    replyReactionComment: pickString(raw.replyReactionComment, raw.reactionComment),
    scopeWorkId: pickString(raw.scopeWorkId),
  };
}

export function replyFieldsFromSavedReply(raw: Record<string, unknown>) {
  return {
    replyComment: typeof raw.comment === "string" ? raw.comment : undefined,
    replyAuthorName: typeof raw.userName === "string" ? raw.userName : undefined,
  };
}

export function sortEventsByTimestamp<T extends { createdAt?: unknown }>(items: T[]) {
  return items
    .map((event, originalIndex) => ({ event, originalIndex, time: timestampToMillis(event.createdAt) }))
    .sort((left, right) => {
      if (left.time === undefined && right.time !== undefined) return 1;
      if (left.time !== undefined && right.time === undefined) return -1;
      if (left.time !== undefined && right.time !== undefined && left.time !== right.time) {
        return left.time - right.time;
      }
      return left.originalIndex - right.originalIndex;
    })
    .map(({ event }) => event);
}

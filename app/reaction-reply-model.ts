export type ReactionReply = {
  id: string;
  userId: string;
  userName: string;
  comment: string;
  createdAt: number;
};

export type ReactionReplyActivity = {
  type: "reaction_reply_post" | "reaction_reply_delete";
  replyId: string;
  reactionId: string;
  paragraphIndex: number;
  comment: string;
  createdAt: number;
  workId: string;
  scopeWorkId: string;
  workTitle: string;
  groupId: string;
  sessionId: string;
  readerMode: "reading" | "shared";
  replyAuthorName: string;
  reactionAuthorName: string;
  reactionEmoji: string;
  reactionComment: string;
};

/** Stable document IDs make retries idempotent while keeping post/delete events distinct. */
export function reactionReplyEventDocumentId(type: ReactionReplyActivity["type"], replyId: string) {
  return `reply_${type}_${replyId}`;
}

export function reactionReplyEventDetails(activity: ReactionReplyActivity) {
  return {
    workId: activity.workId,
    workTitle: activity.workTitle,
    readerMode: activity.readerMode,
    replyAuthorName: activity.replyAuthorName,
    reactionId: activity.reactionId,
    replyReactionAuthorName: activity.reactionAuthorName,
    replyReactionEmoji: activity.reactionEmoji,
    replyReactionComment: activity.reactionComment,
    targetParagraphIndex: activity.paragraphIndex,
    replyId: activity.replyId,
    replyComment: activity.comment,
    scopeWorkId: activity.scopeWorkId,
    featureVersion: "reaction-replies-v1",
  };
}

export function reactionReplyCollectionPath(groupId: string, scopeWorkId: string, reactionId: string) {
  return `reactionReplies/${groupId}/works/${scopeWorkId}/reactions/${reactionId}/items`;
}

export function sortReactionReplies(replies: ReactionReply[]) {
  return [...replies].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

export function normalizeReactionReply(id: string, raw: Record<string, unknown>): ReactionReply {
  return {
    id,
    userId: typeof raw.userId === "string" ? raw.userId : "",
    userName: typeof raw.userName === "string" ? raw.userName : "名前なし",
    comment: typeof raw.comment === "string" ? raw.comment : "",
    createdAt: Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : 0,
  };
}

export function isReplyAllowedByReadingPosition(
  reactionParagraphIndex: number,
  currentReadingUnitIndex: number,
  readerMode: "reading" | "shared",
  reactionOwnerId: string,
  currentUserId: string,
) {
  if (readerMode !== "shared") return false;
  return reactionParagraphIndex >= 0
    && Number.isInteger(reactionParagraphIndex)
    && reactionParagraphIndex <= currentReadingUnitIndex
    && reactionOwnerId.length > 0
    && currentUserId.length > 0;
}

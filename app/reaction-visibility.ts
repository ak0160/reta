export type ReactionReaderMode = "reading" | "shared";

export function resolveReactionTargetParagraphIndex(
  legacyReadingUnitIndex: number,
  paragraphIndexByReadingUnit: number[],
) {
  if (!Number.isInteger(legacyReadingUnitIndex) || legacyReadingUnitIndex < 0) {
    return Number.MAX_SAFE_INTEGER;
  }
  return paragraphIndexByReadingUnit[legacyReadingUnitIndex] ?? Number.MAX_SAFE_INTEGER;
}

export function isReactionVisibleInPanel({
  senderId,
  currentUserId,
  readerMode,
  targetParagraphIndex,
  furthestReachedParagraphIndex,
}: {
  senderId: string;
  currentUserId: string;
  readerMode: ReactionReaderMode;
  targetParagraphIndex: number;
  furthestReachedParagraphIndex: number;
}) {
  if (senderId === currentUserId) return true;
  return readerMode === "shared" && targetParagraphIndex <= furthestReachedParagraphIndex;
}

export function filterReactionPanelItems<T extends {
  participantId: string;
  paragraphIndex: number;
}>(reactions: T[], {
  currentUserId,
  readerMode,
  furthestReachedParagraphIndex,
  paragraphIndexByReadingUnit,
}: {
  currentUserId: string;
  readerMode: ReactionReaderMode;
  furthestReachedParagraphIndex: number;
  paragraphIndexByReadingUnit: number[];
}) {
  return reactions.filter(reaction => {
    const targetParagraphIndex = resolveReactionTargetParagraphIndex(
      reaction.paragraphIndex,
      paragraphIndexByReadingUnit,
    );
    return isReactionVisibleInPanel({
      senderId: reaction.participantId,
      currentUserId,
      readerMode,
      targetParagraphIndex,
      furthestReachedParagraphIndex,
    });
  });
}

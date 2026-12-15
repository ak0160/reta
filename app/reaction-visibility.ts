export type ReactionReaderMode = "reading" | "shared";

export function isReactionVisibleInPanel({
  senderId,
  currentUserId,
  readerMode,
  targetReadingUnitIndex,
  currentReadingUnitIndex,
}: {
  senderId: string;
  currentUserId: string;
  readerMode: ReactionReaderMode;
  targetReadingUnitIndex: number;
  currentReadingUnitIndex: number;
}) {
  if (senderId === currentUserId) return true;
  return readerMode === "shared"
    && Number.isInteger(targetReadingUnitIndex)
    && targetReadingUnitIndex >= 0
    && targetReadingUnitIndex <= currentReadingUnitIndex;
}

export function filterReactionPanelItems<T extends {
  participantId: string;
  paragraphIndex: number;
}>(reactions: T[], {
  currentUserId,
  readerMode,
  currentReadingUnitIndex,
}: {
  currentUserId: string;
  readerMode: ReactionReaderMode;
  currentReadingUnitIndex: number;
}) {
  return reactions.filter(reaction => {
    return isReactionVisibleInPanel({
      senderId: reaction.participantId,
      currentUserId,
      readerMode,
      // Firestore stores the zero-based reading-unit index in this legacy field.
      targetReadingUnitIndex: reaction.paragraphIndex,
      currentReadingUnitIndex,
    });
  });
}

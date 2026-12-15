export type GroupHistoryEntry = {
  groupId: string;
  name: string;
  code: string;
  createdAt: number;
  lastJoinedAt: number | null;
};

export function normalizeGroupHistoryEntry(
  documentId: string,
  raw: Record<string, unknown>,
): GroupHistoryEntry | null {
  const groupId = typeof raw.groupId === "string" ? raw.groupId : documentId;
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  const code = typeof raw.code === "string" ? raw.code.trim().toUpperCase() : "";
  if (!groupId || groupId !== documentId || !name || !/^[A-Z0-9]{6}$/.test(code)) return null;

  const createdAtValue = Number(raw.createdAt);
  const lastJoinedAtValue = Number(raw.lastJoinedAt);
  return {
    groupId,
    name,
    code,
    createdAt: Number.isFinite(createdAtValue) && createdAtValue > 0 ? createdAtValue : 0,
    lastJoinedAt: Number.isFinite(lastJoinedAtValue) && lastJoinedAtValue > 0 ? lastJoinedAtValue : null,
  };
}

export function sortGroupHistory(entries: GroupHistoryEntry[]): GroupHistoryEntry[] {
  return [...entries].sort((left, right) => {
    if (left.lastJoinedAt === null && right.lastJoinedAt !== null) return 1;
    if (right.lastJoinedAt === null && left.lastJoinedAt !== null) return -1;
    return (right.lastJoinedAt ?? 0) - (left.lastJoinedAt ?? 0)
      || left.name.localeCompare(right.name, "ja")
      || left.groupId.localeCompare(right.groupId);
  });
}

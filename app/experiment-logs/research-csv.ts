import { READING_HIGHLIGHT_LABELS, type ReadingHighlight } from "../reading-settings";

export type ResearchSession = {
  id: string;
  userId?: string;
  username?: string;
  groupId?: string;
  groupName?: string;
  workId?: string;
  workType?: string;
  title?: string;
  author?: string;
  sourceUrl?: string;
  mode?: "solo" | "shared";
  startedAt?: number;
  lastSeenAt?: number;
  endedAt?: number | null;
  startPercent?: number;
  endPercent?: number;
  activeDurationMs?: number;
  viewportWidth?: number;
  viewportHeight?: number;
  orientation?: "portrait" | "landscape";
  readerSettings?: {
    font: string;
    fontSizePx: number;
    background: string;
    lineSpacing: number;
    letterSpacing: number;
    paragraphSpacing?: number;
    highlightOpacity: number;
    highlightColor: string;
  };
};

type ResearchEvent = {
  id?: string;
  sessionId?: string;
  type?: string;
  createdAt?: number;
  paragraphIndex?: number;
  targetParagraphIndex?: number;
  layoutMode?: string;
  groupId?: string;
  workId?: string;
  reactionEmoji?: string;
  reactionComment?: string;
  reactionId?: string;
  replyId?: string;
  replyComment?: string;
  replyAuthorName?: string;
  replyReactionAuthorName?: string;
  replyReactionEmoji?: string;
  replyReactionComment?: string;
  featureVersion?: string;
  workTitle?: string;
  readerMode?: string;
  userId?: string;
};

export type ResearchTable = "conditions" | "results" | "survey";

export const accountKey = (session: ResearchSession) => session.userId
  ? `uid:${session.userId}` : `legacy:${session.username || "名前なし"}`;

export function jstDate(timestamp?: number) {
  return timestamp === undefined || !Number.isFinite(timestamp)
    ? "" : new Date(timestamp + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function csvDateTime(timestamp?: number | null) {
  if (timestamp === null || timestamp === undefined || !Number.isFinite(timestamp)) return "";
  return new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).format(new Date(timestamp));
}

const getHighlightLabel = (value?: string) => {
  const key = value && value in READING_HIGHLIGHT_LABELS ? value as ReadingHighlight : "yellow";
  return READING_HIGHLIGHT_LABELS[key];
};

export function toCsv(rows: unknown[][]) {
  const cell = (value: unknown) => {
    const text = value === null || value === undefined ? "" : String(value);
    const safeText = /^[=+\-@\t\r\n]/.test(text) ? `'${text}` : text;
    return `"${safeText.replace(/"/g, '""')}"`;
  };
  return "\uFEFF" + rows.map(row => row.map(cell).join(",")).join("\r\n") + "\r\n";
}

// 手入力項目は空欄のままにし、未記録値を0や推定値に置き換えない。
export function researchRows(table: ResearchTable, experimentId: string, sessions: ResearchSession[], events: ResearchEvent[] = []) {
  const headers = ["実験回ID", "アカウント名", "参加者UID", "セッションID", "グループ名", "グループID", "実施日（日本時間）", "読書条件（手入力）"];
  const identity = (s: ResearchSession) => [experimentId, s.username, s.userId, s.id, s.groupName, s.groupId, jstDate(s.startedAt), ""];
  if (table === "conditions") return [
    [...headers, "実施順序（手入力）", "作品名", "作品ID", "開始時画面幅", "開始時画面高さ", "開始時画面向き", "開始時ハイライトカラー", "開始時段落間隔", "読書設定（JSON）", "使用端末（手入力）", "備考（手入力）"],
    ...sessions.map(s => [...identity(s), "", s.title, s.workId, s.viewportWidth ?? "", s.viewportHeight ?? "", s.orientation ?? "", getHighlightLabel(s.readerSettings?.highlightColor), s.readerSettings?.paragraphSpacing ?? 1, JSON.stringify(s.readerSettings ?? ""), "", ""]),
  ];
  if (table === "survey") return [
    [...headers, "集中できた（1〜5）", "楽しかった（1〜5）", "一緒に読んでいると感じた（1〜5）", "他者の情報で気が散った（1〜5）", "操作が分かりやすかった（1〜5）", "また使いたい（1〜5）", "良かった点", "改善してほしい点"],
    ...sessions.map(s => [...identity(s), "", "", "", "", "", "", "", ""]),
  ];
  const counts = new Map<string, { reactions: number; comments: number; replies: number; replyDeletes: number; commentDetails: ResearchEvent[]; replyDetails: ResearchEvent[] }>();
  for (const event of events) {
    if (!event.sessionId) continue;
    const count = counts.get(event.sessionId) ?? { reactions: 0, comments: 0, replies: 0, replyDeletes: 0, commentDetails: [], replyDetails: [] };
    if (event.type === "reaction") {
      count.reactions += 1;
      if (typeof event.reactionComment === "string" && event.reactionComment.trim()) {
        count.comments += 1;
        count.commentDetails.push(event);
      }
    } else if (event.type === "reaction_reply_post") {
      count.replies += 1;
      count.replyDetails.push(event);
    } else if (event.type === "reaction_reply_delete") {
      count.replyDeletes += 1;
      count.replyDetails.push(event);
    }
    counts.set(event.sessionId, count);
  }
  return [
    [...headers, "作品名", "作品ID", "記録上の読書モード", "開始日時（日本時間）", "終了日時（日本時間）", "終了記録", "実読書時間（秒・記録値）", "開始進捗（%）", "終了進捗（%・記録値）", "記録されたリアクション数", "コメント付きリアクション数", "コメント内容（日時・段落・絵文字・本文）", "返信投稿イベント数", "返信削除イベント数", "返信内容（日時・操作・返信者・対象リアクション・対象コメント・返信本文）", "中断・トラブル（手入力）"],
    ...sessions.map(s => [...identity(s), s.title, s.workId, s.mode === "shared" ? "共有" : s.mode === "solo" ? "ひとり" : "",
      csvDateTime(s.startedAt), csvDateTime(s.endedAt), s.endedAt == null ? "終了未記録" : "終了記録あり",
      s.activeDurationMs == null ? "" : s.activeDurationMs / 1000, s.startPercent, s.endPercent,
      counts.get(s.id)?.reactions ?? 0, counts.get(s.id)?.comments ?? 0,
      (counts.get(s.id)?.commentDetails ?? [])
        .sort((a, b) => {
          if (a.createdAt === undefined && b.createdAt !== undefined) return 1;
          if (a.createdAt !== undefined && b.createdAt === undefined) return -1;
          return a.createdAt !== undefined && b.createdAt !== undefined ? a.createdAt - b.createdAt : 0;
        })
        .map(event => {
          const position = Number.isInteger(event.targetParagraphIndex) && event.targetParagraphIndex! >= 0
            ? `段落${event.targetParagraphIndex! + 1}`
            : Number.isInteger(event.paragraphIndex) && event.paragraphIndex! >= 0
              ? `旧形式の記録位置${event.paragraphIndex}（${event.layoutMode ?? "レイアウト不明"}）`
              : "位置未記録";
          return `${csvDateTime(event.createdAt)}｜${position}｜${event.reactionEmoji ?? ""}｜${event.reactionComment ?? ""}`;
        })
        .join("\n"),
      counts.get(s.id)?.replies ?? 0, counts.get(s.id)?.replyDeletes ?? 0,
      (counts.get(s.id)?.replyDetails ?? [])
        .sort((a, b) => (a.createdAt ?? Number.MAX_SAFE_INTEGER) - (b.createdAt ?? Number.MAX_SAFE_INTEGER))
        .map(event => `${csvDateTime(event.createdAt)}｜${event.type === "reaction_reply_delete" ? "削除" : "投稿"}｜参加者UID ${event.userId ?? ""}｜返信者 ${event.replyAuthorName ?? ""}｜作品 ${event.workTitle ?? s.title ?? ""}｜読書モード ${event.readerMode ?? s.mode ?? "不明"}｜区切り${Number.isInteger(event.targetParagraphIndex) ? event.targetParagraphIndex! + 1 : "不明"}｜リアクションID ${event.reactionId ?? ""}｜返信ID ${event.replyId ?? ""}｜返信先 ${event.replyReactionAuthorName ?? ""} ${event.replyReactionEmoji ?? ""}｜元コメント ${event.replyReactionComment ?? ""}｜返信内容 ${event.replyComment ?? ""}`)
        .join("\n"), ""]),
  ];
}

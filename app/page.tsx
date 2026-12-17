"use client";

import { parseProofreadText, resolveTextReadingFormat, type TextReadingFormat } from "./text-reading-format";
import ReadingMapReactions, { shouldUseReactionPortal } from "./reading-map-reactions";
import { filterReactionPanelItems } from "./reaction-visibility";
import ReactionReplies from "./reaction-replies";
import { reactionReplyEventDetails, reactionReplyEventDocumentId, type ReactionReplyActivity } from "./reaction-reply-model";
import ReactionModerationMenu, { type ReactionDeletionKind } from "./reaction-moderation-menu";
import ReaderNameBadges from "./reader-name-badges";
import AutoScrollControls from "./auto-scroll-controls";
import ReadingSettingsPanel from "./reading-settings-panel";
import {
  DEFAULT_READER_SETTINGS,
  READER_SETTINGS_KEY,
  READING_BACKGROUND_OPTIONS,
  READING_FONT_FAMILIES,
  getReaderHighlightPalette,
  normalizeReaderSettings,
  type ReaderSettings,
} from "./reading-settings";
import { autoScrollPixelsPerSecond } from "./auto-scroll-speed";
import { useAutoScrollPreferences } from "./use-auto-scroll-preferences";
import { participantColors } from "./participant-colors";
import FriendsPanel from "./friends-panel";
import { normalizeGroupHistoryEntry, sortGroupHistory, type GroupHistoryEntry } from "./group-history";
import GroupWorkSharingPanel from "./group-work-sharing-panel";
import { getSavedSharedWork, prepareSharedTextWork, inspectTextWorkRemoval, removeTextWorkFromLibrary } from "./group-work-sharing";
import { dictionary } from "./dictionary";
import { stories, type StoryKey } from "./stories";
import {
  useEffect,
  useCallback,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type CSSProperties,
} from "react";
import { auth, db } from "./firebase";
import { createPortal } from "react-dom";

import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  setDoc,
  where,
  waitForPendingWrites,
} from "firebase/firestore";

import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  onAuthStateChanged,
  signOut,
  type User,
} from "firebase/auth";

type ReadingGroup = {
  id: string;
  name: string;
  code: string;
  createdBy: string;
  createdAt: number;
  memberIds: string[];
  memberLastSeen: Record<string, number>;
};

type Participant = {
  id: string;
  name: string;
  groupId: string;
  workId: string;
  isReading: boolean;
  readerMode?: ReaderMode;
  paragraphIndex: number;
  joinedAt: number;
  updatedAt: number;
};

type Reaction = {
  id: string;
  storyKey: StoryKey | "";
  groupId: string;
  workId?: string;
  workTitle?: string;
  workAuthor?: string;
  workType?: WorkType;
  sourceUrl?: string;
  emoji: string;
  comment: string;
  paragraphIndex: number;
  participantId: string;
  participantName: string;
  time: string;
  createdAt: number;
  sessionId: string;
  isDeleted: boolean;
  commentDeleted: boolean;
};

type ReaderMode = "reading" | "shared";
type ReadingSessionMode = "solo" | "shared";

type ReadingSession = {
  id: string;
  userId: string;
  username: string;
  workId: string;
  workType: WorkType;
  title: string;
  author: string;
  sourceUrl: string;
  mode: ReadingSessionMode;
  groupId: string;
  groupName: string;
  startedAt: number;
  lastSeenAt: number;
  endedAt: number | null;
  startParagraphIndex: number;
  endParagraphIndex: number;
  startPercent: number;
  endPercent: number;
  readingUnitsLength: number;
  activeDurationMs: number;
  inactiveDurationMs: number;
  reactionCount: number;
  layoutMode: LayoutMode;
  autoScrollUsed: boolean;
  viewportWidth: number;
  viewportHeight: number;
  orientation: "portrait" | "landscape";
  readerSettings: ReaderSettings;
};

type ReadingEventType =
  | "reading_start"
  | "reading_end"
  | "position"
  | "reaction"
  | "visibility_hidden"
  | "visibility_visible"
  | "layout_change"
  | "auto_scroll_on"
  | "auto_scroll_off"
  | "reader_mode_shared"
  | "reader_mode_solo"
  | "bookmark_add"
  | "bookmark_delete"
  | "bookmark_jump"
  | "dictionary_lookup"
  | "reader_name_display"
  | "reaction_display"
  | "reaction_reply_post"
  | "reaction_reply_delete"
  | "moderation_delete"
  | "reading_backtrack"
  | "readhead_move"
  | "auto_scroll_speed_change"
  | "viewport_change"
  | "reading_settings_change";

type ReadingEventDetails = {
  workId?: string;
  action?: string;
  fromParagraphIndex?: number;
  toParagraphIndex?: number;
  targetParagraphIndex?: number;
  movementDistance?: number;
  bookmarkSlot?: number;
  lookupStartedAt?: number;
  lookupEndedAt?: number;
  operationStartedAt?: number;
  operationEndedAt?: number;
  durationMs?: number;
  targetUserId?: string;
  targetPosition?: number;
  reactionId?: string;
  senderId?: string;
  recipientId?: string;
  firstDisplay?: boolean;
  speed?: number;
  speedBefore?: number;
  speedAfter?: number;
  hiddenAt?: number;
  resumedAt?: number;
  hiddenDurationMs?: number;
  fromMode?: ReadingSessionMode;
  toMode?: ReadingSessionMode;
  fromLayout?: LayoutMode;
  toLayout?: LayoutMode;
  viewportWidth?: number;
  viewportHeight?: number;
  previousViewportWidth?: number;
  previousViewportHeight?: number;
  orientation?: "portrait" | "landscape";
  previousOrientation?: "portrait" | "landscape";
  changedSettings?: Array<keyof ReaderSettings>;
  settingsBefore?: ReaderSettings;
  settingsAfter?: ReaderSettings;
  reactionEmoji?: string;
  reactionComment?: string;
  replyId?: string;
  replyComment?: string;
  replyAuthorName?: string;
  replyReactionAuthorName?: string;
  replyReactionEmoji?: string;
  replyReactionComment?: string;
  scopeWorkId?: string;
  workTitle?: string;
  readerMode?: ReaderMode;
  featureVersion?: string;
  deletionTargetType?: "reaction" | "reaction_comment" | "reply";
  deletionTargetId?: string;
  deletionActorId?: string;
  deletionActorName?: string;
  originalAuthorId?: string;
  deletionKind?: string;
  isAdminAction?: boolean;
};

type ReadingEventContext = {
  sessionId?: string;
  paragraphIndex?: number;
  percent?: number;
  layoutMode?: LayoutMode;
  groupId?: string;
  createdAt?: number;
  eventDocumentId?: string;
};

type ReadingEvent = {
  sessionId: string;
  userId: string;
  type: ReadingEventType;
  createdAt: number;
  paragraphIndex: number;
  percent: number;
  layoutMode: LayoutMode;
  groupId: string;
} & ReadingEventDetails;
type LayoutMode = "normal" | "grouped" | "horizontal";
type LoadMode = "preset" | "url" | "text";
type WorkType = "preset" | "url" | "text";

type CurrentWork = {
  workId: string;
  type: WorkType;
  title: string;
  author: string;
  sourceUrl: string;
};

type Paragraph = {
  preserveWhitespace?: boolean;
  text: string;
  isHeading?: boolean;
};

type ReadingUnit = {
  unitIndex: number;
  paragraphIndex: number;
  groupIndexInParagraph: number;
  firstSentence: string;
  secondSentence: string;
  html: string;
  isHeading?: boolean;
};

type ReadingProgress = {
  storyKey: StoryKey;
  layoutMode: LayoutMode;
  currentParagraphIndex: number;
  scrollLeft: number;
  scrollTop?: number;
  readingUnitsLength: number;
  savedAt: number;
};

type UserReadingProgress = {
  docId?: string;
  userId: string;
  username: string;
  workId: string;
  workType: WorkType;
  title: string;
  author: string;
  sourceUrl: string;
  storyKey: StoryKey | "";
  layoutMode: LayoutMode;
  currentParagraphIndex: number;
  readingUnitsLength: number;
  percent: number;
  scrollLeft: number;
  scrollTop: number;
  bookmarks: (number | null)[];
  updatedAt: number;
};

type StoryProgressSummary = {
  percent: number;
  savedAt: number;
  layoutMode: LayoutMode;
};

type LastReadingState = {
  workType: WorkType;
  workId: string;
  storyKey: StoryKey | "";
  sourceUrl: string;
  title: string;
  author: string;
  layoutMode: LayoutMode;
  currentParagraphIndex: number;
  readingUnitsLength: number;
  scrollLeft: number;
  scrollTop: number;
  savedAt: number;
};

const MAX_PARTICIPANTS = 3;
const GROUP_HEARTBEAT_INTERVAL_MS = 10 * 1000;
const GROUP_MEMBER_TIMEOUT_MS = 30 * 1000;
const ACTIVE_LIMIT_MS = 5 * 60 * 1000;

const PARTICIPANT_ID_KEY = "sharedReadingParticipantId_v10";
const PARTICIPANT_JOINED_AT_KEY = "sharedReadingParticipantJoinedAt_v10";

// v4にして、過去に残った7%・3%などの古い保存データは読まない。
const READING_PROGRESS_KEY_PREFIX = "sharedReadingProgress_v4";
const LAST_READING_STATE_KEY = "sharedReadingLastState_v4";

function isStoryKey(value: unknown): value is StoryKey {
  return typeof value === "string" && value in stories;
}

function getAozoraCanonicalInfo(sourceUrl: string) {
  try {
    const url = new URL(sourceUrl);
    if (!url.hostname.endsWith("aozora.gr.jp")) return null;

    const cardMatch = url.pathname.match(/^\/cards\/([^/]+)\/card(\d+)\.html$/);
    if (cardMatch) {
      const [, authorId, workNumber] = cardMatch;
      return {
        workId: `aozora_${authorId}_${workNumber}`,
        cardUrl: `https://www.aozora.gr.jp/cards/${authorId}/card${workNumber}.html`,
      };
    }

    const fileMatch = url.pathname.match(
      /^\/cards\/([^/]+)\/files\/(\d+)(?:_[^/]*)?\.html$/,
    );
    if (fileMatch) {
      const [, authorId, workNumber] = fileMatch;
      return {
        workId: `aozora_${authorId}_${workNumber}`,
        cardUrl: `https://www.aozora.gr.jp/cards/${authorId}/card${workNumber}.html`,
      };
    }
  } catch {
    return null;
  }

  return null;
}

function getCanonicalSourceUrl(sourceUrl: string) {
  return getAozoraCanonicalInfo(sourceUrl)?.cardUrl ?? sourceUrl;
}

function createUrlWorkId(sourceUrl: string) {
  const canonicalInfo = getAozoraCanonicalInfo(sourceUrl);
  if (canonicalInfo) return canonicalInfo.workId;

  return `url_${btoa(encodeURIComponent(sourceUrl))
    .replaceAll("=", "")
    .replaceAll("+", "-")
    .replaceAll("/", "_")}`;
}

function createPresetWorkId(storyKey: StoryKey) {
  return `preset_${storyKey}`;
}

function createTextWorkId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return `text_${crypto.randomUUID()}`;
  }

  return `text_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

function createPresetWork(storyKey: StoryKey): CurrentWork {
  const story = stories[storyKey];

  return {
    workId: createPresetWorkId(storyKey),
    type: "preset",
    title: story.title,
    author: story.author,
    sourceUrl: "textFile" in story ? story.textFile : storyKey,
  };
}

function getFallbackCurrentWork(storyKey: StoryKey): CurrentWork {
  return createPresetWork(storyKey);
}

function getReadingProgressKey(
  userId: string,
  storyKey: StoryKey,
  layoutMode: LayoutMode,
) {
  return `${READING_PROGRESS_KEY_PREFIX}_${userId}_${storyKey}_${layoutMode}`;
}

function getDisplayPercent(index: number, count: number) {
  if (count <= 1) return 0;

  // スクロール位置の自動判定だけで「完読」にはしない。
  // 完読ボタンを実装するまでは、最終位置でも最大99%として扱う。
  return Math.min(99, Math.round((index / (count - 1)) * 100));
}

function saveLastReadingState(
  userId: string,
  work: CurrentWork,
  storyKey: StoryKey | "",
  layoutMode: LayoutMode,
  currentParagraphIndex: number,
  readingUnitsLength: number,
  scrollLeft: number,
  scrollTop: number,
) {
  if (typeof window === "undefined" || !userId) return;

  const state: LastReadingState = {
    workType: work.type,
    workId: work.workId,
    storyKey,
    sourceUrl: work.sourceUrl,
    title: work.title,
    author: work.author,
    layoutMode,
    currentParagraphIndex,
    readingUnitsLength,
    scrollLeft,
    scrollTop,
    savedAt: Date.now(),
  };

  localStorage.setItem(
    `${LAST_READING_STATE_KEY}_${userId}`,
    JSON.stringify(state),
  );
}

function loadLastReadingState(userId: string) {
  if (typeof window === "undefined" || !userId) return null;

  const rawState = localStorage.getItem(
    `${LAST_READING_STATE_KEY}_${userId}`,
  );
  if (!rawState) return null;

  try {
    const state = JSON.parse(rawState) as LastReadingState;

    if (state.workType !== "preset" && state.workType !== "url") return null;
    if (typeof state.workId !== "string" || !state.workId) return null;
    if (typeof state.sourceUrl !== "string") return null;
    if (typeof state.title !== "string") return null;
    if (typeof state.author !== "string") return null;
    if (
      state.workType === "preset" &&
      !isStoryKey(state.storyKey)
    ) {
      return null;
    }
    if (
      state.workType === "url" &&
      state.storyKey !== ""
    ) {
      return null;
    }
    if (
      state.layoutMode !== "normal" &&
      state.layoutMode !== "grouped" &&
      state.layoutMode !== "horizontal"
    ) {
      return null;
    }

    state.currentParagraphIndex = Number(state.currentParagraphIndex ?? 0);
    state.readingUnitsLength = Number(state.readingUnitsLength ?? 0);
    state.scrollLeft = Number(state.scrollLeft ?? 0);
    state.scrollTop = Number(state.scrollTop ?? 0);

    return state;
  } catch (error) {
    console.error("前回読書状態の読み込み失敗", error);
    return null;
  }
}

function writeReadingProgress(
  userId: string,
  storyKey: StoryKey,
  layoutMode: LayoutMode,
  currentParagraphIndex: number,
  readingUnitsLength: number,
  scrollLeft: number,
  scrollTop = 0,
) {
  if (typeof window === "undefined" || !userId) return;
  if (readingUnitsLength <= 0) return;

  const safeIndex = Math.max(
    0,
    Math.min(currentParagraphIndex, readingUnitsLength - 1),
  );

  const progress: ReadingProgress = {
    storyKey,
    layoutMode,
    currentParagraphIndex: safeIndex,
    scrollLeft,
    scrollTop,
    readingUnitsLength,
    savedAt: Date.now(),
  };

  localStorage.setItem(
    getReadingProgressKey(userId, storyKey, layoutMode),
    JSON.stringify(progress),
  );

}

function loadReadingProgressFromStorage(
  userId: string,
  storyKey: StoryKey,
  layoutMode: LayoutMode,
) {
  if (typeof window === "undefined" || !userId) return null;

  const rawProgress = localStorage.getItem(
    getReadingProgressKey(userId, storyKey, layoutMode),
  );

  if (!rawProgress) return null;

  try {
    const progress = JSON.parse(rawProgress) as ReadingProgress;

    if (progress.storyKey !== storyKey) return null;
    if (progress.layoutMode !== layoutMode) return null;
    if (typeof progress.currentParagraphIndex !== "number") return null;

    return progress;
  } catch (error) {
    console.error("読書位置の読み込み失敗", error);
    return null;
  }
}

function loadProgressSummaryForStory(userId: string, storyKey: StoryKey) {
  if (typeof window === "undefined") return null;

  const summaries = (["normal", "grouped", "horizontal"] as LayoutMode[])
    .map((mode) => {
      const progress = loadReadingProgressFromStorage(userId, storyKey, mode);
      if (!progress) return null;

      const length = Math.max(1, Number(progress.readingUnitsLength || 1));
      const safeIndex = Math.max(
        0,
        Math.min(Number(progress.currentParagraphIndex || 0), length - 1),
      );
      const percent = getDisplayPercent(safeIndex, length);

      // 先頭は未読扱い。3%や7%のような古い初期表示はv4では読まない。
      if (safeIndex <= 0 || percent <= 0) return null;

      return {
        percent,
        savedAt: Number(progress.savedAt || 0),
        layoutMode: mode,
      } satisfies StoryProgressSummary;
    })
    .filter((item): item is StoryProgressSummary => item !== null)
    .sort((a, b) => b.savedAt - a.savedAt);

  return summaries[0] ?? null;
}

function loadAllStoryProgressSummaries(userId: string) {
  if (typeof window === "undefined" || !userId) {
    return {} as Partial<Record<StoryKey, StoryProgressSummary>>;
  }

  return Object.keys(stories).reduce(
    (summaryMap, key) => {
      const storyKey = key as StoryKey;
      const summary = loadProgressSummaryForStory(userId, storyKey);

      if (summary) {
        summaryMap[storyKey] = summary;
      }

      return summaryMap;
    },
    {} as Partial<Record<StoryKey, StoryProgressSummary>>,
  );
}

function createSessionId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }

  return `${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

function createParticipantId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }

  return `participant-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function getPercent(index: number, count: number) {
  if (count <= 0) return 0;

  return Math.round(((index + 1) / count) * 100);
}

function getMapPercent(index: number, count: number) {
  if (count <= 1) return 0;

  return Math.round((index / (count - 1)) * 100);
}

function getDisplayName(name: string) {
  const trimmedName = name.trim();

  if (!trimmedName) return "名前なし";
  if (trimmedName.length <= 5) return trimmedName;

  return `${trimmedName.slice(0, 5)}…`;
}

function normalizeParticipant(
  raw: Record<string, unknown>,
  id: string,
): Participant {
  const now = Date.now();

  return {
    id,
    name: typeof raw.name === "string" ? raw.name : "",
    groupId: typeof raw.groupId === "string" ? raw.groupId : "",
    workId: typeof raw.workId === "string" ? raw.workId : "",
    isReading: raw.isReading === true,
    readerMode: raw.readerMode === "reading" ? "reading" : "shared",
    paragraphIndex: Number(raw.paragraphIndex ?? 0),
    joinedAt: Number(raw.joinedAt ?? now),
    updatedAt: Number(raw.updatedAt ?? 0),
  };
}

function createGroupCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

  return Array.from({ length: 6 }, () => {
    return chars[Math.floor(Math.random() * chars.length)];
  }).join("");
}

function currentTimeMillis() {
  return Date.now();
}

function normalizeReadingGroup(
  raw: Record<string, unknown>,
  id: string,
): ReadingGroup {
  return {
    id,
    name: typeof raw.name === "string" ? raw.name : "",
    code: typeof raw.code === "string" ? raw.code : "",
    createdBy: typeof raw.createdBy === "string" ? raw.createdBy : "",
    createdAt: Number(raw.createdAt ?? 0),
    memberIds: Array.isArray(raw.memberIds)
      ? raw.memberIds.filter(
          (value): value is string => typeof value === "string",
        )
      : typeof raw.createdBy === "string" && raw.createdBy !== ""
        ? [raw.createdBy]
        : [],
    memberLastSeen:
      raw.memberLastSeen &&
      typeof raw.memberLastSeen === "object" &&
      !Array.isArray(raw.memberLastSeen)
        ? Object.fromEntries(
            Object.entries(raw.memberLastSeen).filter(
              ([, value]) => typeof value === "number",
            ),
          )
        : {},
  };
}

function normalizeReaction(raw: Record<string, unknown>, id: string): Reaction {
  return {
    id,
    storyKey:
      typeof raw.storyKey === "string" ? (raw.storyKey as StoryKey) : "",
    groupId: typeof raw.groupId === "string" ? raw.groupId : "",
    workId: typeof raw.workId === "string" ? raw.workId : undefined,
    workTitle: typeof raw.workTitle === "string" ? raw.workTitle : undefined,
    workAuthor: typeof raw.workAuthor === "string" ? raw.workAuthor : undefined,
    workType:
      raw.workType === "preset" ||
      raw.workType === "url" ||
      raw.workType === "text"
        ? raw.workType
        : undefined,
    sourceUrl: typeof raw.sourceUrl === "string" ? raw.sourceUrl : undefined,
    emoji: typeof raw.emoji === "string" ? raw.emoji : "👍",
    comment: typeof raw.comment === "string" ? raw.comment : "",
    paragraphIndex: Number(raw.paragraphIndex ?? 0),
    participantId:
      typeof raw.participantId === "string" ? raw.participantId : "",
    participantName:
      typeof raw.participantName === "string"
        ? raw.participantName
        : "名前なし",
    time: typeof raw.time === "string" ? raw.time : "",
    createdAt: Number(raw.createdAt ?? 0),
    sessionId: typeof raw.sessionId === "string" ? raw.sessionId : "",
    isDeleted: raw.isDeleted === true,
    commentDeleted: raw.commentDeleted === true,
  };
}

function normalizeUserReadingProgress(
  raw: Record<string, unknown>,
): UserReadingProgress {
  const rawLayoutMode = raw.layoutMode;
  const layoutMode: LayoutMode =
    rawLayoutMode === "grouped" || rawLayoutMode === "horizontal"
      ? rawLayoutMode
      : "normal";

  const rawWorkType = raw.workType;
  const workType: WorkType =
    rawWorkType === "url"
      ? "url"
      : rawWorkType === "text"
        ? "text"
        : "preset";

  const rawStoryKey = raw.storyKey;
  const storyKey = isStoryKey(rawStoryKey) ? rawStoryKey : "";

  return {
    userId: typeof raw.userId === "string" ? raw.userId : "",
    username: typeof raw.username === "string" ? raw.username : "名前なし",
    workId:
      workType === "url" && typeof raw.sourceUrl === "string"
        ? createUrlWorkId(raw.sourceUrl)
        : typeof raw.workId === "string"
          ? raw.workId
          : "",
    workType,
    title: typeof raw.title === "string" ? raw.title : "作品名なし",
    author: typeof raw.author === "string" ? raw.author : "作者不明",
    sourceUrl:
      typeof raw.sourceUrl === "string"
        ? getCanonicalSourceUrl(raw.sourceUrl)
        : "",
    storyKey,
    layoutMode,
    currentParagraphIndex: Number(raw.currentParagraphIndex ?? 0),
    readingUnitsLength: Number(raw.readingUnitsLength ?? 0),
    percent: Number(raw.percent ?? 0),
    scrollLeft: Number(raw.scrollLeft ?? 0),
    scrollTop: Number(raw.scrollTop ?? 0),
    bookmarks: (() => {
      const rawBookmarks = raw.bookmarks;

      if (!Array.isArray(rawBookmarks)) {
        return [null, null, null, null];
      }

      return [0, 1, 2, 3].map((index) => {
        const value = rawBookmarks[index];

        return typeof value === "number" && Number.isFinite(value)
          ? Math.max(0, Math.floor(value))
          : null;
      });
    })(),
    updatedAt: Number(raw.updatedAt ?? 0),
  };
}

function formatUpdatedAt(timestamp: number) {
  if (!timestamp) return "未保存";

  return new Intl.DateTimeFormat("ja-JP", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(timestamp));
}

function convertAozoraRuby(text: string) {
  let converted = text;

  converted = converted.replace(
    /｜([^《》]+)《([^《》]+)》/g,
    "<ruby>$1<rt>$2</rt></ruby>",
  );

  converted = converted.replace(
    /([一-龠々〆ヵヶ]+)《([^《》]+)》/g,
    "<ruby>$1<rt>$2</rt></ruby>",
  );

  return converted;
}

function highlightDictionaryWords(text: string) {
  let result = text;

  Object.keys(dictionary).forEach((word) => {
    result = result.replaceAll(
      word,
      `<button class="dict-word" data-word="${word}">${word}</button>`,
    );
  });

  return result;
}

function normalizeScannedJapaneseText(text: string) {
  return (
    text
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      .replace(/[ \t]+/g, " ")

      // OCRでよく入る「文 字 の 間 の 空 白」を削除
      .replace(/([ぁ-んァ-ヶ一-龠々ー])[ \t]+(?=[ぁ-んァ-ヶ一-龠々ー])/g, "$1")

      // 句読点・カッコ周りの空白を整理
      .replace(/\s+([、。！？!?）」』】）])/g, "$1")
      .replace(/([「『【（])\s+/g, "$1")

      // 英数字も、OCRで1文字ずつ空いたものだけ軽く戻す
      .replace(/([A-Za-z])[ \t]+(?=[A-Za-z])/g, "$1")
      .replace(/([0-9])[ \t]+(?=[0-9])/g, "$1")
  );
}

function normalizeForCompare(text: string) {
  return text
    .replace(/\s+/g, "")
    .replace(/[　]/g, "")
    .replace(/[「」『』【】（）()]/g, "")
    .replace(/[‐－―ー]/g, "-")
    .toLowerCase()
    .trim();
}

const HEADING_MAX_LENGTH = 30;
const HEADING_EXCLUDED_MARKS = /[、。！？!?「」『』【】（）()]/;
const SENTENCE_END_MARKS = /[。！？!?」』】）)]$/;
const KANJI_NUMERAL_PATTERN = /^[一二三四五六七八九十百千]+$/;

function normalizeHeadingText(line: string) {
  const trimmedLine = line.trim();

  // 数字のみ、または「一」「二」などの漢数字のみの行は章番号・節番号として扱う。
  if (/^\d+$/.test(trimmedLine) || KANJI_NUMERAL_PATTERN.test(trimmedLine)) {
    return trimmedLine;
  }

  // 「5武藤澄香」「5 武藤澄香」のような行は、表示上だけ数字と文字を分ける。
  const numberedHeading = trimmedLine.match(/^(\d+)\s*(\S(?:.*\S)?)$/);
  if (numberedHeading) {
    const headingBody = numberedHeading[2].replace(/\s+/g, "");
    return `${numberedHeading[1]} ${headingBody}`;
  }

  return trimmedLine.replace(/\s+/g, " ");
}

function isChapterHeading(line: string) {
  const trimmedLine = line.trim();
  if (!trimmedLine) return false;

  // 第1章 / 第１章 / 第2章 萌から推しへ /
  // 第３章ループものから転生ものへ、など。
  if (
    /^第[0-9０-９一二三四五六七八九十百千]+[章話節編部](?:[　 ]*[^、。！？!?「」『』【】（）()]*)?$/.test(
      trimmedLine,
    )
  ) {
    return true;
  }

  // まえがき・あとがき・終章。
  if (
    /^(まえがき|あとがき|終章)(?:[　 —―ー～〜:：].*)?$/.test(
      trimmedLine,
    )
  ) {
    return true;
  }

  // 独立行の「1」「2」「10」や、青空文庫の「一」「二」などの章・節番号。
  // PDF照合済みTXTではノンブルを除外し、本文の節番号を独立行に残している。
  if (/^[0-9０-９]+$/.test(trimmedLine) || KANJI_NUMERAL_PATTERN.test(trimmedLine)) {
    return true;
  }

  // 「5 武藤澄香」のような
  // 「数字 + 短い名前・見出し」の独立行。
  //
  // 数字の直後に年・月・人などの単位が来る本文や、
  // 句読点・括弧を含む文章は除外する。
  const numberedShortHeading = trimmedLine.match(
    /^(\d{1,3})[　 ]+([^、。！？!?「」『』【】（）()0-9]{1,12})$/,
  );

  if (numberedShortHeading) {
    const headingBody = numberedShortHeading[2].trim();

    const looksLikeNumericBody =
      /^(?:年|月|日|歳|人|回|個|円|時|分|秒|ページ|％|%)/.test(
        headingBody,
      );

    if (!looksLikeNumericBody) {
      return true;
    }
  }

  // OCR本では
  // 「22 IM961Sで主人公の装備品...」
  // 「10001000 投稿件数...」
  // のような図表内文字があるため、
  // 数字から始まるだけでは見出し扱いしない。

  return false;
}

function uprightVerticalDigits(html: string) {
  // Only decorate text nodes: keep generated ruby/button tags, attributes and entities intact.
  return html
    .split(/(<(?:[^>"']|"[^"]*"|'[^']*')*>|&(?:#\d+|#x[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);)/g)
    .map((part, index) =>
      index % 2 === 1
        ? part
        // One horizontal 1em cell per digit keeps upright glyphs from overlapping in vertical lines.
        : part.replace(/[0-9]/g, '<span style="display: inline-block; writing-mode: horizontal-tb; text-orientation: upright; inline-size: 1em; block-size: 1em; line-height: 1em; letter-spacing: normal; text-align: center; vertical-align: baseline">$&</span>'),
    )
    .join("");
}

function decorateText(text: string, vertical = false) {
  const rubyConverted = convertAozoraRuby(text);
  const decorated = highlightDictionaryWords(rubyConverted);
  return vertical ? uprightVerticalDigits(decorated) : decorated;
}

function preserveAozoraEmphasis(line: string) {
  return line.replace(
    /([^［］]+?)［＃「([^」]+)」に傍点］/g,
    (match, before: string, emphasized: string) => {
      if (!before.endsWith(emphasized)) return match;

      const normalText = before.slice(0, -emphasized.length);

      return `${normalText}<span class="aozora-emphasis">${emphasized}</span>`;
    },
  );
}

function preserveAozoraSubscript(line: string) {
  return line.replace(
    /([^［］]+?)［＃「([^」]+)」は下付き小文字］/g,
    (match, before: string, subscript: string) => {
      if (!before.endsWith(subscript)) return match;

      const normalText = before.slice(0, -subscript.length);

      return `${normalText}<sub class="aozora-subscript">${subscript}</sub>`;
    },
  );
}

function stripAozoraNotes(line: string) {
  // ［＃〜］は字下げ・傍点・外字説明などの入力者注なので、本文表示からは外す。
  return preserveAozoraSubscript(
    preserveAozoraEmphasis(line),
  ).replace(/［＃.*?］/g, "");
}

function removeAozoraGuideBlock(text: string) {
  // 青空文庫冒頭の「テキスト中に現れる記号について」の説明ブロックを除去する。
  return text.replace(/-{5,}[\s\S]*?-{5,}/g, "\n");
}

function cleanAozoraText(
  text: string,
  title: string,
  author: string,
  textSource: "aozora" | "ocr" = "aozora",
): Paragraph[] {
  const unifiedText = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");

  // 「底本：」以降は青空文庫の書誌情報なので、読書本文には使わない。
  const beforeBibliography = unifiedText.split("底本：")[0];

  const withoutGuideBlock = removeAozoraGuideBlock(beforeBibliography);

  // txtの1行目はタイトル、2行目は著者として扱い、本文には絶対に表示しない。
  // 3行目以降だけを本文処理の対象にする。
  const bodyLines = withoutGuideBlock.split("\n").slice(2);

  const titleKey = normalizeForCompare(title);
  const authorKey = normalizeForCompare(author);

  const rawLines = bodyLines
    .map((line) => normalizeScannedJapaneseText(stripAozoraNotes(line)).trim())
    .filter(Boolean);

  const paragraphs: Paragraph[] = [];
  let buffer = "";

  const flushBuffer = () => {
    const trimmed = buffer.trim();
    if (!trimmed) return;

    // Paragraph.text はHTML化しない。文分割が壊れないように、生テキストのまま持つ。
    paragraphs.push({
      text: trimmed,
    });

    buffer = "";
  };

  const shouldRemoveDuplicatedTitleOrAuthor = (line: string, index: number) => {
    const key = normalizeForCompare(line);

    if (!key) return true;

    // OCRで本の冒頭に混入した著者名の英字表記は本文に表示しない。
    // 先頭付近だけを対象にし、本文中の英字には影響させない。
    if (
      index <= 8 &&
      /^(?:m+i+yake\s*kaho|miyake\s*kaho)$/i.test(
        line.replace(/[　 _.-]/g, ""),
      )
    ) {
      return true;
    }

    if (isChapterHeading(line)) return false;

    // 1・2行目はすでに削除しているが、青空文庫などで本文側に再出現する場合だけ除外する。
    if (titleKey && key === titleKey) return true;
    if (authorKey && key === authorKey) return true;

    // 先頭付近だけ、タイトル＋著者がくっついた行も除外する。
    if (index <= 8) {
      const titleAndAuthor = `${titleKey}${authorKey}`;
      const authorAndTitle = `${authorKey}${titleKey}`;

      if (titleAndAuthor && key === titleAndAuthor) return true;
      if (authorAndTitle && key === authorAndTitle) return true;

      if (
        titleKey &&
        authorKey &&
        key.includes(titleKey) &&
        key.includes(authorKey) &&
        key.length <= titleKey.length + authorKey.length + 4
      ) {
        return true;
      }
    }

    return false;
  };

  rawLines.forEach((originalLine, index) => {
    if (shouldRemoveDuplicatedTitleOrAuthor(originalLine, index)) return;

    let line = originalLine;

    /*
      子見出しと本文が同じ行にくっついた場合にも対応する。
      例: 5武藤澄香「なんかあったかいものでも飲む？」
      → 見出し「5 武藤澄香」と本文「「なんか...」」に分ける。
    */
    const headingWithBody = line.match(
      /^(\d+)\s*([^、。！？!?「」『』【】（）()\d]{1,30})(?=「|『)/,
    );

    if (headingWithBody) {
      const headingNumber = headingWithBody[1];
      const headingBody = headingWithBody[2].trim();

      // 「2005年に『〜』」「3人が『〜』」などの通常文は
      // 番号付き見出しとして扱わない。
      const looksLikeNormalNumericSentence =
        /^(?:年|月|日|歳|人|回|個|円|時|分|秒|ページ|％|%)/.test(
          headingBody,
        );

      if (!looksLikeNormalNumericSentence) {
        flushBuffer();

        const headingText = normalizeHeadingText(
          `${headingNumber} ${headingBody}`,
        );

        paragraphs.push({
          text: headingText,
          isHeading: true,
        });

        // 見出しの後ろに続いている本文は、
        // 見出しとは完全に別のParagraphとして確定する。
        const remainingBody = line
          .slice(headingWithBody[0].length)
          .trim();

        if (remainingBody) {
          paragraphs.push({
            text: remainingBody,
          });
        }

        return;
      }
    }

    if (isChapterHeading(line)) {
      flushBuffer();

      paragraphs.push({
        text: normalizeHeadingText(line),
        isHeading: true,
      });

      return;
    }

    buffer += line;

    // OCR由来の途中改行は無視し、文末らしい記号で終わったら段落として確定する。
    if (SENTENCE_END_MARKS.test(line)) {
      flushBuffer();
    }
  });

  flushBuffer();

  return paragraphs;
}

const SENTENCE_TERMINATOR_CHARS = new Set(["。"]);
const SENTENCE_CLOSING_MARKS = new Set(["」", "』", "】", "）", ")"]);

function splitIntoSentences(rawText: string, preserveWhitespace = false) {
  const trimmedText = preserveWhitespace ? rawText : rawText.trim();

  if (!trimmedText) return [];

  const sentences: string[] = [];
  let buffer = "";

  const pushSentence = () => {
    const sentence = preserveWhitespace ? buffer : buffer.trim();

    if (sentence) {
      sentences.push(sentence);
    }

    buffer = "";
  };

  for (let index = 0; index < trimmedText.length; index += 1) {
    const char = trimmedText[index];
    buffer += char;

    if (SENTENCE_TERMINATOR_CHARS.has(char)) {
      // 文末記号の直後に閉じ括弧が続く場合は、同じ文に含める。
      while (
        index + 1 < trimmedText.length &&
        SENTENCE_CLOSING_MARKS.has(trimmedText[index + 1])
      ) {
        index += 1;
        buffer += trimmedText[index];
      }

      pushSentence();
      continue;
    }

  }

  if (preserveWhitespace && buffer && !buffer.trim() && sentences.length) {
    sentences[sentences.length - 1] += buffer;
  } else if (buffer.trim()) {
    pushSentence();
  }

  return sentences;
}

function buildReadingUnits(paragraphs: Paragraph[]) {
  const units: ReadingUnit[] = [];
  let unitIndex = 0;

  paragraphs.forEach((paragraph, paragraphIndex) => {
    if (paragraph.isHeading) {
      units.push({
        unitIndex,
        paragraphIndex,
        groupIndexInParagraph: 0,
        firstSentence: paragraph.text,
        secondSentence: "",
        html: paragraph.text,
        isHeading: true,
      });

      unitIndex += 1;
      return;
    }

    const sentences = splitIntoSentences(paragraph.text, paragraph.preserveWhitespace);

    for (
      let sentenceIndex = 0;
      sentenceIndex < sentences.length;
      sentenceIndex += 2
    ) {
      const firstSentence = sentences[sentenceIndex] ?? "";
      const secondSentence = sentences[sentenceIndex + 1] ?? "";

      units.push({
        unitIndex,
        paragraphIndex,
        groupIndexInParagraph: Math.floor(sentenceIndex / 2),
        firstSentence,
        secondSentence,
        html: `${firstSentence}${secondSentence}`,
      });

      unitIndex += 1;
    }
  });

  return units;
}

const AOZORA_WORKER_URL =
  "https://reta-aozora.reta-aozora.workers.dev";

type LoadedAozoraText = {
  title: string;
  author: string;
  rawText: string;
  sourceUrl: string;
};

type RegisteredUrlWork = {
  workId: string;
  title: string;
  author: string;
  sourceUrl: string;
};

type RegisteredTextWork = {
  workId: string;
  title: string;
  author: string;
};

type StoredTextWork = {
  readingFormat?: TextReadingFormat;
  workId: string;
  type: "text";
  title: string;
  author: string;
  sourceUrl: string;
  rawText: string;
  ownerId: string;
  updatedAt: number;
};

type AozoraSearchBook = {
  id: string;
  title: string;
  author: string;
  cardUrl: string;
  htmlUrl: string;
  firstLine: string;
  characters: number;
  updatedAt: string;
};

const RECENT_AOZORA_BOOKS_KEY = "sharedReadingRecentAozoraBooks_v1";
const AOZORA_BOOK_API_URL = "https://api.bungomail.com/v0/books";

async function fetchWithFallback(url: string) {
  const workerUrl =
    `${AOZORA_WORKER_URL}?url=${encodeURIComponent(url)}`;

  try {
    const response = await fetch(workerUrl);

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    return response;
  } catch (error) {
    console.error("Aozora Worker fetch failed", error);

    throw new Error(
      "青空文庫の取得に失敗しました。時間をおいて再試行してください",
    );
  }
}

async function fetchTextThroughProxy(url: string) {
  const response = await fetchWithFallback(url);
  const buffer = await response.arrayBuffer();

  const contentType =
    response.headers.get("content-type")?.toLowerCase() ?? "";

  if (
    contentType.includes("charset=utf-8") ||
    contentType.includes("charset=utf8")
  ) {
    return new TextDecoder("utf-8").decode(buffer);
  }

  if (
    contentType.includes("shift_jis") ||
    contentType.includes("shift-jis") ||
    contentType.includes("sjis")
  ) {
    return new TextDecoder("shift_jis").decode(buffer);
  }

  const utf8Text = new TextDecoder("utf-8").decode(buffer);

  if (
    /charset\s*=\s*["']?utf-?8/i.test(utf8Text)
  ) {
    return utf8Text;
  }

  return new TextDecoder("shift_jis").decode(buffer);
}

async function fetchJsonThroughProxy<T>(url: string): Promise<T> {
  const response = await fetchWithFallback(url);
  return (await response.json()) as T;
}

function normalizeAozoraBook(
  rawBook: Record<string, unknown>,
): AozoraSearchBook {
  const title = String(rawBook["作品名"] ?? "青空文庫作品");
  const author = String(rawBook["姓名"] ?? "作者不明");
  const id = String(rawBook["作品ID"] ?? `${title}-${author}`);

  return {
    id,
    title,
    author,
    cardUrl: String(rawBook["図書カードURL"] ?? ""),
    htmlUrl: String(rawBook["XHTML/HTMLファイルURL"] ?? ""),
    firstLine: String(rawBook["書き出し"] ?? ""),
    characters: Number(rawBook["文字数"] ?? 0),
    updatedAt: String(rawBook["最終更新日"] ?? ""),
  };
}

function escapeAozoraSearchPattern(keyword: string) {
  return keyword.replace(/[\/]/g, "").trim();
}

async function searchAozoraBooks(keyword: string) {
  const safeKeyword = keyword.trim().replace(/[\/]/g, "");
  if (!safeKeyword) return [];

  const rawSearchUrl = `${AOZORA_BOOK_API_URL}?作品名=/${encodeURIComponent(safeKeyword)}/&limit=12`;

  const proxyUrl = `https://api.allorigins.win/raw?url=${encodeURIComponent(rawSearchUrl)}`;

  const response = await fetch(proxyUrl);

  if (!response.ok) {
    throw new Error(`検索に失敗しました: ${response.status}`);
  }

  const data = await response.json();

  return (data.books ?? [])
    .map(normalizeAozoraBook)
    .filter((book: AozoraSearchBook) => book.cardUrl || book.htmlUrl);
}

function loadRecentAozoraBooksFromStorage() {
  if (typeof window === "undefined") return [] as AozoraSearchBook[];

  try {
    const rawBooks = localStorage.getItem(RECENT_AOZORA_BOOKS_KEY);
    if (!rawBooks) return [];

    const books = JSON.parse(rawBooks) as AozoraSearchBook[];
    return Array.isArray(books) ? books.slice(0, 6) : [];
  } catch {
    return [];
  }
}

function saveRecentAozoraBooksToStorage(books: AozoraSearchBook[]) {
  if (typeof window === "undefined") return;

  localStorage.setItem(
    RECENT_AOZORA_BOOKS_KEY,
    JSON.stringify(books.slice(0, 6)),
  );
}

function getAbsoluteAozoraUrl(href: string, baseUrl: string) {
  return new URL(href, baseUrl).toString();
}

function extractXhtmlUrlFromCard(cardHtml: string, cardUrl: string) {
  const documentObject = new DOMParser().parseFromString(cardHtml, "text/html");
  const links = Array.from(documentObject.querySelectorAll("a"));

  const xhtmlLink = links.find((link) => {
    const href = link.getAttribute("href") ?? "";
    const label = link.textContent ?? "";

    return (
      href.includes("files/") &&
      href.endsWith(".html") &&
      label.includes("XHTML")
    );
  });

  const fallbackHtmlLink = links.find((link) => {
    const href = link.getAttribute("href") ?? "";
    return href.includes("files/") && href.endsWith(".html");
  });

  const targetHref =
    xhtmlLink?.getAttribute("href") ?? fallbackHtmlLink?.getAttribute("href");

  if (!targetHref) return null;

  return getAbsoluteAozoraUrl(targetHref, cardUrl);
}

function decodeHtmlEntity(text: string) {
  if (typeof document === "undefined") {
    return text
      .replace(/&nbsp;/g, " ")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&amp;/g, "&")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'");
  }

  const textarea = document.createElement("textarea");
  textarea.innerHTML = text;
  return textarea.value;
}

function stripHtmlTags(html: string) {
  return decodeHtmlEntity(html.replace(/<[^>]+>/g, "")).trim();
}

function convertRubyHtmlToAozoraNotation(html: string) {
  return html.replace(/<ruby[^>]*>([\s\S]*?)<\/ruby>/gi, (_, rubyInner) => {
    const withoutRp = rubyInner.replace(/<rp[^>]*>[\s\S]*?<\/rp>/gi, "");
    const rt = stripHtmlTags(
      withoutRp.match(/<rt[^>]*>([\s\S]*?)<\/rt>/i)?.[1] ?? "",
    );

    const base = stripHtmlTags(
      withoutRp
        .replace(/<rt[^>]*>[\s\S]*?<\/rt>/gi, "")
        .replace(/<rb[^>]*>/gi, "")
        .replace(/<\/rb>/gi, ""),
    );

    if (!base || !rt) return base || rt;

    return `｜${base}《${rt}》`;
  });
}

function htmlToPlainAozoraBody(mainHtml: string) {
  return decodeHtmlEntity(
    convertRubyHtmlToAozoraNotation(mainHtml)
      .replace(/<br\s*\/?\s*>/gi, "\n")
      .replace(/<\/p>/gi, "\n")
      .replace(/<div[^>]*>/gi, "\n")
      .replace(/<\/div>/gi, "\n")
      .replace(/<[^>]+>/g, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim(),
  );
}

function parseAozoraXhtml(html: string, sourceUrl: string): LoadedAozoraText {
  const documentObject = new DOMParser().parseFromString(html, "text/html");

  const title =
    documentObject.querySelector("h1.title")?.textContent?.trim() ||
    documentObject.querySelector("title")?.textContent?.trim() ||
    "青空文庫作品";

  const author =
    documentObject.querySelector("h2.author")?.textContent?.trim() ||
    "作者不明";

  const mainTextElement = documentObject.querySelector(".main_text");

  if (!mainTextElement) {
    throw new Error("本文部分が見つかりませんでした");
  }

  const body = htmlToPlainAozoraBody(mainTextElement.innerHTML);

  return {
    title,
    author,
    rawText: `${title}\n${author}\n${body}`,
    sourceUrl,
  };
}

async function loadAozoraTextFromUrl(url: string): Promise<LoadedAozoraText> {
  let parsedUrl: URL;

  try {
    parsedUrl = new URL(url.trim());
  } catch {
    throw new Error("URLの形式が正しくありません");
  }

  if (!parsedUrl.hostname.endsWith("aozora.gr.jp")) {
    throw new Error("青空文庫のURLだけ対応しています");
  }

  let targetUrl = parsedUrl.toString();

  if (targetUrl.includes("/card")) {
    const cardHtml = await fetchTextThroughProxy(targetUrl);
    const xhtmlUrl = extractXhtmlUrlFromCard(cardHtml, targetUrl);

    if (!xhtmlUrl) {
      throw new Error("図書カードからXHTML版のリンクを見つけられませんでした");
    }

    targetUrl = xhtmlUrl;
  }

  const html = await fetchTextThroughProxy(targetUrl);
  return parseAozoraXhtml(html, targetUrl);
}

export default function Home() {
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [isResearcherAdmin, setIsResearcherAdmin] = useState(false);
  const [authChecked, setAuthChecked] = useState(false);
  const [showSplash, setShowSplash] = useState(true);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setShowSplash(false);
    }, 3000);

    return () => window.clearTimeout(timer);
  }, []);

  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [loginName, setLoginName] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [authError, setAuthError] = useState("");
  const [isAuthLoading, setIsAuthLoading] = useState(false);
  const [sessionChecked, setSessionChecked] = useState(false);
  const sessionIdRef = useRef("");

  const [readerMode, setReaderMode] = useState<ReaderMode>("reading");
  const readerModeRef = useRef<ReaderMode>("reading");
  const [soloLibraryOpen, setSoloLibraryOpen] = useState(false);
  useEffect(() => { setSoloLibraryOpen(false); }, [authUser?.uid]);

  const [layoutMode, setLayoutMode] = useState<LayoutMode>("normal");

  const [loadMode, setLoadMode] = useState<LoadMode>("preset");

  const [aozoraUrl, setAozoraUrl] = useState("");
  const [aozoraSearchQuery, setAozoraSearchQuery] = useState("");
  const [aozoraSearchResults, setAozoraSearchResults] = useState<
    AozoraSearchBook[]
  >([]);
  const [recentAozoraBooks, setRecentAozoraBooks] = useState<
    AozoraSearchBook[]
  >([]);
  const [registeredUrlWorks, setRegisteredUrlWorks] = useState<
    RegisteredUrlWork[]
  >([]);
  const [registeredTextWorks, setRegisteredTextWorks] = useState<
    RegisteredTextWork[]
  >([]);
  const [ownedTextWorkId, setOwnedTextWorkId] = useState<string | null>(null);
  const [isDeletingTextWork, setIsDeletingTextWork] = useState(false);
  const [textDeleteError, setTextDeleteError] = useState("");
  const deletingTextWorkIdRef = useRef<string | null>(null);
  const deletedTextWorkIdsRef = useRef(new Set<string>());
  const isTextWorkSaveBlocked = (workId: string) =>
    deletingTextWorkIdRef.current === workId || deletedTextWorkIdsRef.current.has(workId);
  const [textReadingFormat, setTextReadingFormat] = useState<TextReadingFormat>("legacy");
  const [textUploadTitle, setTextUploadTitle] = useState("");
  const [textUploadAuthor, setTextUploadAuthor] = useState("");
  const [textUploadContent, setTextUploadContent] = useState("");
  const [textUploadFileName, setTextUploadFileName] = useState("");
  const [isSavingTextWork, setIsSavingTextWork] = useState(false);
  const [textUploadError, setTextUploadError] = useState("");
  const [customTitle, setCustomTitle] = useState("");
  const [customAuthor, setCustomAuthor] = useState("");
  const [isLoadingAozora, setIsLoadingAozora] = useState(false);
  const [isSearchingAozora, setIsSearchingAozora] = useState(false);
  const [aozoraLoadError, setAozoraLoadError] = useState("");

  const [participantId, setParticipantId] = useState("");
  const [joinedAt, setJoinedAt] = useState(0);
  const [username, setUsername] = useState("");

  const [currentGroup, setCurrentGroup] = useState<ReadingGroup | null>(null);
  const [groupName, setGroupName] = useState("");
  const [groupCode, setGroupCode] = useState("");
  const [groupError, setGroupError] = useState("");
  const [groupHistory, setGroupHistory] = useState<GroupHistoryEntry[]>([]);
  const [groupHistoryError, setGroupHistoryError] = useState("");
  const [groupHistoryBusyId, setGroupHistoryBusyId] = useState("");

  const [participants, setParticipants] = useState<Participant[]>([]);
  const [reactions, setReactions] = useState<Reaction[]>([]);
  const [selectedReactionSelection, setSelectedReactionSelection] = useState<{
    scopeKey: string;
    anchorIndex: number;
    paragraphIndexes: number[];
  } | null>(null);
  const [userReadingProgresses, setUserReadingProgresses] = useState<
    UserReadingProgress[]
  >([]);

  const [selectedStory, setSelectedStory] = useState<StoryKey>("wagahai");
  const [hasSelectedWork, setHasSelectedWork] = useState(false);
  const [isLibraryPickerOpen, setIsLibraryPickerOpen] = useState(false);
  const hasSelectedWorkRef = useRef(false);
  const [currentWork, setCurrentWork] = useState<CurrentWork>(() =>
    createPresetWork("wagahai"),
  );

  const [paragraphs, setParagraphs] = useState<Paragraph[]>([]);
  const [currentParagraphIndex, setCurrentParagraphIndex] = useState(0);

  const [selectedWord, setSelectedWord] = useState("");
  const [searchWord, setSearchWord] = useState("");
  const [wikiMeaning, setWikiMeaning] = useState("");
  const [isSearchingMeaning, setIsSearchingMeaning] = useState(false);

  const [reactionEmoji, setReactionEmoji] = useState("👍");
  const [reactionComment, setReactionComment] = useState("");

  const [isAutoScroll, setIsAutoScroll] = useState(false);
  const [readerSettings, setReaderSettings] = useState<ReaderSettings>(DEFAULT_READER_SETTINGS);
  const readerSettingsRef = useRef(readerSettings);
  const [readerSettingsLoaded, setReaderSettingsLoaded] = useState(false);

  useEffect(() => {
    try {
      const storedSettings = window.localStorage.getItem(READER_SETTINGS_KEY);
      if (storedSettings) {
        const settings = normalizeReaderSettings(JSON.parse(storedSettings));
        readerSettingsRef.current = settings;
        setReaderSettings(settings);
      }
    } catch (error) {
      console.warn("読書設定を読み込めませんでした", error);
    } finally {
      setReaderSettingsLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (!readerSettingsLoaded) return;
    try {
      window.localStorage.setItem(READER_SETTINGS_KEY, JSON.stringify(readerSettings));
    } catch (error) {
      console.warn("読書設定を保存できませんでした", error);
    }
  }, [readerSettings, readerSettingsLoaded]);

  useEffect(() => () => {
    if (readerSettingsApplyTimerRef.current !== null) window.clearTimeout(readerSettingsApplyTimerRef.current);
    if (readerSettingsGuardTimerRef.current !== null) window.clearTimeout(readerSettingsGuardTimerRef.current);
  }, []);
  const { speed: autoSpeed, presets: autoPresets, syncMessage: autoSpeedSyncMessage, changeSpeed: changeAutoSpeed, changePresets: changeAutoPresets } = useAutoScrollPreferences(authUser?.uid);
  const [readingProgressNotice, setReadingProgressNotice] = useState("");
  const [returnIndex, setReturnIndex] = useState<number | null>(null);

  // 作品内でいつでも戻れる読書位置。最大4か所。
  const [bookmarks, setBookmarks] = useState<(number | null)[]>([
    null,
    null,
    null,
    null,
  ]);

  // Firestore保存や連続操作では、常に最新の読書位置を参照する。
  const bookmarksRef = useRef<(number | null)[]>([
    null,
    null,
    null,
    null,
  ]);

  const [mobilePanel, setMobilePanel] = useState<
    "controls" | "reaction" | "search" | "more" | null
  >(null);
  const [isImmersive, setIsImmersive] = useState(false);
  const [isTabletPortrait, setIsTabletPortrait] = useState(false);
  const [isImmersiveAutoSettingsOpen, setIsImmersiveAutoSettingsOpen] = useState(false);
  const [storyProgressSummaries, setStoryProgressSummaries] = useState<
    Partial<Record<StoryKey, StoryProgressSummary>>
  >({});

  useEffect(() => {
    const media = window.matchMedia(
      "(min-width: 640px) and (max-width: 1024px) and (orientation: portrait) and (any-pointer: coarse)",
    );
    const update = () => setIsTabletPortrait(media.matches);
    update();
    if (typeof media.addEventListener === "function") {
      media.addEventListener("change", update);
      return () => media.removeEventListener("change", update);
    }
    media.addListener(update);
    return () => media.removeListener(update);
  }, []);

  // オート時はマーカーを飛ばさず、読書面を少しずつ横へ流す。
  // 数字を大きくすると速くなる。
  const AUTO_SCROLL_SPEED =
    layoutMode === "grouped"
      ? autoScrollPixelsPerSecond(autoSpeed) * 1.7
      : layoutMode === "horizontal"
        ? autoScrollPixelsPerSecond(autoSpeed) * 2.2
        : autoScrollPixelsPerSecond(autoSpeed);

  const paragraphRefs = useRef<(HTMLDivElement | null)[]>([]);
  const isSubmittingReactionRef = useRef(false);
  const currentParagraphIndexRef = useRef(0);
  const pendingImmersiveIndexRef = useRef<number | null>(null);
  const usernameRef = useRef("");
  const selectedStoryRef = useRef<StoryKey>("wagahai");
  const currentWorkRef = useRef<CurrentWork>(createPresetWork("wagahai"));
  const pendingResumeProgressRef = useRef<UserReadingProgress | null>(null);
  const pendingFreshStartWorkIdRef = useRef<string | null>(null);
  const layoutModeRef = useRef<LayoutMode>("normal");
  const readingUnitsLengthRef = useRef(0);
    // 実験用の読書ログを管理する。
  const readingSessionIdRef = useRef<string | null>(null);
  const [mobileSessionPending, setMobileSessionPending] = useState(false);
  const [mobileSessionError, setMobileSessionError] = useState<string | null>(null);
  const [readingSessionVersion, setReadingSessionVersion] = useState(0);
  const readingSessionStartedAtRef = useRef<number | null>(null);
  const readingSessionLastActiveAtRef = useRef<number | null>(null);
  const lastPositionLogAtRef = useRef(0);
  const readingSessionHiddenAtRef = useRef<number | null>(null);
  const readingSessionInactiveDurationRef = useRef(0);
  const displayedReactionIdsRef = useRef(new Set<string>());
  const activeVisibleNameKeysRef = useRef(new Set<string>());
  const lastDictionaryActionRef = useRef<{ word: string; position: number; time: number } | null>(null);
  const backtrackCandidateStartRef = useRef<number | null>(null);
  const lastBacktrackLoggedAtRef = useRef(0);
  const autoScrollStartedAtRef = useRef<number | null>(null);
  const autoScrollRecordedForSessionRef = useRef(false);
  const autoScrollSpeedRef = useRef(autoSpeed);
  const pendingAutoScrollSpeedChangeRef = useRef<{
    sessionId: string;
    startedAt: number;
    fromPosition: number;
    speedBefore: number;
    speedAfter: number;
    timer: ReturnType<typeof setTimeout> | null;
  } | null>(null);
  const pendingReaderSettingsChangeRef = useRef<{
    sessionId: string;
    startedAt: number;
    fromPosition: number;
    settingsBefore: ReaderSettings;
    settingsAfter: ReaderSettings;
    groupId: string;
    workId: string;
    layoutMode: LayoutMode;
    timer: ReturnType<typeof setTimeout> | null;
  } | null>(null);
  const readerSettingsApplyTimerRef = useRef<number | null>(null);
  const readerSettingsGuardTimerRef = useRef<number | null>(null);
  const didLoadLastReadingStateRef = useRef(false);
  const isRestoringProgressRef = useRef(false);
  const textLoadRequestIdRef = useRef(0);
  const progressNoticeTimerRef = useRef<number | null>(null);
  const readingAreaRef = useRef<HTMLDivElement | null>(null);
  const isProgrammaticScrollRef = useRef(false);
  const scrollFrameRef = useRef<number | null>(null);
  // Safariはリロード後に遅れてscrollイベントを発生させることがある。
  // この時刻までは中央判定・自動保存を完全に停止し、保存位置を固定する。
  const restoreGuardUntilRef = useRef(0);
  // リロード直後はブラウザの自動スクロール復元やDOM再配置による
  // scrollイベントを読書操作として扱わない。
  const isInitialProgressResolvedRef = useRef(false);
  const isPageLeavingRef = useRef(false);
  // 実際に復元・操作が完了した最後の安全な位置。終了時はこの値を保存する。
  const lastStableParagraphIndexRef = useRef(0);

  // モード切替時は、読書単位番号ではなく「段落番号」を基準に位置を引き継ぐ。
  // 通常段落・2文グループ・横書きでは読書単位の見え方が違うため、
  // unitIndexをそのまま使うと別の場所へ飛ぶことがある。
  const layoutSwitchTargetRef = useRef<{
    targetMode: LayoutMode;
    paragraphIndex: number;
  } | null>(null);

  const readingUnits = useMemo(() => {
    return buildReadingUnits(paragraphs);
  }, [paragraphs]);

  const readingUnitsByParagraph = useMemo(() => {
    const map = new Map<number, ReadingUnit[]>();

    readingUnits.forEach((unit) => {
      const current = map.get(unit.paragraphIndex) ?? [];
      current.push(unit);
      map.set(unit.paragraphIndex, current);
    });

    return map;
  }, [readingUnits]);

  const currentReadingUnit = readingUnits[currentParagraphIndex];

  const activeParagraphIndex = currentReadingUnit?.paragraphIndex ?? 0;
  const activeReaderBackground = READING_BACKGROUND_OPTIONS.find(
    option => option.value === readerSettings.background,
  ) ?? READING_BACKGROUND_OPTIONS[1];
  const activeHighlightPalette = getReaderHighlightPalette(
    readerSettings.background,
    readerSettings.highlightColor,
  );
  const highlightIsVisible = readerSettings.highlightColor !== "none";
  const readerContentStyle = {
    "--reader-font-family": READING_FONT_FAMILIES[readerSettings.font],
    "--reader-font-size": `${readerSettings.fontSizePx}px`,
    "--reader-text-color": activeReaderBackground.text,
    "--reader-line-spacing": String(readerSettings.lineSpacing),
    "--reader-letter-spacing": String(readerSettings.letterSpacing),
    "--reader-paragraph-spacing": String(readerSettings.paragraphSpacing),
    "--reader-highlight-fill": highlightIsVisible
      ? `rgba(${activeHighlightPalette.fillRgb}, ${readerSettings.highlightOpacity})`
      : "transparent",
    "--reader-highlight-line": highlightIsVisible ? activeHighlightPalette.line : "transparent",
    "--reader-highlight-marker-opacity": highlightIsVisible
      ? String(Math.min(1, readerSettings.highlightOpacity / DEFAULT_READER_SETTINGS.highlightOpacity)
        * (layoutMode === "normal" ? 1 : 0.95))
      : "0",
    backgroundColor: activeReaderBackground.color,
    color: activeReaderBackground.text,
  } as CSSProperties;

  const colorsForParticipant = (id: string) => participantColors(
    currentGroup?.memberIds ?? [], participantId || authUser?.uid || "", id,
  );
  const participantBadgeStyle = (id: string) => {
    const colors = colorsForParticipant(id);
    if (readerSettings.background === "dark") {
      return {
        backgroundColor: "#333333",
        borderColor: colors.border,
        color: "#FFFFFF",
      };
    }
    if (id === participantId) return undefined;
    return { backgroundColor: colors.background, borderColor: colors.border, color: colors.text };
  };

  const activeParticipants = useMemo(() => {
    const now = Date.now();

    return participants.filter((participant) => {
      const isSelf = participant.id === participantId;

      if (isSelf) {
        return participant.name.trim() !== "";
      }

      return (
        now - participant.updatedAt < ACTIVE_LIMIT_MS &&
        participant.name.trim() !== ""
      );
    });
  }, [participants, participantId]);

  const admittedParticipants = useMemo(() => {
    const self = activeParticipants.find(
      (participant) => participant.id === participantId,
    );

    const others = activeParticipants.filter(
      (participant) => participant.id !== participantId,
    );

    if (!self) {
      return others.slice(0, MAX_PARTICIPANTS);
    }

    return [self, ...others].slice(0, MAX_PARTICIPANTS);
  }, [activeParticipants, participantId]);

  const visibleParticipants = useMemo(() => {
    return admittedParticipants.filter(
      (participant) =>
        participant.workId === currentWork.workId &&
        participant.isReading,
    );
  }, [admittedParticipants, currentWork.workId]);

  const isAdmitted = useMemo(() => {
    return admittedParticipants.some(
      (participant) => participant.id === participantId,
    );
  }, [admittedParticipants, participantId]);

  const visibleReactions = useMemo(() => {
    if (!currentGroup) {
      return [];
    }

    return reactions
      .filter((reaction) => reaction.groupId === currentGroup.id)
      .filter((reaction) => !reaction.isDeleted)
      .filter((reaction) => {
        if (reaction.workId) {
          return reaction.workId === currentWork?.workId;
        }

        return (
          currentWork?.type === "preset" && reaction.storyKey === selectedStory
        );
      })
      .sort((a, b) => b.createdAt - a.createdAt);
  }, [reactions, selectedStory, currentWork, currentGroup]);

  const reactionPanelItems = useMemo(() => {
    return filterReactionPanelItems(visibleReactions, {
      currentUserId: authUser?.uid ?? "",
      readerMode,
      currentReadingUnitIndex: currentParagraphIndex,
    });
  }, [
    visibleReactions,
    currentParagraphIndex,
    authUser?.uid,
    readerMode,
  ]);

  const useReactionPortal = shouldUseReactionPortal(isImmersive, isTabletPortrait);
  const reactionCardScopeKey = `${authUser?.uid ?? ""}:${currentGroup?.id ?? ""}:${currentWork.workId}:${selectedStory}:${layoutMode}:${readerMode}`;
  const selectedReactionIndexes = selectedReactionSelection?.scopeKey === reactionCardScopeKey
    ? selectedReactionSelection.paragraphIndexes
    : null;
  const handleReactionSelectionChange = useCallback((selection: { anchorIndex: number; paragraphIndexes: number[] } | null) => {
    setSelectedReactionSelection(selection === null ? null : {
      scopeKey: reactionCardScopeKey,
      anchorIndex: selection.anchorIndex,
      paragraphIndexes: selection.paragraphIndexes,
    });
  }, [reactionCardScopeKey]);

  useEffect(() => {
    setSelectedReactionSelection(null);
  }, [authUser?.uid, currentGroup?.id, currentWork.workId, selectedStory, layoutMode, readerMode]);

  const selectedPortalReactions = useMemo(() => {
    if (!useReactionPortal || readerMode !== "shared" || selectedReactionIndexes === null) return [];
    const selectedIndexes = new Set(selectedReactionIndexes);
    return visibleReactions.filter(reaction =>
      selectedIndexes.has(reaction.paragraphIndex)
      && reaction.paragraphIndex <= currentParagraphIndex,
    );
  }, [
    useReactionPortal,
    readerMode,
    selectedReactionIndexes,
    visibleReactions,
    currentParagraphIndex,
  ]);

  const createLoginEmail = (username: string) => {
    const safeName = username.trim().toLowerCase();

    return `${encodeURIComponent(safeName)}@shared-reading.local`;
  };

  const saveGroupHistory = async (group: ReadingGroup) => {
    if (!authUser) return;
    try {
      await setDoc(
        doc(db, "groupMembershipHistory", authUser.uid, "groups", group.id),
        {
          groupId: group.id,
          name: group.name,
          code: group.code,
          createdAt: group.createdAt,
          lastJoinedAt: currentTimeMillis(),
        },
        { merge: true },
      );
      setGroupHistoryError("");
    } catch (error) {
      // Group membership is already committed. A history write failure must not
      // turn a successful create/join into a failed join or roll it back.
      console.error("グループ参加履歴の保存失敗", error);
      setGroupHistoryError("参加は完了しましたが、グループ履歴を保存できませんでした。");
    }
  };

  const handleDeleteGroupHistory = async (entry: GroupHistoryEntry) => {
    if (!authUser) return;
    setGroupHistoryError("");
    try {
      await deleteDoc(doc(db, "groupMembershipHistory", authUser.uid, "groups", entry.groupId));
    } catch (error) {
      console.error("グループ履歴の削除失敗", error);
      setGroupHistoryError("このグループの履歴を削除できませんでした。");
    }
  };

  const handleRejoinGroupHistory = async (entry: GroupHistoryEntry) => {
    if (groupHistoryBusyId) return;
    setGroupHistoryBusyId(entry.groupId);
    setGroupHistoryError("");
    try {
      await handleJoinGroup(entry.code, entry.groupId);
    } finally {
      setGroupHistoryBusyId("");
    }
  };

  const handleCreateGroup = async () => {
    if (!authUser) {
      setGroupError("ログインしてください");
      return;
    }

    const trimmedName = groupName.trim();

    if (!trimmedName) {
      setGroupError("グループ名を入力してください");
      return;
    }

    setGroupError("");

    try {
      let createdGroup: ReadingGroup | null = null;

      for (let attempt = 0; attempt < 10; attempt += 1) {
        const code = createGroupCode();

        const sharingConfig = await getDocFromServer(doc(db, "groupSharingAccess", "config"));
        const secureGroups = sharingConfig.data()?.enabled === true;
        if (secureGroups) {
          const invitation = await getDocFromServer(doc(db, "groupInvites", code));
          if (invitation.exists()) continue;
        } else {
          const groupSnapshot = await getDocs(query(collection(db, "groups"), where("code", "==", code)));
          if (!groupSnapshot.empty) continue;
        }

        const groupRef = doc(collection(db, "groups"));
        const group: ReadingGroup = {
          id: groupRef.id,
          name: trimmedName,
          code,
          createdBy: authUser.uid,
          createdAt: Date.now(),
          memberIds: [authUser.uid],
          memberLastSeen: {
            [authUser.uid]: Date.now(),
          },
        };

        const groupData = {
          name: group.name,
          code: group.code,
          createdBy: group.createdBy,
          createdAt: group.createdAt,
          memberIds: group.memberIds,
          memberLastSeen: group.memberLastSeen,
        };
        if (secureGroups) {
          const invitationRef = doc(db, "groupInvites", code);
          await runTransaction(db, async transaction => {
            const invitation = await transaction.get(invitationRef);
            if (invitation.exists()) throw new Error("参加コードが重複しました。もう一度お試しください。");
            transaction.set(groupRef, groupData);
            transaction.set(invitationRef, { groupId: groupRef.id });
          });
        } else {
          await setDoc(groupRef, groupData);
        }

        createdGroup = group;
        break;
      }

      if (!createdGroup) {
        setGroupError("グループコードの生成に失敗しました");
        return;
      }

      if (participantId && joinedAt) {
        const activeWork =
          currentWorkRef.current ??
          getFallbackCurrentWork(selectedStoryRef.current);

        await setDoc(
          doc(db, "participants", participantId),
          {
            name: usernameRef.current || "名前なし",
            userId: authUser.uid,
            groupId: createdGroup.id,
            workId: activeWork.workId,
            isReading: true,
            readerMode: readerModeRef.current,
            paragraphIndex: currentParagraphIndex,
            joinedAt,
            updatedAt: Date.now(),
          },
          { merge: true },
        );
      }

      window.localStorage.setItem(
        `retaCurrentGroup_${authUser.uid}`,
        createdGroup.id,
      );

      setCurrentGroup(createdGroup);
      setGroupCode(createdGroup.code);
      await saveGroupHistory(createdGroup);
    } catch (error) {
      console.error("グループ作成失敗", error);
      setGroupError("グループを作成できませんでした");
    }
  };

  const handleJoinGroup = async (codeOverride?: string, expectedGroupId?: string) => {
    if (!authUser) {
      setGroupError("ログインしてください");
      return;
    }

    const normalizedCode = (codeOverride ?? groupCode).trim().toUpperCase();

    if (!normalizedCode) {
      setGroupError("参加コードを入力してください");
      return;
    }

    setGroupError("");

    try {
      const sharingConfig = await getDocFromServer(doc(db, "groupSharingAccess", "config"));
      const secureGroups = sharingConfig.data()?.enabled === true;
      let groupId: string;
      if (secureGroups) {
        const invitation = await getDocFromServer(doc(db, "groupInvites", normalizedCode));
        if (!invitation.exists() || typeof invitation.data().groupId !== "string") {
          setGroupError("この参加コードのグループは見つかりません");
          return;
        }
        groupId = invitation.data().groupId;
        if (expectedGroupId && groupId !== expectedGroupId) {
          setGroupError("この履歴のグループ情報を確認できません。参加コードで再確認してください。");
          return;
        }
        await setDoc(doc(db, "groupJoinAccess", authUser.uid, "groups", groupId), { code: normalizedCode });
      } else {
        const groupSnapshot = await getDocs(query(collection(db, "groups"), where("code", "==", normalizedCode)));
        if (groupSnapshot.empty) {
          setGroupError("この参加コードのグループは見つかりません");
          return;
        }
        groupId = groupSnapshot.docs[0].id;
        if (expectedGroupId && groupId !== expectedGroupId) {
          setGroupError("この履歴のグループ情報を確認できません。参加コードで再確認してください。");
          return;
        }
      }
      const groupRef = doc(db, "groups", groupId);

      const joinResult = await runTransaction(db, async (transaction) => {
        const freshGroupSnap = await transaction.get(groupRef);

        if (!freshGroupSnap.exists()) {
          return {
            status: "not-found" as const,
            group: null,
          };
        }

        const freshGroup = normalizeReadingGroup(
          freshGroupSnap.data() as Record<string, unknown>,
          freshGroupSnap.id,
        );

        const now = Date.now();

        const activeMemberIds = freshGroup.memberIds.filter((memberId) => {
          const lastSeen = freshGroup.memberLastSeen[memberId] ?? 0;

          return now - lastSeen < GROUP_MEMBER_TIMEOUT_MS;
        });

        const alreadyMember = activeMemberIds.includes(authUser.uid);

        if (
          !alreadyMember &&
          activeMemberIds.length >= MAX_PARTICIPANTS
        ) {
          return {
            status: "full" as const,
            group: null,
          };
        }

        const nextMemberIds = alreadyMember
          ? activeMemberIds
          : [...activeMemberIds, authUser.uid];

        const nextMemberLastSeen = Object.fromEntries(
          nextMemberIds.map((memberId) => [
            memberId,
            memberId === authUser.uid
              ? now
              : freshGroup.memberLastSeen[memberId] ?? now,
          ]),
        );

        transaction.update(groupRef, {
          memberIds: nextMemberIds,
          memberLastSeen: nextMemberLastSeen,
        });

        return {
          status: "ok" as const,
          group: {
            ...freshGroup,
            memberIds: nextMemberIds,
            memberLastSeen: nextMemberLastSeen,
          },
        };
      });

      if (joinResult.status === "full") {
        setGroupError("このグループは3人参加しているため満員です");
        return;
      }

      if (joinResult.status === "not-found" || !joinResult.group) {
        setGroupError("このグループは見つかりません");
        return;
      }

      const group = joinResult.group;

      if (participantId && joinedAt) {
        const activeWork =
          currentWorkRef.current ??
          getFallbackCurrentWork(selectedStoryRef.current);

        await setDoc(
          doc(db, "participants", participantId),
          {
            name: usernameRef.current || "名前なし",
            userId: authUser.uid,
            groupId: group.id,
            workId: activeWork.workId,
            isReading: true,
            readerMode: readerModeRef.current,
            paragraphIndex: currentParagraphIndex,
            joinedAt,
            updatedAt: Date.now(),
          },
          { merge: true },
        );
      }

      window.localStorage.setItem(
        `retaCurrentGroup_${authUser.uid}`,
        group.id,
      );

      setCurrentGroup(group);
      setGroupCode(group.code);
      await saveGroupHistory(group);
    } catch (error) {
      console.error("グループ参加失敗", error);

      setGroupError("グループに参加できませんでした");
    }
  };

  const handleRegister = async () => {
    const username = loginName.trim();

    if (!username) {
      setAuthError("利用者名を入力してください");
      return;
    }

    if (loginPassword.length < 6) {
      setAuthError("パスワードは6文字以上にしてください");
      return;
    }

    setIsAuthLoading(true);
    setAuthError("");

    try {
      const usernameDocRef = doc(db, "usernames", username);
      const usernameSnap = await getDoc(usernameDocRef);

      if (usernameSnap.exists()) {
        setAuthError("この利用者名はすでに使われています");
        return;
      }

      const email = createLoginEmail(username);
      const result = await createUserWithEmailAndPassword(
        auth,
        email,
        loginPassword,
      );

      await setDoc(doc(db, "users", result.user.uid), {
        uid: result.user.uid,
        username,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });

      await setDoc(usernameDocRef, {
        uid: result.user.uid,
        username,
        createdAt: Date.now(),
      });

      // 新規登録直後も通常ログインと同じように
      // このブラウザ用のセッションを作成する。
      const sessionId = createSessionId();
      const sessionStorageKey = `retaActiveSession_${result.user.uid}`;

      await setDoc(
        doc(db, "activeSessions", result.user.uid),
        {
          userId: result.user.uid,
          sessionId,
          updatedAt: Date.now(),
        },
        { merge: true },
      );

      sessionIdRef.current = sessionId;
      window.localStorage.setItem(sessionStorageKey, sessionId);
      setSessionChecked(true);

      setUsername(username);
      usernameRef.current = username;
      setParticipantId(result.user.uid);
    } catch (error) {
      console.error(error);
      setAuthError("新規登録に失敗しました。別の利用者名で試してください");
    } finally {
      setIsAuthLoading(false);
    }
  };

  const handleLogin = async () => {
    const username = loginName.trim();

    if (!username) {
      setAuthError("利用者名を入力してください");
      return;
    }

    if (!loginPassword) {
      setAuthError("パスワードを入力してください");
      return;
    }

    setIsAuthLoading(true);
    setAuthError("");
    setSessionChecked(false);

    let authenticationSucceeded = false;
    try {
      const email = createLoginEmail(username);
      const result = await signInWithEmailAndPassword(
        auth,
        email,
        loginPassword,
      );
      authenticationSucceeded = true;

      const sessionDocRef = doc(db, "activeSessions", result.user.uid);
      const now = Date.now();
      const sessionTimeoutMs = 5 * 60 * 1000;
      const sessionStorageKey = `retaActiveSession_${result.user.uid}`;
      const storedSessionId = window.localStorage.getItem(sessionStorageKey);
      const sessionId = storedSessionId || createSessionId();

      const sessionAcquired = await runTransaction(db, async (transaction) => {
        const sessionSnap = await transaction.get(sessionDocRef);

        if (sessionSnap.exists()) {
          const sessionData = sessionSnap.data();

          const existingSessionId =
            typeof sessionData.sessionId === "string"
              ? sessionData.sessionId
              : "";

          const updatedAt = Number(sessionData.updatedAt ?? 0);

          const isActive =
            existingSessionId !== "" &&
            now - updatedAt < sessionTimeoutMs;

          if (isActive && existingSessionId !== sessionId) {
            return false;
          }
        }

        transaction.set(
          sessionDocRef,
          {
            userId: result.user.uid,
            sessionId,
            updatedAt: now,
          },
          { merge: true },
        );

        return true;
      });

      if (!sessionAcquired) {
        await signOut(auth);

        setAuthError(
          "このアカウントは現在、ほかのブラウザまたは端末で利用中です。先にログアウトしてください",
        );

        return;
      }

      sessionIdRef.current = sessionId;
      window.localStorage.setItem(sessionStorageKey, sessionId);
      setSessionChecked(true);
    } catch (error) {
      console.error(error);
      const errorCode =
        typeof error === "object" && error !== null && "code" in error
          ? String(error.code)
          : "";
      if (authenticationSucceeded) {
        // Authentication succeeded, but ReTA could not establish its required
        // single-browser session. Do not leave an authenticated, half-initialized
        // state for restoreBrowserSession to misreport as a missing local session.
        sessionIdRef.current = "";
        setSessionChecked(false);
        try {
          await signOut(auth);
        } catch (signOutError) {
          console.error("セッション確立失敗後のログアウト失敗", signOutError);
        }
        setAuthError(
          errorCode === "resource-exhausted"
            ? "認証には成功しましたが、Firebaseの利用上限に達したためログイン状態を確認できませんでした。時間をおいて再度お試しください"
            : "認証には成功しましたが、ログイン状態を確認できませんでした。通信状況を確認して、もう一度お試しください",
        );
      } else if (errorCode.includes("quota") || errorCode === "resource-exhausted") {
        setAuthError("Firebaseの利用上限に達したためログインできませんでした。時間をおいて再度お試しください");
      } else {
        setAuthError("利用者名またはパスワードが違います");
      }
    } finally {
      setIsAuthLoading(false);
    }
  };

  const handleLogout = async () => {
    if (participantId) {
      try {
        await deleteDoc(doc(db, "participants", participantId));
      } catch (error) {
        console.error("ログアウト時の参加者削除失敗", error);
      }
    }

    if (authUser && sessionIdRef.current) {
      try {
        const sessionDocRef = doc(db, "activeSessions", authUser.uid);
        const sessionSnap = await getDoc(sessionDocRef);

        if (
          sessionSnap.exists() &&
          sessionSnap.data().sessionId === sessionIdRef.current
        ) {
          await deleteDoc(sessionDocRef);
        }
      } catch (error) {
        console.error("ログアウト時のセッション削除失敗", error);
      }
    }

    if (authUser) {
      window.localStorage.removeItem(`retaActiveSession_${authUser.uid}`);
      window.localStorage.removeItem(`retaCurrentGroup_${authUser.uid}`);
    }

    sessionIdRef.current = "";
    setSessionChecked(false);
    changeAutoScroll(false);

    try {
      await endReadingSession();
    } catch (error) {
      console.error("ログアウト時の読書セッション終了失敗", error);
    }

    await signOut(auth);
  };

  const handleLeaveGroup = async () => {
    if (!authUser || !currentGroup) return;

    try {
      const groupRef = doc(db, "groups", currentGroup.id);

      await runTransaction(db, async (transaction) => {
        const groupSnap = await transaction.get(groupRef);

        if (!groupSnap.exists()) {
          return;
        }

        const group = normalizeReadingGroup(
          groupSnap.data() as Record<string, unknown>,
          groupSnap.id,
        );

        const nextMemberIds = group.memberIds.filter(
          (memberId) => memberId !== authUser.uid,
        );

        const nextMemberLastSeen = Object.fromEntries(
          Object.entries(group.memberLastSeen).filter(
            ([memberId]) => memberId !== authUser.uid,
          ),
        );

        transaction.update(groupRef, {
          memberIds: nextMemberIds,
          memberLastSeen: nextMemberLastSeen,
        });
      });

      if (participantId) {
        await deleteDoc(doc(db, "participants", participantId));
      }

      window.localStorage.removeItem(
        `retaCurrentGroup_${authUser.uid}`,
      );

      setCurrentGroup(null);
      setSoloLibraryOpen(false);
      setMobilePanel(null);
      setGroupName("");
      setGroupCode("");
      setGroupError("");
      setParticipants([]);
    } catch (error) {
      console.error("グループ退会失敗", error);
      setGroupError("グループから退会できませんでした");
    }
  };

  const resetToBeginning = (nextMode: LayoutMode = layoutMode) => {
    const firstIndex = 0;

    setCurrentParagraphIndex(firstIndex);
    currentParagraphIndexRef.current = firstIndex;

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        scrollToFocus(firstIndex, nextMode);
      });
    });
  };

  const getFirstUnitIndexInParagraph = (paragraphIndex: number) => {
    if (readingUnits.length <= 0) return 0;

    const safeParagraphIndex = Math.max(
      0,
      Math.min(paragraphIndex, paragraphs.length - 1),
    );

    const firstUnit =
      readingUnitsByParagraph.get(safeParagraphIndex)?.[0] ?? readingUnits[0];

    return Math.max(0, Math.min(firstUnit.unitIndex, readingUnits.length - 1));
  };

  const changeLayoutModeKeepingPosition = (nextMode: LayoutMode) => {
    if (nextMode === layoutModeRef.current) return;

    if (isAutoScroll) changeAutoScroll(false);
    setReturnIndex(null);

    const fromLayout = layoutModeRef.current;
    const fromPosition = currentParagraphIndexRef.current;

    const currentUnit = readingUnits[currentParagraphIndexRef.current];
    const currentParagraphIndex =
      currentUnit?.paragraphIndex ?? activeParagraphIndex ?? 0;

    layoutSwitchTargetRef.current = {
      targetMode: nextMode,
      paragraphIndex: currentParagraphIndex,
    };

    const targetIndex = getFirstUnitIndexInParagraph(currentParagraphIndex);

    isRestoringProgressRef.current = true;
    isProgrammaticScrollRef.current = true;

    setCurrentParagraphIndex(targetIndex);
    currentParagraphIndexRef.current = targetIndex;
    updateLocalParticipant(targetIndex);

    writeReadingProgress(
      authUser?.uid ?? "",
      selectedStoryRef.current,
      layoutModeRef.current,
      currentParagraphIndexRef.current,
      readingUnits.length,
      readingAreaRef.current?.scrollLeft ?? 0,
      readingAreaRef.current?.scrollTop ?? 0,
    );

    setLayoutMode(nextMode);
layoutModeRef.current = nextMode;

void saveReadingEvent("layout_change", {
  action: "layout_change",
  workId: currentWorkRef.current.workId,
  fromLayout,
  toLayout: nextMode,
  fromParagraphIndex: fromPosition,
  toParagraphIndex: targetIndex,
}, { paragraphIndex: targetIndex }).catch((error) => {
  console.error("レイアウト変更ログ保存失敗", error);
});
  };

  const refreshStoryProgressSummaries = () => {
    setStoryProgressSummaries(
      loadAllStoryProgressSummaries(authUser?.uid ?? ""),
    );
  };

  useEffect(() => {
    if (!authUser) {
      setRegisteredUrlWorks([]);
      return;
    }

    const urlWorks = userReadingProgresses
      .filter(
        (progress) =>
          progress.workType === "url" &&
          progress.workId.trim() !== "" &&
          progress.sourceUrl.trim() !== "",
      )
      .map(
        (progress) =>
          ({
            workId: progress.workId,
            title: progress.title,
            author: progress.author,
            sourceUrl: progress.sourceUrl,
          }) satisfies RegisteredUrlWork,
      )
      .sort((a, b) => a.title.localeCompare(b.title, "ja"));

    setRegisteredUrlWorks(urlWorks);

    const textWorks = userReadingProgresses
      .filter(
        (progress) =>
          progress.workType === "text" &&
          progress.workId.trim() !== "",
      )
      .map(
        (progress) =>
          ({
            workId: progress.workId,
            title: progress.title,
            author: progress.author,
          }) satisfies RegisteredTextWork,
      )
      .sort((a, b) => a.title.localeCompare(b.title, "ja"));

    setRegisteredTextWorks(textWorks);
  }, [authUser, userReadingProgresses]);

  const rememberRecentAozoraBook = (book: AozoraSearchBook) => {
    const nextBooks = [
      book,
      ...recentAozoraBooks.filter((recentBook) => recentBook.id !== book.id),
    ].slice(0, 6);

    setRecentAozoraBooks(nextBooks);
    saveRecentAozoraBooksToStorage(nextBooks);
  };
  const openLoadedAozoraText = (
    loadedText: LoadedAozoraText,
    preferredSourceUrl = loadedText.sourceUrl,
    preservePendingRestore = false,
  ) => {
    const canonicalSourceUrl = getCanonicalSourceUrl(preferredSourceUrl);

    const urlWork: CurrentWork = {
      workId: createUrlWorkId(canonicalSourceUrl),
      type: "url",
      title: loadedText.title,
      author: loadedText.author,
      sourceUrl: canonicalSourceUrl,
    };

    setCurrentWork(urlWork);
    currentWorkRef.current = urlWork;


    if (authUser) {
      void setDoc(
        doc(db, "works", urlWork.workId),
        {
          ...urlWork,
          updatedAt: Date.now(),
        },
        { merge: true },
      ).catch((error) => {
        console.error("URL作品情報の保存失敗", error);
      });
    }

    const cleanedParagraphs = cleanAozoraText(
      loadedText.rawText,
      loadedText.title,
      loadedText.author,
    );

    if (cleanedParagraphs.length === 0) {
      throw new Error("本文を整形できませんでした");
    }

    setCustomTitle(loadedText.title);
    setCustomAuthor(loadedText.author);
    setParagraphs(cleanedParagraphs);
    setSelectedWord("");
    setSearchWord("");
    setWikiMeaning("");
    changeAutoScroll(false);
    setReturnIndex(null);

    paragraphRefs.current = [];

    // 履歴・リロードからの復元時は、ここで0番へ戻したり、
    // 300ms後に復元フラグを解除しない。
    // restoreReadingProgress側が保存位置への移動と復元終了を管理する。
    if (preservePendingRestore) {
      return;
    }

    setCurrentParagraphIndex(0);
    currentParagraphIndexRef.current = 0;

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        scrollToFocus(0, layoutModeRef.current);

        window.setTimeout(() => {
          isRestoringProgressRef.current = false;
          isProgrammaticScrollRef.current = false;
          isInitialProgressResolvedRef.current = true;
          lastStableParagraphIndexRef.current = 0;
        }, 300);
      });
    });
  };

  const openStoredTextWork = async (
    workId: string,
    preservePendingRestore = false,
  ) => {
    if (!authUser) {
      throw new Error("ログインしてください");
    }

    const authorizeReceivedWork = async () => {
      const saved = await getSavedSharedWork(db, authUser.uid, workId);
      if (saved) return saved.ownerId;
      if (!currentGroup) throw new Error("この共有作品を読むには、共有元のグループに参加してください。");
      const shared = await prepareSharedTextWork(db, authUser.uid, currentGroup.id, workId);
      return shared.ownerId;
    };
    let workSnap;
    try {
      workSnap = await getDoc(doc(db, "works", workId));
    } catch (error) {
      if ((error as { code?: string }).code !== "permission-denied") throw error;
      await authorizeReceivedWork();
      workSnap = await getDocFromServer(doc(db, "works", workId));
    }

    if (!workSnap.exists()) {
      throw new Error("TXT作品が見つかりませんでした");
    }

    if (isTextWorkSaveBlocked(workId)) return;
    let data = workSnap.data() as Partial<StoredTextWork>;

    if (data.workId !== workId || data.type !== "text" || typeof data.rawText !== "string") {
      throw new Error("TXT作品のデータが正しくありません");
    }

    if (data.ownerId !== authUser.uid) {
      const permittedOwner = await authorizeReceivedWork();
      // 共有作品はキャッシュだけで開かず、退出・削除後のサーバー権限を確認する。
      const verifiedWork = await getDocFromServer(doc(db, "works", workId));
      if (!verifiedWork.exists()) throw new Error("共有作品が削除されています");
      data = verifiedWork.data() as Partial<StoredTextWork>;
      if (data.ownerId !== permittedOwner) throw new Error("保存・共有情報と作品が一致しません。");
    }
    if (data.workId !== workId || data.type !== "text" || typeof data.rawText !== "string") {
      throw new Error("TXT作品のデータが正しくありません");
    }

    const title =
      typeof data.title === "string" && data.title.trim()
        ? data.title.trim()
        : "作品名なし";

    const author =
      typeof data.author === "string" && data.author.trim()
        ? data.author.trim()
        : "作者不明";

    const textWork: CurrentWork = {
      workId,
      type: "text",
      title,
      author,
      sourceUrl: "",
    };

    const cleanedParagraphs = resolveTextReadingFormat(data.readingFormat) === "proofread-v1"
      ? parseProofreadText(data.rawText)
      : cleanAozoraText(data.rawText, title, author, "ocr");

    if (cleanedParagraphs.length === 0) {
      throw new Error("TXT本文を整形できませんでした");
    }

    textLoadRequestIdRef.current += 1;
    setOwnedTextWorkId(data.ownerId === authUser.uid ? workId : null);
    setTextDeleteError("");
    setLoadMode("text");
    setCurrentWork(textWork);
    currentWorkRef.current = textWork;
    setCustomTitle(title);
    setCustomAuthor(author);
    setParagraphs(cleanedParagraphs);
    setSelectedWord("");
    setSearchWord("");
    setWikiMeaning("");
    changeAutoScroll(false);
    setReturnIndex(null);
    paragraphRefs.current = [];

    if (preservePendingRestore) {
      return;
    }

    setCurrentParagraphIndex(0);
    currentParagraphIndexRef.current = 0;

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        scrollToFocus(0, layoutModeRef.current);

        window.setTimeout(() => {
          isRestoringProgressRef.current = false;
          isProgrammaticScrollRef.current = false;
          isInitialProgressResolvedRef.current = true;
          lastStableParagraphIndexRef.current = 0;
        }, 300);
      });
    });
  };


  const handleDeleteTextWork = async (targetWork?: RegisteredTextWork, reportFailure = false) => {
    const user = auth.currentUser;
    if (!user || user.uid !== authUser?.uid || deletingTextWorkIdRef.current) return;

    const current = currentWorkRef.current;
    const work = targetWork
      ? {
          workId: targetWork.workId,
          type: "text" as const,
          title: targetWork.title,
          author: targetWork.author,
          sourceUrl: "",
        }
      : current;

    if (work.type !== "text" || !work.workId) return;

    deletingTextWorkIdRef.current = work.workId;
    setIsDeletingTextWork(true);
    setTextDeleteError("");

    try {
      await waitForPendingWrites(db);

      const removal = await inspectTextWorkRemoval(db, user.uid, work.workId);
      const message = removal.kind === "owned"
        ? `『${work.title}』の本文を完全に削除しますか？ この作品を共有している場合、元作品を読む人も開けなくなります。相手が自分用に保存したコピーは残ります。この操作は取り消せません。`
        : `『${work.title}』を自分のライブラリ・読書履歴から外しますか？ 自分の読書位置・しおりも消えます。共有元の本文や他の人の作品には影響しません。`;
      if (!window.confirm(message)) return;
      if (auth.currentUser?.uid !== user.uid) throw new Error("ログイン状態が変わりました。再度ログインしてください。");
      await removeTextWorkFromLibrary(db, user.uid, work.workId, removal);

      deletedTextWorkIdsRef.current.add(work.workId);

      setRegisteredTextWorks((works) =>
        works.filter((item) => item.workId !== work.workId),
      );

      setUserReadingProgresses((progresses) =>
        progresses.filter((item) => item.workId !== work.workId),
      );

      if (currentWorkRef.current.workId === work.workId) {
        hasSelectedWorkRef.current = false;
        setHasSelectedWork(false);
        textLoadRequestIdRef.current += 1;
        pendingResumeProgressRef.current = null;
        pendingFreshStartWorkIdRef.current = null;
        layoutSwitchTargetRef.current = null;
        setOwnedTextWorkId(null);

        const emptyWork: CurrentWork = {
          workId: "",
          type: "preset",
          title: "",
          author: "",
          sourceUrl: "",
        };

        currentWorkRef.current = emptyWork;
        setCurrentWork(emptyWork);
        setLoadMode("preset");
        setCustomTitle("");
        setCustomAuthor("");
        setTextUploadTitle("");
        setTextUploadAuthor("");
        setTextUploadContent("");
        setTextUploadFileName("");
        setParagraphs([]);
        paragraphRefs.current = [];
        readingUnitsLengthRef.current = 0;
        currentParagraphIndexRef.current = 0;
        lastStableParagraphIndexRef.current = 0;
        setCurrentParagraphIndex(0);
        bookmarksRef.current = [null, null, null, null];
        setBookmarks([null, null, null, null]);
        setReturnIndex(null);
        changeAutoScroll(false);
        setSelectedWord("");
        setSearchWord("");
        setWikiMeaning("");
        setReadingProgressNotice("");
        restoreGuardUntilRef.current = 0;
        isRestoringProgressRef.current = false;
        isProgrammaticScrollRef.current = false;
        isInitialProgressResolvedRef.current = false;

        if (scrollFrameRef.current !== null) {
          cancelAnimationFrame(scrollFrameRef.current);
        }

        scrollFrameRef.current = null;

        if (progressNoticeTimerRef.current !== null) {
          window.clearTimeout(progressNoticeTimerRef.current);
        }
      }

      try {
        const key = `${LAST_READING_STATE_KEY}_${user.uid}`;
        const saved = window.localStorage.getItem(key);

        if (saved && JSON.parse(saved).workId === work.workId) {
          window.localStorage.removeItem(key);
        }
      } catch (error) {
        console.error(
          "削除作品のローカル読書状態の消去失敗",
          error,
        );
      }
    } catch (error) {
      console.error("TXT作品削除失敗", error);

      setTextDeleteError(
        error instanceof Error
          ? error.message
          : "作品の削除に失敗しました。もう一度お試しください。",
      );
      if (reportFailure) throw error;
    } finally {
      deletingTextWorkIdRef.current = null;
      setIsDeletingTextWork(false);
    }
  };

  const registeredWorkPicker = (
    <div className="relative">
      <button
        type="button"
        onClick={() => setIsLibraryPickerOpen((open) => !open)}
        aria-expanded={isLibraryPickerOpen}
        className="flex w-full items-center justify-between rounded-xl border border-gray-200 bg-white px-4 py-3 text-left text-sm font-bold text-gray-700 transition hover:border-gray-300 hover:bg-[#fffdf8]"
      >
        <span className="min-w-0 flex-1 truncate">
          {hasSelectedWork
            ? currentWork.type === "preset"
              ? `${currentWork.title}${
                  storyProgressSummaries[selectedStory]
                    ? `（${storyProgressSummaries[selectedStory].percent}%）`
                    : "（未読）"
                }`
              : `${currentWork.title} ／ ${currentWork.author}${
                  userReadingProgresses.find(
                    (item) => item.workId === currentWork.workId,
                  )
                    ? `（${
                        userReadingProgresses.find(
                          (item) => item.workId === currentWork.workId,
                        )!.percent
                      }%）`
                    : "（未読）"
                }`
            : "作品を選択してください"}
        </span>

        <span
          aria-hidden="true"
          className={`ml-3 shrink-0 text-xs text-gray-400 transition-transform ${
            isLibraryPickerOpen ? "rotate-180" : ""
          }`}
        >
          ▼
        </span>
      </button>

      {isLibraryPickerOpen && (
        <div className="absolute left-0 right-0 top-full z-50 mt-1 max-h-72 overflow-y-auto rounded-xl border border-gray-200 bg-white shadow-lg">
          {Object.entries(stories).map(([key, story]) => {
            const storyKey = key as StoryKey;
            const progress = storyProgressSummaries[storyKey];

            return (
              <button
                key={`preset:${key}`}
                type="button"
                onClick={() => {
                  setIsLibraryPickerOpen(false);
                  void handleSelectRegisteredWork(`preset:${key}`);
                }}
                className="flex w-full items-center border-b border-gray-100 px-4 py-3 text-left text-sm font-bold text-gray-700 transition last:border-b-0 hover:bg-[#fffaf0]"
              >
                <span className="min-w-0 flex-1 truncate">
                  {story.title}{" "}
                  {progress ? `（${progress.percent}%）` : "（未読）"}
                </span>
              </button>
            );
          })}

          {registeredUrlWorks.map((work) => {
            const progress = userReadingProgresses.find(
              (item) => item.workId === work.workId,
            );

            return (
              <button
                key={`url:${work.workId}`}
                type="button"
                onClick={() => {
                  setIsLibraryPickerOpen(false);
                  void handleSelectRegisteredWork(`url:${work.workId}`);
                }}
                className="flex w-full items-center border-b border-gray-100 px-4 py-3 text-left text-sm font-bold text-gray-700 transition last:border-b-0 hover:bg-[#fffaf0]"
              >
                <span className="min-w-0 flex-1 truncate">
                  {work.title} ／ {work.author}{" "}
                  {progress ? `（${progress.percent}%）` : "（未読）"}
                </span>
              </button>
            );
          })}

          {registeredTextWorks.map((work) => {
            const progress = userReadingProgresses.find(
              (item) => item.workId === work.workId,
            );

            return (
              <div
                key={`text:${work.workId}`}
                className="flex items-center border-b border-gray-100 last:border-b-0 hover:bg-[#fffaf0]"
              >
                <button
                  type="button"
                  onClick={() => {
                    setIsLibraryPickerOpen(false);
                    void handleSelectRegisteredWork(`text:${work.workId}`);
                  }}
                  className="min-w-0 flex-1 px-4 py-3 text-left text-sm font-bold text-gray-700"
                >
                  <span className="block truncate">
                    {work.title} ／ {work.author}{" "}
                    {progress ? `（${progress.percent}%）` : "（未読）"}
                  </span>
                </button>

                <button
                  type="button"
                  aria-label={`『${work.title}』を削除`}
                  title="マイライブラリから削除"
                  disabled={
                    isDeletingTextWork &&
                    deletingTextWorkIdRef.current === work.workId
                  }
                  onClick={(event) => {
                    event.stopPropagation();
                    void handleDeleteTextWork(work);
                  }}
                  className="mr-2 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-base font-medium text-gray-300 transition hover:bg-red-50 hover:text-red-500 disabled:opacity-40"
                >
                  ×
                </button>
              </div>
            );
          })}
        </div>
      )}

      {textDeleteError && (
        <p
          role="alert"
          className="mt-2 rounded-xl bg-red-50 px-3 py-2 text-xs font-bold text-red-600"
        >
          {textDeleteError}
        </p>
      )}
    </div>
  );

  const handleSaveTextWork = async () => {
    if (!authUser) {
      setTextUploadError("ログインしてください");
      return;
    }

    const title = textUploadTitle.trim();
    const author = textUploadAuthor.trim();
    const rawText = textReadingFormat === "proofread-v1"
      ? textUploadContent
      : textUploadContent.trim();

    if (!rawText.trim()) {
      setTextUploadError("TXTファイルを選択してください");
      return;
    }

    if (!title) {
      setTextUploadError("作品名を入力してください");
      return;
    }

    if (!author) {
      setTextUploadError("著者名を入力してください");
      return;
    }

    setIsSavingTextWork(true);
    setTextUploadError("");

    try {
      const workId = createTextWorkId();

      const storedWork: StoredTextWork = {
        readingFormat: textReadingFormat,
        workId,
        type: "text",
        title,
        author,
        sourceUrl: "",
        rawText,
        ownerId: authUser.uid,
        updatedAt: Date.now(),
      };

      await setDoc(doc(db, "works", workId), storedWork);

      const textWork: CurrentWork = {
        workId,
        type: "text",
        title,
        author,
        sourceUrl: "",
      };

      setRegisteredTextWorks((current) =>
        [
          ...current,
          {
            workId,
            title,
            author,
          },
        ].sort((a, b) => a.title.localeCompare(b.title, "ja")),
      );

      setHasSelectedWork(true);
      hasSelectedWorkRef.current = true;

      pendingResumeProgressRef.current = null;
      pendingFreshStartWorkIdRef.current = workId;
      isRestoringProgressRef.current = true;

      setCurrentWork(textWork);
      currentWorkRef.current = textWork;

      await openStoredTextWork(workId, true);

      setTextReadingFormat("legacy");
      setTextUploadContent("");
      setTextUploadFileName("");
      setTextUploadTitle("");
      setTextUploadAuthor("");
    } catch (error) {
      console.error("TXT作品保存失敗", error);

      setTextUploadError(
        error instanceof Error
          ? error.message
          : "TXT作品の保存に失敗しました",
      );
    } finally {
      setIsSavingTextWork(false);
    }
  };


  const handleTextFileChange = async (
    file: File | null,
  ) => {
    if (!file) return;

    setTextUploadError("");

    try {
      const content = await file.text();

      if (!content.trim()) {
        throw new Error("TXTファイルが空です");
      }

      const normalized = content
        .replace(/\r\n/g, "\n")
        .replace(/\r/g, "\n");

      const lines = normalized.split("\n");

      setTextUploadContent(normalized);
      setTextUploadFileName(file.name);

      if (!textUploadTitle.trim() && lines[0]?.trim()) {
        setTextUploadTitle(lines[0].trim());
      }

      if (!textUploadAuthor.trim() && lines[1]?.trim()) {
        setTextUploadAuthor(lines[1].trim());
      }
    } catch (error) {
      console.error("TXT読み込み失敗", error);

      setTextUploadError(
        error instanceof Error
          ? error.message
          : "TXTファイルを読み込めませんでした",
      );
    }
  };


  const handleSearchAozoraBooks = async () => {
    const keyword = aozoraSearchQuery.trim();

    if (!keyword) {
      setAozoraLoadError("検索したい作品名を入力してください");
      return;
    }

    setIsSearchingAozora(true);
    setAozoraLoadError("");

    try {
      const books = await searchAozoraBooks(keyword);
      setAozoraSearchResults(books);

      if (books.length === 0) {
        setAozoraLoadError(
          "作品が見つかりませんでした。表記を少し変えて検索してください",
        );
      }
    } catch (error) {
      console.error(error);
      const message =
        error instanceof Error ? error.message : "青空文庫の検索に失敗しました";

      setAozoraLoadError(
        message === "Load failed" || message === "Failed to fetch"
          ? "検索に失敗しました。通信状況を確認して、もう一度試してください"
          : message,
      );
    } finally {
      setIsSearchingAozora(false);
    }
  };

  const handleOpenAozoraBook = async (book: AozoraSearchBook) => {
    const targetUrl = book.cardUrl || book.htmlUrl;

    if (!targetUrl) {
      setAozoraLoadError("この作品のURLが見つかりませんでした");
      return;
    }

    setHasSelectedWork(true);
    hasSelectedWorkRef.current = true;
    setIsLoadingAozora(true);
    setAozoraLoadError("");
    isRestoringProgressRef.current = true;

    try {
      const loadedText = await loadAozoraTextFromUrl(targetUrl);
      const canonicalSourceUrl = getCanonicalSourceUrl(
        book.cardUrl || targetUrl,
      );

      const workId = createUrlWorkId(canonicalSourceUrl);
      const savedProgress = await loadReadingProgressFromFirestore(workId);

      if (savedProgress) {
        pendingResumeProgressRef.current = savedProgress;
        pendingFreshStartWorkIdRef.current = null;
        setLayoutMode(savedProgress.layoutMode);
        layoutModeRef.current = savedProgress.layoutMode;
      } else {
        pendingResumeProgressRef.current = null;
        pendingFreshStartWorkIdRef.current = workId;
      }

      if (
  readingSessionIdRef.current &&
  currentWorkRef.current.workId !== workId
) {
  await endReadingSession();
}


      openLoadedAozoraText(loadedText, canonicalSourceUrl, true);
      setAozoraUrl(canonicalSourceUrl);
      rememberRecentAozoraBook({
        ...book,
        id: createUrlWorkId(canonicalSourceUrl),
        cardUrl: canonicalSourceUrl,
        htmlUrl: loadedText.sourceUrl,
      });
    } catch (error) {
      console.error(error);
      const message =
        error instanceof Error
          ? error.message
          : "青空文庫の読み込みに失敗しました";
      setAozoraLoadError(
        message === "Load failed" || message === "Failed to fetch"
          ? "読み込みに失敗しました。通信状況を確認して、もう一度試してください"
          : message,
      );
      isRestoringProgressRef.current = false;
    } finally {
      setIsLoadingAozora(false);
    }
  };

  const handleSelectRegisteredWork = async (value: string, sharedWork?: RegisteredTextWork) => {
    if (!value) return;

    if (value.startsWith("preset:")) {
      const storyKey = value.slice("preset:".length) as StoryKey;
      await handleSelectPresetStory(storyKey);
      return;
    }

    if (value.startsWith("text:")) {
      const workId = value.slice("text:".length);

      const work = registeredTextWorks.find(
        (registeredWork) => registeredWork.workId === workId,
      ) ?? (sharedWork?.workId === workId ? sharedWork : undefined);

      if (!work) return;

      setLoadMode("text");
      setHasSelectedWork(true);
      hasSelectedWorkRef.current = true;
      changeAutoScroll(false);
      setReturnIndex(null);
      setSelectedWord("");
      setSearchWord("");
      setWikiMeaning("");
      setTextUploadError("");
      isRestoringProgressRef.current = true;
      isInitialProgressResolvedRef.current = false;

      try {
        const savedProgress =
          await loadReadingProgressFromFirestore(workId);

        if (savedProgress) {
          pendingResumeProgressRef.current = savedProgress;
          pendingFreshStartWorkIdRef.current = null;
          setLayoutMode(savedProgress.layoutMode);
          layoutModeRef.current = savedProgress.layoutMode;
        } else {
          pendingResumeProgressRef.current = null;
          pendingFreshStartWorkIdRef.current = workId;
        }

        if (
          readingSessionIdRef.current &&
          currentWorkRef.current.workId !== workId
        ) {
          await endReadingSession();
        }

        await openStoredTextWork(workId, true);
      } catch (error) {
        console.error("TXT作品読み込み失敗", error);

        setTextUploadError(
          error instanceof Error
            ? error.message
            : "TXT作品の読み込みに失敗しました",
        );

        pendingResumeProgressRef.current = null;
        pendingFreshStartWorkIdRef.current = null;
        isRestoringProgressRef.current = false;
        if (sharedWork) throw error;
      }

      return;
    }

    if (value.startsWith("url:")) {
      const workId = value.slice("url:".length);
      const work = registeredUrlWorks.find(
        (registeredWork) => registeredWork.workId === workId,
      );

      if (!work) return;

      setAozoraUrl(work.sourceUrl);

      await handleOpenAozoraBook({
        id: work.workId,
        title: work.title,
        author: work.author,
        cardUrl: work.sourceUrl,
        htmlUrl: work.sourceUrl,
        firstLine: "",
        characters: 0,
        updatedAt: "",
      });
    }
  };

  const handleLoadAozoraUrl = async () => {
    const trimmedUrl = aozoraUrl.trim();

    if (!trimmedUrl) {
      setAozoraLoadError("青空文庫のURLを入力してください");
      return;
    }

    setHasSelectedWork(true);
    hasSelectedWorkRef.current = true;
    setIsLoadingAozora(true);
    setAozoraLoadError("");
    changeAutoScroll(false);
    setReturnIndex(null);
    isRestoringProgressRef.current = true;

    try {
      const loadedText = await loadAozoraTextFromUrl(trimmedUrl);
      const canonicalSourceUrl = getCanonicalSourceUrl(trimmedUrl);

      const workId = createUrlWorkId(canonicalSourceUrl);
      const savedProgress = await loadReadingProgressFromFirestore(workId);

      if (savedProgress) {
        pendingResumeProgressRef.current = savedProgress;
        pendingFreshStartWorkIdRef.current = null;
        setLayoutMode(savedProgress.layoutMode);
        layoutModeRef.current = savedProgress.layoutMode;
      } else {
        pendingResumeProgressRef.current = null;
        pendingFreshStartWorkIdRef.current = workId;
      }

      if (
  readingSessionIdRef.current &&
  currentWorkRef.current.workId !== workId
) {
  await endReadingSession();
}

      openLoadedAozoraText(loadedText, canonicalSourceUrl, true);
      setAozoraUrl(canonicalSourceUrl);

      const recentBook: AozoraSearchBook = {
        id: createUrlWorkId(canonicalSourceUrl),
        title: loadedText.title,
        author: loadedText.author,
        cardUrl: canonicalSourceUrl,
        htmlUrl: loadedText.sourceUrl,
        firstLine: "",
        characters: 0,
        updatedAt: "",
      };

      rememberRecentAozoraBook(recentBook);
    } catch (error) {
      console.error(error);
      const message =
        error instanceof Error
          ? error.message
          : "青空文庫の読み込みに失敗しました";

      setAozoraLoadError(message);
      isRestoringProgressRef.current = false;
    } finally {
      setIsLoadingAozora(false);
    }
  };

  const loadReadingProgressFromFirestore = async (
    workId: string,
  ): Promise<UserReadingProgress | null> => {
    if (!authUser || !workId) return null;

    try {
      const progressDocId = `${authUser.uid}_${workId}`;
      const progressSnap = await getDoc(
        doc(db, "readingProgress", progressDocId),
      );

      if (isTextWorkSaveBlocked(workId)) return null;
      if (!progressSnap.exists()) {
        const emptyBookmarks: (number | null)[] = [
          null,
          null,
          null,
          null,
        ];

        bookmarksRef.current = emptyBookmarks;
        setBookmarks(emptyBookmarks);

        return null;
      }

      const progress = normalizeUserReadingProgress(progressSnap.data());

      if (
        progress.userId !== authUser.uid ||
        progress.workId !== workId ||
        progress.readingUnitsLength <= 0
      ) {
        return null;
      }

      const safeIndex = Math.max(
        0,
        Math.min(
          progress.currentParagraphIndex,
          progress.readingUnitsLength - 1,
        ),
      );

      const restoredBookmarks = progress.bookmarks.map((bookmark) =>
        bookmark === null
          ? null
          : Math.max(
              0,
              Math.min(
                bookmark,
                Math.max(0, progress.readingUnitsLength - 1),
              ),
            ),
      );

      bookmarksRef.current = restoredBookmarks;
      setBookmarks(restoredBookmarks);

      return {
        ...progress,
        bookmarks: restoredBookmarks,
        docId: progressSnap.id,
        currentParagraphIndex: safeIndex,
        percent: getDisplayPercent(
          safeIndex,
          progress.readingUnitsLength,
        ),
      };
    } catch (error) {
      console.error("Firestoreからの読書位置取得失敗", error);
      return null;
    }
  };

  const handleSelectPresetStory = async (storyKey: StoryKey) => {
  setHasSelectedWork(true);
  hasSelectedWorkRef.current = true;
  const nextWork = createPresetWork(storyKey);

  if (
    readingSessionIdRef.current &&
    currentWorkRef.current.workId !== nextWork.workId
  ) {
    await endReadingSession();
  }

    changeAutoScroll(false);
    setReturnIndex(null);
    setSelectedWord("");
    setSearchWord("");
    setWikiMeaning("");
    setCustomTitle("");
    setCustomAuthor("");
    setAozoraUrl("");
    setAozoraLoadError("");

    isRestoringProgressRef.current = true;
    isInitialProgressResolvedRef.current = false;

    const savedProgress = await loadReadingProgressFromFirestore(
      nextWork.workId,
    );

    if (savedProgress) {
      pendingResumeProgressRef.current = savedProgress;
      pendingFreshStartWorkIdRef.current = null;
      setLayoutMode(savedProgress.layoutMode);
      layoutModeRef.current = savedProgress.layoutMode;
    } else {
      pendingResumeProgressRef.current = null;
      pendingFreshStartWorkIdRef.current = nextWork.workId;
    }

    setLoadMode("preset");
    setSelectedStory(storyKey);
    selectedStoryRef.current = storyKey;
    setCurrentWork(nextWork);
    currentWorkRef.current = nextWork;
  };

  const handleOpenReadingProgress = async (progress: UserReadingProgress) => {
    if (progress.workType === "text") {
      // 履歴自身のworkIdで既存のTXT読込・復元処理を使用する。
      // 読込待ちの間に初期preset作品が選択されるのを防ぐ。
      setLoadMode("text");
      setHasSelectedWork(true);
      hasSelectedWorkRef.current = true;
      setTextUploadError("");
      changeAutoScroll(false);
      isRestoringProgressRef.current = true;
      isInitialProgressResolvedRef.current = false;

      try {
        if (
          readingSessionIdRef.current &&
          currentWorkRef.current.workId !== progress.workId
        ) {
          await endReadingSession();
        }

        const savedProgress = await loadReadingProgressFromFirestore(progress.workId);
        pendingResumeProgressRef.current = savedProgress;
        pendingFreshStartWorkIdRef.current = savedProgress ? null : progress.workId;
        if (savedProgress) {
          setLayoutMode(savedProgress.layoutMode);
          layoutModeRef.current = savedProgress.layoutMode;
        }

        await openStoredTextWork(progress.workId, true);
      } catch (error) {
        console.error("履歴からTXT作品の読み込み失敗", error);
        setTextUploadError(
          error instanceof Error ? error.message : "履歴からTXT作品を開けませんでした",
        );
        pendingResumeProgressRef.current = null;
        pendingFreshStartWorkIdRef.current = null;
        isRestoringProgressRef.current = false;
      }
      return;
    }

    setHasSelectedWork(true);
    hasSelectedWorkRef.current = true;
    if (
    readingSessionIdRef.current &&
    currentWorkRef.current.workId !== progress.workId
  ) {
    await endReadingSession();
  }
    changeAutoScroll(false);
    setReturnIndex(null);
    setSelectedWord("");
    setSearchWord("");
    setWikiMeaning("");
    setLayoutMode(progress.layoutMode);
    pendingResumeProgressRef.current = progress;

    if (progress.workType === "preset" && isStoryKey(progress.storyKey)) {
      const nextWork = createPresetWork(progress.storyKey);
      setLoadMode("preset");
      setSelectedStory(progress.storyKey);
      setCurrentWork(nextWork);
      currentWorkRef.current = nextWork;
      setCustomTitle("");
      setCustomAuthor("");
      setAozoraUrl("");
      setAozoraLoadError("");
      return;
    }

    if (progress.workType === "url" && progress.sourceUrl) {
      setLoadMode("url");
      setAozoraUrl(progress.sourceUrl);
      setIsLoadingAozora(true);
      setAozoraLoadError("");
      isRestoringProgressRef.current = true;

      try {
        const canonicalSourceUrl = getCanonicalSourceUrl(progress.sourceUrl);
        const loadedText = await loadAozoraTextFromUrl(canonicalSourceUrl);
        setAozoraUrl(canonicalSourceUrl);
        openLoadedAozoraText(loadedText, canonicalSourceUrl, true);
      } catch (error) {
        console.error(error);
        setAozoraLoadError("履歴から作品を開けませんでした");
        pendingResumeProgressRef.current = null;
        isRestoringProgressRef.current = false;
      } finally {
        setIsLoadingAozora(false);
      }
    }
  };

  const showReadingProgressNotice = (message: string) => {
    setReadingProgressNotice(message);

    if (progressNoticeTimerRef.current !== null) {
      window.clearTimeout(progressNoticeTimerRef.current);
    }

    progressNoticeTimerRef.current = window.setTimeout(() => {
      setReadingProgressNotice("");
    }, 1800);
  };

    const saveReadingEvent = async (
    type: ReadingEventType,
    options?: ReadingEventDetails,
    context?: ReadingEventContext,
  ) => {
    if (!authUser) return false;

    const sessionId = context?.sessionId ?? readingSessionIdRef.current;
    const unitsLength = readingUnitsLengthRef.current;

    if (!sessionId || (unitsLength <= 0 && context?.percent === undefined)) return false;

    const safeIndex = Math.max(
      0,
      Math.min(
        context?.paragraphIndex ?? currentParagraphIndexRef.current,
        Math.max(0, unitsLength - 1),
      ),
    );

    const event: ReadingEvent = {
      sessionId,
      userId: authUser.uid,
      type,
      createdAt: context?.createdAt ?? Date.now(),
      paragraphIndex: safeIndex,
      percent: context?.percent ?? getDisplayPercent(safeIndex, unitsLength),
      layoutMode: context?.layoutMode ?? layoutModeRef.current,
      groupId: context?.groupId ?? currentGroup?.id ?? "",
      ...options,
    };

    if (context?.eventDocumentId) {
      await setDoc(doc(db, "readingEvents", context.eventDocumentId), event);
    } else {
      await addDoc(collection(db, "readingEvents"), event);
    }
    return true;
  };

  const scanVisibleReadingDisplay = () => {
    const sessionId = readingSessionIdRef.current;
    if (!sessionId || document.visibilityState !== "visible") {
      activeVisibleNameKeysRef.current.clear();
      return;
    }

    const readingArea = readingAreaRef.current;
    if (!readingArea) return;
    const areaRect = readingArea.getBoundingClientRect();
    const intersects = (rect: DOMRect, region?: DOMRect) => {
      const left = Math.max(0, region?.left ?? 0, rect.left);
      const top = Math.max(0, region?.top ?? 0, rect.top);
      const right = Math.min(window.innerWidth, region?.right ?? window.innerWidth, rect.right);
      const bottom = Math.min(window.innerHeight, region?.bottom ?? window.innerHeight, rect.bottom);
      return right > left && bottom > top;
    };

    const currentNameKeys = new Set<string>();
    document.querySelectorAll<HTMLElement>(".reader-follow-badge[data-reader-id][data-reader-paragraph-index]").forEach((badge) => {
      const readerId = badge.dataset.readerId;
      const targetPosition = Number(badge.dataset.readerParagraphIndex);
      const overlay = badge.closest<HTMLElement>(".reader-name-overlay");
      const visible = !!readerId
        && Number.isFinite(targetPosition)
        && badge.getClientRects().length > 0
        && getComputedStyle(badge).visibility !== "hidden"
        && (!overlay || getComputedStyle(overlay).visibility !== "hidden")
        && intersects(badge.getBoundingClientRect(), areaRect);
      if (!readerId || !visible) return;

      const key = `${readerId}:${targetPosition}`;
      currentNameKeys.add(key);
      if (readerId === participantId || activeVisibleNameKeysRef.current.has(key)) return;
      activeVisibleNameKeysRef.current.add(key);
      void saveReadingEvent("reader_name_display", {
        action: "name_visible_in_reading_area",
        targetUserId: readerId,
        targetPosition,
        targetParagraphIndex: targetPosition,
      }).catch((error) => console.error("他者の名前表示ログ保存失敗", error));
    });
    for (const key of activeVisibleNameKeysRef.current) {
      if (!currentNameKeys.has(key)) activeVisibleNameKeysRef.current.delete(key);
    }

    document.querySelectorAll<HTMLElement>("[data-reaction-id][data-reaction-sender-id][data-reaction-paragraph-index]").forEach((item) => {
      const reactionId = item.dataset.reactionId;
      const senderId = item.dataset.reactionSenderId;
      const targetParagraphIndex = Number(item.dataset.reactionParagraphIndex);
      if (!reactionId || !senderId || !Number.isFinite(targetParagraphIndex)) return;
      if (senderId === authUser?.uid) return;
      if (item.getClientRects().length === 0 || getComputedStyle(item).visibility === "hidden") return;
      if (!intersects(item.getBoundingClientRect())) return;
      if (displayedReactionIdsRef.current.has(reactionId)) return;

      displayedReactionIdsRef.current.add(reactionId);
      void saveReadingEvent("reaction_display", {
        action: "reaction_rendered_on_screen",
        reactionId,
        senderId,
        recipientId: authUser?.uid,
        targetParagraphIndex,
        firstDisplay: true,
      }).catch((error) => console.error("リアクション表示ログ保存失敗", error));
    });
  };

  const flushPendingAutoScrollSpeedChange = () => {
    const pending = pendingAutoScrollSpeedChangeRef.current;
    if (!pending) return;
    if (pending.timer) clearTimeout(pending.timer);
    pendingAutoScrollSpeedChangeRef.current = null;
    if (pending.speedBefore === pending.speedAfter) return;
    const endedAt = Date.now();
    void saveReadingEvent(
      "auto_scroll_speed_change",
      {
        speedBefore: pending.speedBefore,
        speedAfter: pending.speedAfter,
        action: "speed_change",
        operationStartedAt: pending.startedAt,
        operationEndedAt: endedAt,
        durationMs: endedAt - pending.startedAt,
      },
      {
        sessionId: pending.sessionId,
        paragraphIndex: pending.fromPosition,
        createdAt: pending.startedAt,
      },
    ).catch((error) => console.error("自動スクロール速度ログ保存失敗", error));
  };

  const changeAutoScroll = (enabled: boolean) => {
    const wasEnabled = autoScrollStartedAtRef.current !== null;
    if (wasEnabled === enabled) return;
    setIsAutoScroll(enabled);
    const sessionId = readingSessionIdRef.current;
    if (!sessionId) {
      autoScrollStartedAtRef.current = enabled ? Date.now() : null;
      return;
    }

    const changedAt = Date.now();
    if (enabled) {
      autoScrollStartedAtRef.current = changedAt;
      void saveReadingEvent(
        "auto_scroll_on",
        { speed: autoScrollSpeedRef.current, operationStartedAt: changedAt },
        { createdAt: changedAt },
      ).catch((error) => console.error("オートスクロール開始ログ保存失敗", error));
      if (!autoScrollRecordedForSessionRef.current) {
        autoScrollRecordedForSessionRef.current = true;
        void setDoc(
          doc(db, "readingSessions", sessionId),
          { autoScrollUsed: true },
          { merge: true },
        ).catch((error) => console.error("オートスクロール利用記録失敗", error));
      }
      return;
    }

    const startedAt = autoScrollStartedAtRef.current ?? changedAt;
    autoScrollStartedAtRef.current = null;
    void saveReadingEvent(
      "auto_scroll_off",
      {
        speed: autoScrollSpeedRef.current,
        operationStartedAt: startedAt,
        operationEndedAt: changedAt,
        durationMs: Math.max(0, changedAt - startedAt),
      },
      { createdAt: changedAt },
    ).catch((error) => console.error("オートスクロール停止ログ保存失敗", error));
  };

  const handleAutoSpeedChange = (nextSpeed: number) => {
    const previousSpeed = autoScrollSpeedRef.current;
    const sessionId = readingSessionIdRef.current;
    if (previousSpeed === nextSpeed) {
      changeAutoSpeed(nextSpeed);
      return;
    }

    if (!sessionId) {
      autoScrollSpeedRef.current = nextSpeed;
      changeAutoSpeed(nextSpeed);
      return;
    }

    let pending = pendingAutoScrollSpeedChangeRef.current;
    if (!pending || pending.sessionId !== sessionId) {
      if (pending?.timer) clearTimeout(pending.timer);
      pending = {
        sessionId,
        startedAt: Date.now(),
        fromPosition: currentParagraphIndexRef.current,
        speedBefore: previousSpeed,
        speedAfter: nextSpeed,
        timer: null,
      };
      pendingAutoScrollSpeedChangeRef.current = pending;
    } else {
      pending.speedAfter = nextSpeed;
    }

    autoScrollSpeedRef.current = nextSpeed;
    changeAutoSpeed(nextSpeed);
    if (pending.timer) clearTimeout(pending.timer);
    pending.timer = setTimeout(flushPendingAutoScrollSpeedChange, 600);
  };

  const flushPendingReaderSettingsChange = () => {
    const pending = pendingReaderSettingsChangeRef.current;
    if (!pending) return;
    if (pending.timer) clearTimeout(pending.timer);
    pendingReaderSettingsChangeRef.current = null;

    const settingKeys: Array<keyof ReaderSettings> = [
      "font", "fontSizePx", "background", "lineSpacing", "letterSpacing", "paragraphSpacing", "highlightOpacity",
      "highlightColor",
    ];
    const changedSettings = settingKeys.filter(
      key => pending.settingsBefore[key] !== pending.settingsAfter[key],
    );
    if (changedSettings.length === 0) return;

    const endedAt = Date.now();
    void saveReadingEvent("reading_settings_change", {
      action: "reading_settings_change",
      changedSettings,
      settingsBefore: pending.settingsBefore,
      settingsAfter: pending.settingsAfter,
      operationStartedAt: pending.startedAt,
      operationEndedAt: endedAt,
      durationMs: Math.max(0, endedAt - pending.startedAt),
      workId: pending.workId,
    }, {
      sessionId: pending.sessionId,
      paragraphIndex: pending.fromPosition,
      layoutMode: pending.layoutMode,
      groupId: pending.groupId,
      createdAt: pending.startedAt,
    }).catch(error => console.error("読書設定変更ログ保存失敗", error));
  };

  const handleReaderSettingsChange = (nextSettings: ReaderSettings) => {
    const previousSettings = readerSettingsRef.current;
    if (JSON.stringify(previousSettings) === JSON.stringify(nextSettings)) return;

    readerSettingsRef.current = nextSettings;
    setReaderSettings(nextSettings);

    if (
      hasSelectedWork
      && readingUnitsLengthRef.current > 0
      && isInitialProgressResolvedRef.current
      && !isRestoringProgressRef.current
    ) {
      isProgrammaticScrollRef.current = true;
      if (readerSettingsApplyTimerRef.current !== null) {
        window.clearTimeout(readerSettingsApplyTimerRef.current);
      }
      if (readerSettingsGuardTimerRef.current !== null) {
        window.clearTimeout(readerSettingsGuardTimerRef.current);
      }
      readerSettingsApplyTimerRef.current = window.setTimeout(() => {
        readerSettingsApplyTimerRef.current = null;
        requestAnimationFrame(() => requestAnimationFrame(() => {
          scrollToFocus(currentParagraphIndexRef.current, layoutModeRef.current);
          readerSettingsGuardTimerRef.current = window.setTimeout(() => {
            readerSettingsGuardTimerRef.current = null;
            isProgrammaticScrollRef.current = false;
          }, 350);
        }));
      }, 100);
    }

    const sessionId = readingSessionIdRef.current;
    if (!sessionId) return;

    let pending = pendingReaderSettingsChangeRef.current;
    if (!pending || pending.sessionId !== sessionId) {
      if (pending) flushPendingReaderSettingsChange();
      pending = {
        sessionId,
        startedAt: Date.now(),
        fromPosition: currentParagraphIndexRef.current,
        settingsBefore: previousSettings,
        settingsAfter: nextSettings,
        groupId: currentGroup?.id ?? "",
        workId: currentWorkRef.current.workId,
        layoutMode: layoutModeRef.current,
        timer: null,
      };
      pendingReaderSettingsChangeRef.current = pending;
    } else {
      pending.settingsAfter = nextSettings;
    }
    if (pending.timer) clearTimeout(pending.timer);
    pending.timer = setTimeout(flushPendingReaderSettingsChange, 700);
  };

    const startReadingSession = async () => {
    if (!authUser) return;
    if (readingSessionIdRef.current) return;
    if (readingUnitsLengthRef.current <= 0) return;

    const activeWork =
      currentWorkRef.current ??
      getFallbackCurrentWork(selectedStoryRef.current);

    const now = Date.now();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const orientation = viewportWidth >= viewportHeight ? "landscape" : "portrait";
    const startIndex = Math.max(
      0,
      Math.min(
        currentParagraphIndexRef.current,
        readingUnitsLengthRef.current - 1,
      ),
    );
    const startPercent = getDisplayPercent(
      startIndex,
      readingUnitsLengthRef.current,
    );

    const sessionRef = doc(collection(db, "readingSessions"));

    const session: ReadingSession = {
      id: sessionRef.id,
      userId: authUser.uid,
      username: usernameRef.current || "名前なし",
      workId: activeWork.workId,
      workType: activeWork.type,
      title: activeWork.title,
      author: activeWork.author,
      sourceUrl: activeWork.sourceUrl,
      mode: currentGroup ? "shared" : "solo",
      groupId: currentGroup?.id ?? "",
      groupName: currentGroup?.name ?? "",
      startedAt: now,
      lastSeenAt: now,
      endedAt: null,
      startParagraphIndex: startIndex,
      endParagraphIndex: startIndex,
      startPercent,
      endPercent: startPercent,
      readingUnitsLength: readingUnitsLengthRef.current,
      activeDurationMs: 0,
      inactiveDurationMs: 0,
      reactionCount: 0,
      layoutMode: layoutModeRef.current,
      autoScrollUsed: isAutoScroll,
      viewportWidth,
      viewportHeight,
      orientation,
      readerSettings: readerSettingsRef.current,
    };

    await setDoc(sessionRef, session);

    readingSessionIdRef.current = sessionRef.id;
    readingSessionStartedAtRef.current = now;
    readingSessionLastActiveAtRef.current = now;
    lastPositionLogAtRef.current = now;
    readingSessionHiddenAtRef.current = null;
    readingSessionInactiveDurationRef.current = 0;
    autoScrollStartedAtRef.current = isAutoScroll ? now : null;
    autoScrollRecordedForSessionRef.current = isAutoScroll;
    displayedReactionIdsRef.current.clear();
    backtrackCandidateStartRef.current = null;
    lastBacktrackLoggedAtRef.current = 0;
    setReadingSessionVersion((version) => version + 1);

    await saveReadingEvent("reading_start");
    if (isAutoScroll) {
      await saveReadingEvent("auto_scroll_on", {
        speed: autoSpeed,
        operationStartedAt: now,
        action: "already_active_at_session_start",
      }, { createdAt: now });
    }
  };
    const endReadingSession = async () => {
    if (!authUser) return;

    const sessionId = readingSessionIdRef.current;
    const startedAt = readingSessionStartedAtRef.current;

    if (!sessionId || startedAt === null) return;

    if (isAutoScroll) changeAutoScroll(false);
    const now = Date.now();
    flushPendingAutoScrollSpeedChange();
    flushPendingReaderSettingsChange();
    const unitsLength = readingUnitsLengthRef.current;

    const endIndex =
      unitsLength > 0
        ? Math.max(
            0,
            Math.min(
              currentParagraphIndexRef.current,
              unitsLength - 1,
            ),
          )
        : 0;

    const endPercent =
      unitsLength > 0
        ? getDisplayPercent(endIndex, unitsLength)
        : 0;

    let inactiveDurationMs = readingSessionInactiveDurationRef.current;

if (readingSessionHiddenAtRef.current !== null) {
  inactiveDurationMs +=
    now - readingSessionHiddenAtRef.current;
}

    const totalDurationMs = Math.max(0, now - startedAt);
    const activeDurationMs = Math.max(
      0,
      totalDurationMs - inactiveDurationMs,
    );

    await setDoc(
      doc(db, "readingSessions", sessionId),
      {
        endedAt: now,
        lastSeenAt: now,
        endParagraphIndex: endIndex,
        endPercent,
        readingUnitsLength: unitsLength,
        activeDurationMs,
        inactiveDurationMs,
      },
      { merge: true },
    );

    try {
      await saveReadingEvent("reading_end");
    } catch (error) {
      console.error("読書終了イベント保存失敗", error);
    }

    readingSessionIdRef.current = null;
    readingSessionStartedAtRef.current = null;
    readingSessionLastActiveAtRef.current = null;
    lastPositionLogAtRef.current = 0;
    readingSessionHiddenAtRef.current = null;
    readingSessionInactiveDurationRef.current = 0;
    displayedReactionIdsRef.current.clear();
    backtrackCandidateStartRef.current = null;
    setReadingSessionVersion((version) => version + 1);
  };

  const saveReadingProgressToFirestore = (
    nextIndex: number,
    unitsLength: number,
    scrollLeft: number,
    scrollTop: number,
  ) => {
    if (!authUser) return;
    if (!hasSelectedWorkRef.current) return;
    if (unitsLength <= 0) return;

    const activeWork =
      currentWorkRef.current ??
      getFallbackCurrentWork(selectedStoryRef.current);

    const safeIndex = Math.max(0, Math.min(nextIndex, unitsLength - 1));
    if (isTextWorkSaveBlocked(activeWork.workId)) return;
    const progressDocId = `${authUser.uid}_${activeWork.workId}`;
    const percent = getDisplayPercent(safeIndex, unitsLength);

    void setDoc(
      doc(db, "readingProgress", progressDocId),
      {
        userId: authUser.uid,
        username: usernameRef.current || "名前なし",
        workId: activeWork.workId,
        workType: activeWork.type,
        title: activeWork.title,
        author: activeWork.author,
        sourceUrl: activeWork.sourceUrl,
        storyKey: activeWork.type === "preset" ? selectedStoryRef.current : "",
        layoutMode: layoutModeRef.current,
        currentParagraphIndex: safeIndex,
        readingUnitsLength: unitsLength,
        percent,
        scrollLeft,
        scrollTop,
        updatedAt: Date.now(),
      },
      { merge: true },
    ).catch((error) => {
      console.error("Firestoreへの読書位置保存失敗", error);
    });
  };

  const saveReadingProgress = (
    nextIndex = currentParagraphIndexRef.current,
  ) => {
    if (!hasSelectedWorkRef.current) return;
    if (Date.now() < restoreGuardUntilRef.current) return;
    if (isRestoringProgressRef.current) return;
    if (!isInitialProgressResolvedRef.current) return;
    if (isPageLeavingRef.current) return;
    if (readingUnits.length <= 0) return;

    const scrollLeft = readingAreaRef.current?.scrollLeft ?? 0;
    const scrollTop = readingAreaRef.current?.scrollTop ?? 0;

    const activeWork = currentWorkRef.current;

    saveLastReadingState(
      authUser?.uid ?? "",
      activeWork,
      activeWork.type === "preset" ? selectedStoryRef.current : "",
      layoutModeRef.current,
      nextIndex,
      readingUnits.length,
      scrollLeft,
      scrollTop,
    );

    // localStorageの保存キーはプリセット作品用なので、URL作品の位置を
    // 選択中プリセット作品へ誤保存しない。
    if (currentWorkRef.current.type === "preset") {
      writeReadingProgress(
        authUser?.uid ?? "",
        selectedStoryRef.current,
        layoutModeRef.current,
        nextIndex,
        readingUnits.length,
        scrollLeft,
        scrollTop,
      );
    }

    saveReadingProgressToFirestore(
      nextIndex,
      readingUnits.length,
      scrollLeft,
      scrollTop,
    );

    refreshStoryProgressSummaries();
    showReadingProgressNotice("自動保存中");
  };

  const restoreReadingProgress = (
    progress: ReadingProgress,
    targetLayoutMode: LayoutMode,
  ) => {
    if (readingUnits.length <= 0) return;

    const savedLength = Math.max(1, Number(progress.readingUnitsLength || 1));
    const currentLength = Math.max(1, readingUnits.length);

    const savedRatio =
      savedLength <= 1
        ? 0
        : Math.max(
            0,
            Math.min(progress.currentParagraphIndex, savedLength - 1),
          ) /
          (savedLength - 1);

    const safeIndex = Math.max(
      0,
      Math.min(
        savedLength === currentLength
          ? progress.currentParagraphIndex
          : Math.round(savedRatio * (currentLength - 1)),
        currentLength - 1,
      ),
    );

    // Safariの遅延scrollイベントを含め、復元中の位置再判定を止める。
    const guardDuration = 3600;
    restoreGuardUntilRef.current = Date.now() + guardDuration;
    isRestoringProgressRef.current = true;
    isProgrammaticScrollRef.current = true;
    isInitialProgressResolvedRef.current = false;

    if (scrollFrameRef.current !== null) {
      cancelAnimationFrame(scrollFrameRef.current);
      scrollFrameRef.current = null;
    }

    setCurrentParagraphIndex(safeIndex);
    currentParagraphIndexRef.current = safeIndex;
    lastStableParagraphIndexRef.current = safeIndex;
    updateLocalParticipant(safeIndex);

    // 登録済み作品だけ、作品別のlocalStorageにも同じ正確な位置を保存する。
    if (currentWorkRef.current.type === "preset") {
      writeReadingProgress(
        authUser?.uid ?? "",
        selectedStoryRef.current,
        targetLayoutMode,
        safeIndex,
        readingUnits.length,
        progress.scrollLeft,
        progress.scrollTop ?? 0,
      );
    }

    const restoringWorkId = currentWorkRef.current.workId;
    const canRestore = () => hasSelectedWorkRef.current &&
      currentWorkRef.current.workId === restoringWorkId && !isTextWorkSaveBlocked(restoringWorkId);
    const lockSavedPosition = () => {
      if (!canRestore()) return;
      setCurrentParagraphIndex(safeIndex);
      currentParagraphIndexRef.current = safeIndex;
      lastStableParagraphIndexRef.current = safeIndex;
      lockViewportToProgress(safeIndex, targetLayoutMode);
    };

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        lockSavedPosition();

        // Safariではフォント・縦書き・row-reverseの再配置が遅れるため、
        // 数回同じ位置へ固定して、途中のscrollイベントは読み捨てる。
        [100, 300, 700, 1200, 2000, 3000].forEach((delay) => {
          window.setTimeout(lockSavedPosition, delay);
        });

        if ("fonts" in document) {
          void document.fonts.ready.then(() => {
            lockSavedPosition();
          });
        }

        window.setTimeout(() => {
          if (!canRestore()) return;
          lockSavedPosition();

          const activeWork = currentWorkRef.current;
          saveLastReadingState(
            authUser?.uid ?? "",
            activeWork,
            activeWork.type === "preset" ? selectedStoryRef.current : "",
            targetLayoutMode,
            safeIndex,
            readingUnits.length,
            readingAreaRef.current?.scrollLeft ?? 0,
            readingAreaRef.current?.scrollTop ?? 0,
          );

          refreshStoryProgressSummaries();
          restoreGuardUntilRef.current = 0;
          isRestoringProgressRef.current = false;
          isProgrammaticScrollRef.current = false;
          isInitialProgressResolvedRef.current = true;
        }, guardDuration);
      });
    });
  };

  useEffect(() => {
    if (!authUser || !sessionChecked || !sessionIdRef.current) return;

    const updateSession = async () => {
      const sessionId = sessionIdRef.current;
      if (!sessionId) return;

      try {
        const sessionDocRef = doc(db, "activeSessions", authUser.uid);
        const sessionSnap = await getDoc(sessionDocRef);

        if (
          !sessionSnap.exists() ||
          sessionSnap.data().sessionId !== sessionId
        ) {
          return;
        }

        await setDoc(
          sessionDocRef,
          {
            userId: authUser.uid,
            sessionId,
            updatedAt: Date.now(),
          },
          { merge: true },
        );
      } catch (error) {
        console.error("セッション更新失敗", error);
      }
    };

    void updateSession();

    const intervalId = window.setInterval(() => {
      void updateSession();
    }, 60 * 1000);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [authUser, sessionChecked]);

  useEffect(() => {
    if (!authUser || !currentGroup) return;

    const updateGroupHeartbeat = async () => {
      const groupRef = doc(db, "groups", currentGroup.id);

      try {
        await runTransaction(db, async (transaction) => {
          const groupSnap = await transaction.get(groupRef);

          if (!groupSnap.exists()) return;

          const group = normalizeReadingGroup(
            groupSnap.data() as Record<string, unknown>,
            groupSnap.id,
          );

          if (!group.memberIds.includes(authUser.uid)) return;

          transaction.update(groupRef, {
            memberLastSeen: {
              ...group.memberLastSeen,
              [authUser.uid]: Date.now(),
            },
          });
        });
      } catch (error) {
        console.error("グループheartbeat更新失敗", error);
      }
    };

    void updateGroupHeartbeat();

    const intervalId = window.setInterval(() => {
      void updateGroupHeartbeat();
    }, GROUP_HEARTBEAT_INTERVAL_MS);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [authUser, currentGroup?.id]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setAuthUser(user);
      setAuthChecked(true);

      if (!user) {
        setUsername("");
        usernameRef.current = "";
        setParticipantId("");
        setJoinedAt(0);
        setUserReadingProgresses([]);
        pendingResumeProgressRef.current = null;
        pendingFreshStartWorkIdRef.current = null;
        didLoadLastReadingStateRef.current = false;
        return;
      }

      setParticipantId(user.uid);
      setJoinedAt(Date.now());

      try {
        const userSnap = await getDoc(doc(db, "users", user.uid));
        const userData = userSnap.data();
        const username =
          typeof userData?.username === "string" ? userData.username : "";

        setUsername(username);
        usernameRef.current = username;
      } catch (error) {
        console.error("利用者情報の取得失敗", error);
      }
    });

    return () => unsubscribe();
  }, []);

  // Researcher privileges come only from a server-issued Firebase custom claim.
  useEffect(() => {
    let active = true;
    setIsResearcherAdmin(false);
    if (!authUser) return () => { active = false; };
    void authUser.getIdTokenResult().then(result => {
      if (active) setIsResearcherAdmin(result.claims.retaAdmin === true);
    }).catch(() => {
      if (active) setIsResearcherAdmin(false);
    });
    return () => { active = false; };
  }, [authUser]);

  useEffect(() => {
    if (!authChecked || !authUser) {
      setCurrentGroup(null);
      return;
    }

    const restoreCurrentGroup = async () => {
      const storageKey = `retaCurrentGroup_${authUser.uid}`;
      const storedGroupId = window.localStorage.getItem(storageKey);

      if (!storedGroupId) {
        setCurrentGroup(null);
        return;
      }

      try {
        const groupSnap = await getDoc(doc(db, "groups", storedGroupId));

        if (!groupSnap.exists()) {
          window.localStorage.removeItem(storageKey);
          setCurrentGroup(null);
          return;
        }

        const group = normalizeReadingGroup(
          groupSnap.data() as Record<string, unknown>,
          groupSnap.id,
        );

        if (!group.memberIds.includes(authUser.uid)) {
          window.localStorage.removeItem(storageKey);
          setCurrentGroup(null);
          setGroupCode("");
          return;
        }

        setCurrentGroup(group);
        setGroupCode(group.code);
      } catch (error) {
        console.error("グループ復元失敗", error);
        setCurrentGroup(null);
      }
    };

    void restoreCurrentGroup();
  }, [authChecked, authUser]);

  useEffect(() => {
    if (!authChecked || !authUser) {
      setGroupHistory([]);
      setGroupHistoryError("");
      return;
    }

    const historyRef = collection(db, "groupMembershipHistory", authUser.uid, "groups");
    return onSnapshot(historyRef, snapshot => {
      const entries = snapshot.docs
        .map(item => normalizeGroupHistoryEntry(item.id, item.data() as Record<string, unknown>))
        .filter((item): item is GroupHistoryEntry => item !== null);
      setGroupHistory(sortGroupHistory(entries));
      setGroupHistoryError("");
    }, error => {
      console.error("グループ参加履歴の取得失敗", error);
      setGroupHistory([]);
      setGroupHistoryError("参加履歴を取得できませんでした。");
    });
  }, [authChecked, authUser?.uid]);

  useEffect(() => {
    if (!authChecked || !authUser || isAuthLoading) return;
    if (sessionChecked || sessionIdRef.current) return;

    const restoreBrowserSession = async () => {
      const sessionStorageKey = `retaActiveSession_${authUser.uid}`;
      const storedSessionId = window.localStorage.getItem(sessionStorageKey);

      // 単一セッション機能導入前から残っているログイン状態。
      // 所有しているセッションを確認できないため、一度ログアウトして再ログインしてもらう。
      if (!storedSessionId) {
        setAuthError(
          "ログイン状態を更新しました。もう一度ログインしてください",
        );
        await signOut(auth);
        return;
      }

      try {
        const sessionDocRef = doc(db, "activeSessions", authUser.uid);
        const sessionSnap = await getDoc(sessionDocRef);
        const now = Date.now();
        const sessionTimeoutMs = 5 * 60 * 1000;

        if (sessionSnap.exists()) {
          const data = sessionSnap.data();
          const existingSessionId =
            typeof data.sessionId === "string" ? data.sessionId : "";
          const updatedAt = Number(data.updatedAt ?? 0);
          const isActive =
            existingSessionId !== "" &&
            now - updatedAt < sessionTimeoutMs;

          if (isActive && existingSessionId !== storedSessionId) {
            window.localStorage.removeItem(sessionStorageKey);
            setAuthError(
              "このアカウントは現在、ほかのブラウザまたは端末で利用中です。先にログアウトしてください",
            );
            await signOut(auth);
            return;
          }
        }

        await setDoc(
          sessionDocRef,
          {
            userId: authUser.uid,
            sessionId: storedSessionId,
            updatedAt: now,
          },
          { merge: true },
        );

        sessionIdRef.current = storedSessionId;
        setSessionChecked(true);
      } catch (error) {
        console.error("ブラウザセッションの復元失敗", error);
        setAuthError("ログイン状態の確認に失敗しました");
        await signOut(auth);
      }
    };

    void restoreBrowserSession();
  }, [authChecked, authUser, sessionChecked, isAuthLoading]);

  useEffect(() => {
    if (!authChecked) return;
    if (didLoadLastReadingStateRef.current) return;

    if ("scrollRestoration" in window.history) {
      window.history.scrollRestoration = "manual";
    }

    refreshStoryProgressSummaries();

    // ログイン直後は前回の作品を自動では開かない。
    // 読書位置は、ユーザーが作品を選択したときにFirestoreから復元する。
    pendingResumeProgressRef.current = null;
    pendingFreshStartWorkIdRef.current = null;
    isRestoringProgressRef.current = false;

    setRecentAozoraBooks(loadRecentAozoraBooksFromStorage());

    didLoadLastReadingStateRef.current = true;
  }, [authChecked, authUser]);

  useEffect(() => {
    if (!authChecked || !authUser) return;

    setParticipantId(authUser.uid);
    setJoinedAt(Date.now());
  }, [authChecked, authUser]);

  useEffect(() => {
    currentParagraphIndexRef.current = currentParagraphIndex;
  }, [currentParagraphIndex]);

  // 現在開いている作品を参加者情報へ即時反映する。
  // 同じ作品を読んでいる参加者だけをリアルタイム表示するために使用する。
  useEffect(() => {
    if (!authUser || !participantId || !joinedAt) return;
    if (document.visibilityState !== "visible") return;

    void setDoc(
      doc(db, "participants", participantId),
      {
        name: usernameRef.current || "名前なし",
        userId: authUser.uid,
        workId: currentWork.workId,
        isReading: true,
        readerMode: readerModeRef.current,
        paragraphIndex: currentParagraphIndexRef.current,
        joinedAt,
        updatedAt: Date.now(),
      },
      { merge: true },
    );
  }, [participantId, joinedAt, authUser?.uid, currentWork.workId, readerMode]);

  useEffect(() => {
    usernameRef.current = username;
  }, [username]);

  useEffect(() => {
    selectedStoryRef.current = selectedStory;
  }, [selectedStory]);

  useEffect(() => {
    currentWorkRef.current = currentWork;
  }, [currentWork]);

  useEffect(() => {
    layoutModeRef.current = layoutMode;
  }, [layoutMode]);

  useEffect(() => {
    autoScrollSpeedRef.current = autoSpeed;
  }, [autoSpeed]);

  useEffect(() => {
    const sessionId = readingSessionIdRef.current;
    if (!sessionId) {
      activeVisibleNameKeysRef.current.clear();
      return;
    }

    scanVisibleReadingDisplay();
    const timer = window.setInterval(scanVisibleReadingDisplay, 500);
    return () => window.clearInterval(timer);
  }, [readingSessionVersion, visibleParticipants, visibleReactions, participantId, authUser?.uid]);

  useEffect(() => {
    const sessionId = readingSessionIdRef.current;
    if (!sessionId) return;

    let previous = {
      width: window.innerWidth,
      height: window.innerHeight,
      orientation: window.innerWidth >= window.innerHeight ? "landscape" as const : "portrait" as const,
    };
    let debounceTimer: number | null = null;

    const recordViewportChange = () => {
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        if (readingSessionIdRef.current !== sessionId) return;
        const next = {
          width: window.innerWidth,
          height: window.innerHeight,
          orientation: window.innerWidth >= window.innerHeight ? "landscape" as const : "portrait" as const,
        };
        if (next.width === previous.width && next.height === previous.height) return;

        const before = previous;
        previous = next;
        const createdAt = Date.now();
        void saveReadingEvent("viewport_change", {
          action: before.orientation === next.orientation ? "resize" : "orientation_change",
          previousViewportWidth: before.width,
          previousViewportHeight: before.height,
          viewportWidth: next.width,
          viewportHeight: next.height,
          previousOrientation: before.orientation,
          orientation: next.orientation,
        }, { sessionId, createdAt }).catch((error) => {
          console.error("画面サイズ変更ログ保存失敗", error);
        });
      }, 250);
    };

    window.addEventListener("resize", recordViewportChange);
    window.addEventListener("orientationchange", recordViewportChange);
    return () => {
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      window.removeEventListener("resize", recordViewportChange);
      window.removeEventListener("orientationchange", recordViewportChange);
    };
  }, [readingSessionVersion]);

  useEffect(() => {
    readingUnitsLengthRef.current = readingUnits.length;
  }, [readingUnits.length]);


useEffect(() => {
  if (!authUser) return;
  if (readingUnits.length <= 0) return;

  const timer = window.setInterval(() => {
    if (!readingSessionIdRef.current) return;
    if (document.visibilityState !== "visible") return;
    if (isPageLeavingRef.current) return;
    if (isRestoringProgressRef.current) return;
    if (!isInitialProgressResolvedRef.current) return;

    const now = Date.now();

    if (now - lastPositionLogAtRef.current < 9000) return;

    lastPositionLogAtRef.current = now;
    readingSessionLastActiveAtRef.current = now;

    if (readingSessionIdRef.current) {
      const unitsLength = readingUnitsLengthRef.current;
      const lastIndex =
        unitsLength > 0
          ? Math.max(
              0,
              Math.min(
                currentParagraphIndexRef.current,
                unitsLength - 1,
              ),
            )
          : 0;
      const lastPercent =
        unitsLength > 0
          ? getDisplayPercent(lastIndex, unitsLength)
          : 0;

      void setDoc(
        doc(db, "readingSessions", readingSessionIdRef.current),
        {
          lastSeenAt: now,
          lastParagraphIndex: lastIndex,
          lastPercent,
        },
        { merge: true },
      ).catch((error) => {
        console.error("読書セッション生存確認更新失敗", error);
      });
    }

    void saveReadingEvent("position").catch((error) => {
      console.error("読書位置ログ保存失敗", error);
    });
  }, 10000);

  return () => {
    window.clearInterval(timer);
  };
}, [authUser?.uid, readingUnits.length, currentWork.workId]);

  useEffect(() => {
    if (loadMode !== "preset") return;

    if (!hasSelectedWork) {
      setParagraphs([]);
      return;
    }

    const story = stories[selectedStory];
    const presetWork = createPresetWork(selectedStory);
    setCurrentWork(presetWork);
    currentWorkRef.current = presetWork;

    if (authUser) {
      void setDoc(
        doc(db, "works", presetWork.workId),
        {
          ...presetWork,
          updatedAt: Date.now(),
        },
        { merge: true },
      ).catch((error) => {
        console.error("作品情報の保存失敗", error);
      });
    }

    const requestId = textLoadRequestIdRef.current + 1;
    textLoadRequestIdRef.current = requestId;

    const loadText = async () => {
      // 作品切り替え中の一瞬の0%・100%保存を防ぐ。
      isRestoringProgressRef.current = true;
      isInitialProgressResolvedRef.current = false;
      setCurrentParagraphIndex(0);
      currentParagraphIndexRef.current = 0;
      paragraphRefs.current = [];

      if (!("textFile" in story)) {
        if (textLoadRequestIdRef.current === requestId) {
          setParagraphs([]);
          isRestoringProgressRef.current = false;
        }
        return;
      }

      try {
        const response = await fetch(story.textFile);
        const rawText = await response.text();

        if (textLoadRequestIdRef.current !== requestId) return;

        const cleanedParagraphs = cleanAozoraText(
          rawText,
          story.title,
          story.author,
          story.textSource,
        );

        setParagraphs(cleanedParagraphs);
      } catch (error) {
        console.error("本文読み込み失敗", error);

        if (textLoadRequestIdRef.current === requestId) {
          setParagraphs([]);
          isRestoringProgressRef.current = false;
        }
      }
    };

    loadText();
  }, [selectedStory, authUser, hasSelectedWork]);

  useEffect(() => {
    if (readingUnits.length === 0) return;
    if (!didLoadLastReadingStateRef.current) return;

    const switchTarget = layoutSwitchTargetRef.current;

    if (switchTarget && switchTarget.targetMode === layoutMode) {
      const targetIndex = getFirstUnitIndexInParagraph(
        switchTarget.paragraphIndex,
      );

      layoutSwitchTargetRef.current = null;

      isRestoringProgressRef.current = true;
      isProgrammaticScrollRef.current = true;

      setCurrentParagraphIndex(targetIndex);
      currentParagraphIndexRef.current = targetIndex;
      updateLocalParticipant(targetIndex);

      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          scrollToFocus(targetIndex, layoutMode);

          window.setTimeout(
            () => {
              writeReadingProgress(
                authUser?.uid ?? "",
                selectedStoryRef.current,
                layoutMode,
                targetIndex,
                readingUnits.length,
                readingAreaRef.current?.scrollLeft ?? 0,
                readingAreaRef.current?.scrollTop ?? 0,
              );

              refreshStoryProgressSummaries();

              lastStableParagraphIndexRef.current = targetIndex;
              isRestoringProgressRef.current = false;
              isProgrammaticScrollRef.current = false;
              isInitialProgressResolvedRef.current = true;
            },
            layoutMode === "horizontal" ? 320 : 220,
          );
        });
      });

      return;
    }

    const pendingResumeProgress = pendingResumeProgressRef.current;

    if (
      pendingResumeProgress &&
      pendingResumeProgress.workId === currentWorkRef.current.workId
    ) {
      pendingResumeProgressRef.current = null;

      restoreReadingProgress(
        {
          storyKey: isStoryKey(pendingResumeProgress.storyKey)
            ? pendingResumeProgress.storyKey
            : selectedStory,
          layoutMode: pendingResumeProgress.layoutMode,
          currentParagraphIndex: pendingResumeProgress.currentParagraphIndex,
          scrollLeft: pendingResumeProgress.scrollLeft,
          scrollTop: pendingResumeProgress.scrollTop,
          readingUnitsLength: pendingResumeProgress.readingUnitsLength,
          savedAt: pendingResumeProgress.updatedAt,
        },
        pendingResumeProgress.layoutMode,
      );
      return;
    }

    const pendingFreshStartWorkId = pendingFreshStartWorkIdRef.current;

    if (
      pendingFreshStartWorkId &&
      pendingFreshStartWorkId === currentWorkRef.current.workId
    ) {
      pendingFreshStartWorkIdRef.current = null;

      resetToBeginning(layoutMode);
      lastStableParagraphIndexRef.current = 0;

      window.setTimeout(() => {
        isRestoringProgressRef.current = false;
        isProgrammaticScrollRef.current = false;
        isInitialProgressResolvedRef.current = true;
      }, 350);

      return;
    }

    // URL作品を新しく開いた場合は、選択中プリセット作品のlocalStorageを
    // 誤って適用しない。履歴から開いた場合は上のpendingResumeProgressで復元済み。
    if (currentWorkRef.current.type === "url") {
      resetToBeginning(layoutMode);
      lastStableParagraphIndexRef.current = 0;

      window.setTimeout(() => {
        isRestoringProgressRef.current = false;
        isProgrammaticScrollRef.current = false;
        isInitialProgressResolvedRef.current = true;
      }, 350);
      return;
    }

    // Firestoreに読書履歴がない作品は、必ず文頭から開始する。
    // 古いlocalStorageの読書位置は適用しない。
    resetToBeginning(layoutMode);
    lastStableParagraphIndexRef.current = 0;
    refreshStoryProgressSummaries();

    window.setTimeout(() => {
      isRestoringProgressRef.current = false;
      isProgrammaticScrollRef.current = false;
      isInitialProgressResolvedRef.current = true;
    }, 350);
  }, [
    readingUnits.length,
    selectedStory,
    layoutMode,
    paragraphs.length,
    readingUnitsByParagraph,
  ]);

  useEffect(() => {
    if (!currentGroup) {
      setParticipants([]);
      return;
    }

    const q = query(
      collection(db, "participants"),
      where("groupId", "==", currentGroup.id),
    );

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const data = snapshot.docs
        .map((docData) =>
          normalizeParticipant(docData.data(), docData.id),
        )
        .filter((participant) =>
          currentGroup.memberIds.includes(participant.id),
        );

      setParticipants(data);
    });

    return () => unsubscribe();
  }, [currentGroup]);

  useEffect(() => {
    const handleLeave = () => {
      isPageLeavingRef.current = true;

      if (authUser && participantId) {
        void setDoc(
          doc(db, "participants", participantId),
          {
            isReading: false,
            updatedAt: Date.now(),
          },
          { merge: true },
        );
      }

      // 読み込み・復元途中の値を終了時に保存しない。
      if (Date.now() < restoreGuardUntilRef.current) return;
      if (isRestoringProgressRef.current) return;
      if (!isInitialProgressResolvedRef.current) return;
      if (readingUnitsLengthRef.current <= 0) return;

      const scrollLeft = readingAreaRef.current?.scrollLeft ?? 0;
      const scrollTop = readingAreaRef.current?.scrollTop ?? 0;
      const stableIndex = Math.max(
        0,
        Math.min(
          lastStableParagraphIndexRef.current,
          readingUnitsLengthRef.current - 1,
        ),
      );

      // localStorageはプリセット作品だけに使う。
      if (currentWorkRef.current.type === "preset") {
        writeReadingProgress(
          authUser?.uid ?? "",
          selectedStoryRef.current,
          layoutModeRef.current,
          stableIndex,
          readingUnitsLengthRef.current,
          scrollLeft,
          scrollTop,
        );
      }

      saveReadingProgressToFirestore(
        stableIndex,
        readingUnitsLengthRef.current,
        scrollLeft,
        scrollTop,
      );
    };

    const handleVisibilityChange = () => {
  if (document.visibilityState === "hidden") {
    if (
      readingSessionIdRef.current &&
      readingSessionHiddenAtRef.current === null
    ) {
      const hiddenAt = Date.now();
      readingSessionHiddenAtRef.current = hiddenAt;

      void saveReadingEvent("visibility_hidden", { hiddenAt }, { createdAt: hiddenAt }).catch((error) => {
  console.error("タブ離脱ログ保存失敗", error);
});
    }

    handleLeave();
  } else {
    if (
      readingSessionIdRef.current &&
      readingSessionHiddenAtRef.current !== null
    ) {
      const hiddenAt = readingSessionHiddenAtRef.current;
      const resumedAt = Date.now();
      const hiddenDurationMs = Math.max(0, resumedAt - hiddenAt);
      readingSessionInactiveDurationRef.current += hiddenDurationMs;

      void saveReadingEvent("visibility_visible", {
        hiddenAt,
        resumedAt,
        hiddenDurationMs,
      }, { createdAt: resumedAt }).catch((error) => {
        console.error("タブ復帰ログ保存失敗", error);
      });

      readingSessionHiddenAtRef.current = null;
      readingSessionLastActiveAtRef.current = Date.now();
    }
        isPageLeavingRef.current = false;

        if (authUser && participantId) {
          const activeWork =
            currentWorkRef.current ??
            getFallbackCurrentWork(selectedStoryRef.current);

          void setDoc(
            doc(db, "participants", participantId),
            {
              name: usernameRef.current || "名前なし",
              userId: authUser.uid,
              groupId: currentGroup?.id ?? "",
              workId: activeWork.workId,
              isReading: true,
              readerMode: readerModeRef.current,
              paragraphIndex: currentParagraphIndexRef.current,
              joinedAt: joinedAt || Date.now(),
              updatedAt: Date.now(),
            },
            { merge: true },
          );
        }
      }
    };

    window.addEventListener("pagehide", handleLeave);
    window.addEventListener("beforeunload", handleLeave);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      // React Strict Modeの検証用cleanupで読書位置を保存しない。
      window.removeEventListener("pagehide", handleLeave);
      window.removeEventListener("beforeunload", handleLeave);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [participantId, currentGroup]);

  useEffect(() => {
    if (!currentGroup) {
      setReactions([]);
      return;
    }

    const q = query(
      collection(db, "reactions"),
      where("groupId", "==", currentGroup.id),
    );

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const data = snapshot.docs.map((docData) =>
        normalizeReaction(docData.data(), docData.id),
      );

      setReactions(data);
    });

    return () => unsubscribe();
  }, [currentGroup]);

  useEffect(() => {
    if (!authUser) {
      setUserReadingProgresses([]);
      return;
    }

    // 履歴一覧に必要なのはログイン中の利用者の位置だけなので、
    // コレクション全体を購読せず本人の文書に絞って読み取る。
    const q = query(
      collection(db, "readingProgress"),
      where("userId", "==", authUser.uid),
    );

    const unsubscribe = onSnapshot(q, async (snapshot) => {
      const candidateProgresses = snapshot.docs
        .map((docData) => ({
          ...normalizeUserReadingProgress(docData.data()),
          docId: docData.id,
        }))
        .filter((progress) => progress.workId.trim() !== "")
        .filter((progress) => !deletedTextWorkIdsRef.current.has(progress.workId));

      const textWorkIds = Array.from(
        new Set(
          candidateProgresses
            .filter((progress) => progress.workType === "text")
            .map((progress) => progress.workId),
        ),
      );

      const existingTextWorkIds = new Set<string>();

      await Promise.all(
        textWorkIds.map(async (workId) => {
          try {
            const workSnapshot = await getDoc(doc(db, "works", workId));
            if (workSnapshot.exists()) {
              existingTextWorkIds.add(workId);
            }
          } catch (error) {
            // 履歴は閲覧権限の証明ではない。共有グループ退出後などの権限拒否を
            // 「作品がない」と扱ったり、画面エラーにしたりしない。
            // 本文を開くときのサーバー側権限確認はopenStoredTextWorkで別途行う。
            const code = (error as { code?: string } | null)?.code;
            if (code !== "permission-denied") {
              console.error("TXT作品の存在確認に失敗", workId, error);
            }
            // 権限拒否・一時的な通信エラーのどちらでも履歴は保持する。
            existingTextWorkIds.add(workId);
          }
        }),
      );

      const userProgresses = candidateProgresses.filter(
        (progress) =>
          !deletedTextWorkIdsRef.current.has(progress.workId) &&
          (progress.workType !== "text" || existingTextWorkIds.has(progress.workId)),
      );

      const latestByWorkId = new Map<string, UserReadingProgress>();

      userProgresses.forEach((progress) => {
        const current = latestByWorkId.get(progress.workId);
        if (!current || progress.updatedAt > current.updatedAt) {
          latestByWorkId.set(progress.workId, progress);
        }
      });

      latestByWorkId.forEach((latest) => {
        if (isTextWorkSaveBlocked(latest.workId)) return;
        const canonicalDocId = `${authUser.uid}_${latest.workId}`;

        if (latest.docId !== canonicalDocId) {
          void setDoc(
            doc(db, "readingProgress", canonicalDocId),
            {
              userId: latest.userId,
              username: latest.username,
              workId: latest.workId,
              workType: latest.workType,
              title: latest.title,
              author: latest.author,
              sourceUrl: latest.sourceUrl,
              storyKey: latest.storyKey,
              layoutMode: latest.layoutMode,
              currentParagraphIndex: latest.currentParagraphIndex,
              readingUnitsLength: latest.readingUnitsLength,
              percent: latest.percent,
              scrollLeft: latest.scrollLeft,
              scrollTop: latest.scrollTop,
              updatedAt: latest.updatedAt,
            },
            { merge: true },
          );
        }
      });

      userProgresses.forEach((progress) => {
        if (isTextWorkSaveBlocked(progress.workId)) return;
        const canonicalDocId = `${authUser.uid}_${progress.workId}`;
        const latest = latestByWorkId.get(progress.workId);

        if (progress.docId && progress.docId !== canonicalDocId) {
          void deleteDoc(doc(db, "readingProgress", progress.docId));
          return;
        }
      });

      const data = Array.from(latestByWorkId.values())
        .sort((a, b) => b.updatedAt - a.updatedAt)
        ;

      setUserReadingProgresses(data);
    });

    return () => unsubscribe();
  }, [authUser]);

  const saveParticipantToFirestore = async (
    nextName: string,
    nextParagraphIndex: number,
  ) => {
    if (!authUser || !participantId || !joinedAt) return;

    const activeWork =
      currentWorkRef.current ??
      getFallbackCurrentWork(selectedStoryRef.current);

    await setDoc(
      doc(db, "participants", participantId),
      {
        name: nextName || usernameRef.current || "名前なし",
        userId: authUser.uid,
        groupId: currentGroup?.id ?? "",
        workId: activeWork.workId,
        isReading: true,
        readerMode: readerModeRef.current,
        paragraphIndex: nextParagraphIndex,
        joinedAt,
        updatedAt: Date.now(),
      },
      { merge: true },
    );
  };

  const updateLocalParticipant = (nextParagraphIndex: number) => {
    if (!participantId) return;

    const activeWork =
      currentWorkRef.current ??
      getFallbackCurrentWork(selectedStoryRef.current);

    setParticipants((prev) => {
      const exists = prev.some(
        (participant) => participant.id === participantId,
      );

      if (!exists) {
        return [
          ...prev,
          {
            id: participantId,
            name: usernameRef.current || "名前なし",
            groupId: currentGroup?.id ?? "",
            workId: activeWork.workId,
            isReading: true,
            readerMode: readerModeRef.current,
            paragraphIndex: nextParagraphIndex,
            joinedAt: joinedAt || Date.now(),
            updatedAt: Date.now(),
          },
        ];
      }

      return prev.map((participant) =>
        participant.id === participantId
          ? {
              ...participant,
              name: usernameRef.current || participant.name,
              groupId: currentGroup?.id ?? participant.groupId,
              workId: activeWork.workId,
              isReading: true,
              readerMode: readerModeRef.current,
              paragraphIndex: nextParagraphIndex,
              updatedAt: Date.now(),
            }
          : participant,
      );
    });
  };

  const getFocusX = (mode: LayoutMode, areaRect: DOMRect) => {
    // 標準は文頭を右寄りへ。2文グループも中央より少し右を基準にする。
    // 手動スクロール・自動スクロール・位置復元で同じ基準を使う。
    const ratio = mode === "grouped" ? 0.65 : 0.82;
    return areaRect.left + areaRect.width * ratio;
  };

  const getFocusY = (areaRect: DOMRect) => {
    // 横書き縦スクロールでは、画面中央より少し上を現在位置の基準にする。
    return areaRect.top + areaRect.height * 0.25;
  };

  // リロード復元時に、保存された読書単位を確実に画面内へ戻す。
  // flex-direction: row-reverse の横スクロールでは scrollLeft の正負が
  // ブラウザごとに異なるため、絶対座標を計算せずDOM要素を直接表示する。
  const lockViewportToProgress = (
    index: number,
    mode: LayoutMode = layoutModeRef.current,
  ) => {
    const readingArea = readingAreaRef.current;
    if (!readingArea || readingUnits.length <= 0) return false;

    const safeIndex = Math.max(0, Math.min(index, readingUnits.length - 1));
    const targetUnit = readingUnits[safeIndex];

    let targetElement = paragraphRefs.current[safeIndex];

    // 通常段落・横書きでは複数の読書単位が同じDOM段落を共有する。
    // 念のため、同じ段落に属する別の読書単位のrefも探す。
    if (!targetElement && targetUnit) {
      const unitsInSameParagraph =
        readingUnitsByParagraph.get(targetUnit.paragraphIndex) ?? [];

      for (const unit of unitsInSameParagraph) {
        const candidate = paragraphRefs.current[unit.unitIndex];
        if (candidate) {
          targetElement = candidate;
          break;
        }
      }
    }

    if (!targetElement) return false;

    isProgrammaticScrollRef.current = true;

    targetElement.scrollIntoView({
      behavior: "auto",
      block: mode === "horizontal" ? "center" : "nearest",
      inline: mode === "horizontal" ? "nearest" : "center",
    });

    requestAnimationFrame(() => {
      const areaRect = readingArea.getBoundingClientRect();
      const targetRect = targetElement.getBoundingClientRect();

      if (mode === "horizontal") {
        const diff =
          targetRect.top + targetRect.height / 2 - getFocusY(areaRect);
        readingArea.scrollBy({ top: diff, left: 0, behavior: "auto" });
      } else {
        const targetPoint =
          mode === "normal"
            ? targetRect.right
            : targetRect.left + targetRect.width / 2;
        const diff = targetPoint - getFocusX(mode, areaRect);

        readingArea.scrollBy({ left: diff, top: 0, behavior: "auto" });
      }
    });

    return true;
  };

  const scrollToFocus = (index: number, mode: LayoutMode = layoutMode) => {
    lockViewportToProgress(index, mode);
  };

  // 端末の向きが変わる間は現在の読書単位を固定し、レイアウトが落ち着いてから
  // 同じ単位を再表示する。回転中のscrollイベントは進行・後退ログへ反映しない。
  useEffect(() => {
    let pendingIndex: number | null = null;
    let settleTimer: number | null = null;
    let restoreFrame1 = 0;
    let restoreFrame2 = 0;
    let releaseTimer: number | null = null;
    let orientation = window.innerWidth >= window.innerHeight ? "landscape" : "portrait";

    const beginRestore = () => {
      if (!hasSelectedWorkRef.current || !isInitialProgressResolvedRef.current || readingUnits.length === 0) return;
      if (pendingIndex === null) {
        pendingIndex = Math.max(0, Math.min(currentParagraphIndexRef.current, readingUnits.length - 1));
        isProgrammaticScrollRef.current = true;
        restoreGuardUntilRef.current = Date.now() + 5000;
      }

      if (settleTimer !== null) window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(() => {
        settleTimer = null;
        restoreFrame1 = window.requestAnimationFrame(() => {
          restoreFrame2 = window.requestAnimationFrame(() => {
            if (pendingIndex === null || !hasSelectedWorkRef.current) return;
            const safeIndex = Math.min(pendingIndex, Math.max(0, readingUnits.length - 1));
            currentParagraphIndexRef.current = safeIndex;
            lastStableParagraphIndexRef.current = safeIndex;
            setCurrentParagraphIndex(safeIndex);
            lockViewportToProgress(safeIndex, layoutModeRef.current);
            pendingIndex = null;

            if (releaseTimer !== null) window.clearTimeout(releaseTimer);
            releaseTimer = window.setTimeout(() => {
              releaseTimer = null;
              restoreGuardUntilRef.current = 0;
              isProgrammaticScrollRef.current = false;
            }, 120);
          });
        });
      }, 180);
    };

    const handleOrientationChange = () => {
      orientation = window.innerWidth >= window.innerHeight ? "landscape" : "portrait";
      beginRestore();
    };

    const handleResize = () => {
      const nextOrientation = window.innerWidth >= window.innerHeight ? "landscape" : "portrait";
      if (nextOrientation === orientation && pendingIndex === null) return;
      orientation = nextOrientation;
      beginRestore();
    };

    window.addEventListener("orientationchange", handleOrientationChange);
    window.addEventListener("resize", handleResize);
    return () => {
      window.removeEventListener("orientationchange", handleOrientationChange);
      window.removeEventListener("resize", handleResize);
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      if (releaseTimer !== null) window.clearTimeout(releaseTimer);
      if (restoreFrame1) window.cancelAnimationFrame(restoreFrame1);
      if (restoreFrame2) window.cancelAnimationFrame(restoreFrame2);
      if (pendingIndex !== null) {
        restoreGuardUntilRef.current = 0;
        isProgrammaticScrollRef.current = false;
      }
    };
  }, [readingUnits.length]);

  const changeImmersiveMode = (enabled: boolean) => {
    if (enabled === isImmersive) return;
    pendingImmersiveIndexRef.current = currentParagraphIndexRef.current;
    isProgrammaticScrollRef.current = true;
    restoreGuardUntilRef.current = Date.now() + 600;
    setIsImmersiveAutoSettingsOpen(false);
    setIsImmersive(enabled);
  };

  useEffect(() => {
    const index = pendingImmersiveIndexRef.current;
    if (index === null) return;
    pendingImmersiveIndexRef.current = null;

    let secondFrame = 0;
    const firstFrame = window.requestAnimationFrame(() => {
      secondFrame = window.requestAnimationFrame(() => {
        scrollToFocus(index, layoutModeRef.current);
        window.setTimeout(() => {
          isProgrammaticScrollRef.current = false;
          restoreGuardUntilRef.current = 0;
        }, 450);
      });
    });

    return () => {
      window.cancelAnimationFrame(firstFrame);
      if (secondFrame) window.cancelAnimationFrame(secondFrame);
    };
  }, [isImmersive, readingUnits.length]);

  const updateActiveUnitByCenter = () => {
    if (Date.now() < restoreGuardUntilRef.current) return;
    if (isProgrammaticScrollRef.current) return;
    if (isRestoringProgressRef.current) return;
    if (!isInitialProgressResolvedRef.current) return;
    if (isPageLeavingRef.current) return;

    if (scrollFrameRef.current !== null) {
      cancelAnimationFrame(scrollFrameRef.current);
    }

    scrollFrameRef.current = requestAnimationFrame(() => {
      scrollFrameRef.current = null;

      // requestAnimationFrameを予約した後に、URL作品の復元や
      // プログラムによるスクロールが始まる可能性があるため、
      // 実行直前にも状態を確認する。
      if (Date.now() < restoreGuardUntilRef.current) return;
      if (isProgrammaticScrollRef.current) return;
      if (isRestoringProgressRef.current) return;
      if (!isInitialProgressResolvedRef.current) return;
      if (isPageLeavingRef.current) return;

      const readingArea = readingAreaRef.current;
      if (!readingArea) return;

      const activeLayoutMode = layoutModeRef.current;
      const areaRect = readingArea.getBoundingClientRect();

      let nearestIndex = currentParagraphIndexRef.current;
      let nearestDistance = Infinity;

      paragraphRefs.current.forEach((element, index) => {
        if (!element) return;

        const rect = element.getBoundingClientRect();

        const targetPoint =
          activeLayoutMode === "horizontal"
            ? rect.top
            : activeLayoutMode === "normal"
              ? rect.right
              : rect.left + rect.width / 2;

        const focusPoint =
          activeLayoutMode === "horizontal"
            ? getFocusY(areaRect)
            : getFocusX(activeLayoutMode, areaRect);

        const distance = Math.abs(targetPoint - focusPoint);

        if (distance < nearestDistance) {
          nearestDistance = distance;
          nearestIndex = index;
        }
      });

      if (nearestIndex === currentParagraphIndexRef.current) return;

      // DOM位置の判定中に復元処理が始まった場合は、誤った段落を
      // 現在位置として保存しないよう、更新直前にも再確認する。
      if (Date.now() < restoreGuardUntilRef.current) return;
      if (isProgrammaticScrollRef.current) return;
      if (isRestoringProgressRef.current) return;
      if (!isInitialProgressResolvedRef.current) return;
      if (isPageLeavingRef.current) return;

      const previousIndex = currentParagraphIndexRef.current;
      if (nearestIndex < previousIndex && !isAutoScroll) {
        const candidateStart = backtrackCandidateStartRef.current ?? previousIndex;
        if (candidateStart - nearestIndex >= 2 && Date.now() - lastBacktrackLoggedAtRef.current >= 1200) {
          const createdAt = Date.now();
          void saveReadingEvent("reading_backtrack", {
            action: "scroll_backward",
            fromParagraphIndex: candidateStart,
            toParagraphIndex: nearestIndex,
            movementDistance: candidateStart - nearestIndex,
          }, { paragraphIndex: nearestIndex, createdAt }).catch((error) => {
            console.error("読書位置後退ログ保存失敗", error);
          });
          backtrackCandidateStartRef.current = nearestIndex;
          lastBacktrackLoggedAtRef.current = createdAt;
        } else {
          backtrackCandidateStartRef.current = candidateStart;
        }
      } else if (nearestIndex > previousIndex) {
        backtrackCandidateStartRef.current = null;
      }

      setCurrentParagraphIndex(nearestIndex);
      currentParagraphIndexRef.current = nearestIndex;
      lastStableParagraphIndexRef.current = nearestIndex;
      updateLocalParticipant(nearestIndex);
      saveReadingProgress(nearestIndex);

      if (isAdmitted) {
        saveParticipantToFirestore(usernameRef.current, nearestIndex);
      }
    });
  };

  const moveToParagraph = (
    nextIndex: number,
    mode: LayoutMode = layoutMode,
    options: { rememberReturnPoint?: boolean; action?: string } = {},
  ) => {
    const safeIndex = Math.max(0, Math.min(nextIndex, readingUnits.length - 1));
    const fromPosition = currentParagraphIndexRef.current;

    if (options.action && safeIndex !== fromPosition) {
      void saveReadingEvent("readhead_move", {
        action: options.action,
        fromParagraphIndex: fromPosition,
        toParagraphIndex: safeIndex,
        movementDistance: Math.abs(safeIndex - fromPosition),
      }, { paragraphIndex: safeIndex }).catch((error) => {
        console.error("読書位置操作ログ保存失敗", error);
      });
    }

    if (
      options.rememberReturnPoint &&
      returnIndex === null &&
      safeIndex !== currentParagraphIndexRef.current
    ) {
      setReturnIndex(currentParagraphIndexRef.current);
      showReadingProgressNotice("元の位置を一時保存しました");
    }

    setCurrentParagraphIndex(safeIndex);
    currentParagraphIndexRef.current = safeIndex;
    lastStableParagraphIndexRef.current = safeIndex;

    updateLocalParticipant(safeIndex);

    // キー操作やクリックによるスクロール中は、
    // onScroll側の中央判定でマーカーを上書きしない。
    isProgrammaticScrollRef.current = true;

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        scrollToFocus(safeIndex, mode);
        saveReadingProgress(safeIndex);

        window.setTimeout(
          () => {
            isProgrammaticScrollRef.current = false;
          },
          layoutModeRef.current === "horizontal" ? 300 : 120,
        );
      });
    });

    if (isAdmitted) {
      saveParticipantToFirestore(usernameRef.current, safeIndex);
    }
  };

  const moveToNormalParagraph = (
    nextParagraphIndex: number,
    mode: LayoutMode = layoutMode,
    options: { rememberReturnPoint?: boolean; action?: string } = {},
  ) => {
    const safeParagraphIndex = Math.max(
      0,
      Math.min(nextParagraphIndex, paragraphs.length - 1),
    );

    const firstUnit = readingUnitsByParagraph.get(safeParagraphIndex)?.[0];

    if (!firstUnit) return;

    moveToParagraph(firstUnit.unitIndex, mode, options);
  };

  useEffect(() => {
    if (!isAutoScroll) return;

    const readingArea = readingAreaRef.current;
    if (!readingArea) return;

    let animationId = 0;
    let lastTime = performance.now();
    let virtualScrollLeft = readingArea.scrollLeft;
    let virtualScrollTop = readingArea.scrollTop;

    const updateReadingPositionForOthers = () => {
      if (Date.now() < restoreGuardUntilRef.current || isProgrammaticScrollRef.current) return;
      const areaRect = readingArea.getBoundingClientRect();

      let nearestIndex = currentParagraphIndexRef.current;
      let nearestDistance = Infinity;

      paragraphRefs.current.forEach((element, index) => {
        if (!element) return;

        const rect = element.getBoundingClientRect();

        const targetPoint =
          layoutMode === "horizontal"
            ? rect.top
            : layoutMode === "normal"
              ? rect.right
              : rect.left + rect.width / 2;

        const focusPoint =
          layoutMode === "horizontal"
            ? getFocusY(areaRect)
            : getFocusX(layoutMode, areaRect);

        const distance = Math.abs(targetPoint - focusPoint);

        if (distance < nearestDistance) {
          nearestDistance = distance;
          nearestIndex = index;
        }
      });

      if (nearestIndex === currentParagraphIndexRef.current) return;

      setCurrentParagraphIndex(nearestIndex);
      currentParagraphIndexRef.current = nearestIndex;
      updateLocalParticipant(nearestIndex);
      saveReadingProgress(nearestIndex);

      if (isAdmitted) {
        saveParticipantToFirestore(usernameRef.current, nearestIndex);
      }
    };

    const smoothScroll = (now: number) => {
      if (Date.now() < restoreGuardUntilRef.current || isProgrammaticScrollRef.current) {
        virtualScrollLeft = readingArea.scrollLeft;
        virtualScrollTop = readingArea.scrollTop;
        lastTime = now;
        animationId = requestAnimationFrame(smoothScroll);
        return;
      }

      // Background tabs must not jump forward when animation frames resume.
      const deltaTime = Math.min(0.1, (now - lastTime) / 1000);
      lastTime = now;

      const text = readingArea.querySelector<HTMLElement>(".font-serif");
      const style = getComputedStyle(text ?? readingArea);
      const fontSize = parseFloat(style.fontSize) || 20.8;
      const lineHeight = parseFloat(style.lineHeight) || fontSize * 2.2;
      const horizontal = layoutMode === "horizontal";
      // Match text passing per second, rather than raw pixels on different screens.
      const lineLength = horizontal
        ? (text?.clientWidth ?? readingArea.clientWidth)
        : Math.min(text?.clientHeight || readingArea.clientHeight, readingArea.clientHeight);
      const charactersPerLine = Math.max(1, lineLength / fontSize);
      const pixelsPerSecond = AUTO_SCROLL_SPEED * (lineHeight / 45.76) * (30 / charactersPerLine);

      if (layoutMode === "horizontal") {
        virtualScrollTop += pixelsPerSecond * deltaTime;
        readingArea.scrollTop = virtualScrollTop;
      } else {
        virtualScrollLeft -= pixelsPerSecond * deltaTime;
        readingArea.scrollLeft = virtualScrollLeft;
      }

      updateReadingPositionForOthers();

      if (layoutMode !== "horizontal" && virtualScrollLeft <= 0) {
        changeAutoScroll(false);
        return;
      }

      if (
        layoutMode === "horizontal" &&
        readingArea.scrollTop + readingArea.clientHeight >=
          readingArea.scrollHeight - 2
      ) {
        changeAutoScroll(false);
        return;
      }

      animationId = requestAnimationFrame(smoothScroll);
    };

    animationId = requestAnimationFrame(smoothScroll);

    return () => {
      cancelAnimationFrame(animationId);
    };
  }, [isAutoScroll, layoutMode, isAdmitted, AUTO_SCROLL_SPEED, isImmersive]);

  const handleAddReaction = async () => {
    if (!authUser || isSubmittingReactionRef.current) return;
    isSubmittingReactionRef.current = true;

    try {
      const activeWork =
        currentWorkRef.current ??
        getFallbackCurrentWork(selectedStoryRef.current);

      if (!currentGroup) return;

      const reactionCreatedAt = Date.now();
      const reactionTargetParagraphIndex = currentReadingUnit?.paragraphIndex ?? activeParagraphIndex;
      const reactionDoc = await addDoc(collection(db, "reactions"), {
        sessionId: readingSessionIdRef.current ?? "",
        storyKey: selectedStoryRef.current,
        groupId: currentGroup.id,
        workId: activeWork.workId,
        workTitle: activeWork.title,
        workAuthor: activeWork.author,
        workType: activeWork.type,
        sourceUrl: activeWork.sourceUrl,
        emoji: reactionEmoji,
        comment: reactionComment,
        paragraphIndex: currentParagraphIndexRef.current,
        participantId: authUser.uid,
        participantName: usernameRef.current.trim() || "名前なし",
        userId: authUser.uid,
        username: usernameRef.current.trim() || "名前なし",
        time: new Date().toLocaleTimeString("ja-JP", {
          hour: "2-digit",
          minute: "2-digit",
        }),
        createdAt: reactionCreatedAt,
      });
      await saveReadingEvent("reaction", {
        reactionEmoji,
        reactionComment,
        reactionId: reactionDoc.id,
        targetParagraphIndex: reactionTargetParagraphIndex,
      }, { createdAt: reactionCreatedAt });

      if (readingSessionIdRef.current) {
        const sessionRef = doc(db, "readingSessions", readingSessionIdRef.current);
        await runTransaction(db, async transaction => {
          const sessionSnapshot = await transaction.get(sessionRef);
          if (!sessionSnapshot.exists()) return;
          const currentCount = Number(sessionSnapshot.data().reactionCount) || 0;
          transaction.update(sessionRef, { reactionCount: currentCount + 1 });
        });
      }

      setReactionComment("");
    } finally {
      isSubmittingReactionRef.current = false;
    }
  };

  const handleDeleteReaction = async (reactionId: string, kind: ReactionDeletionKind) => {
    if (!authUser) return;
    const reactionRef = doc(db, "reactions", reactionId);
    const archiveRef = doc(collection(db, "moderationArchives"));
    const eventRef = doc(collection(db, "readingEvents"));
    let deletedAt = 0;
    try {
      await runTransaction(db, async transaction => {
        const snapshot = await transaction.get(reactionRef);
        if (!snapshot.exists()) throw new Error("このリアクションはすでに削除されています。");
        const original = snapshot.data();
        deletedAt = Date.now();
        const originalAuthorId = typeof original.participantId === "string" ? original.participantId : String(original.userId ?? "");
        const isAdminAction = isResearcherAdmin && originalAuthorId !== authUser.uid;
        if (original.isDeleted === true) throw new Error("このリアクションはすでに削除されています。");
        if (originalAuthorId !== authUser.uid && !isResearcherAdmin) throw new Error("この投稿を削除する権限がありません。");
        if (kind === "comment" && (typeof original.comment !== "string" || !original.comment.trim())) {
          throw new Error("削除できるコメント本文がありません。");
        }

        const deletionTargetType = kind === "comment" ? "reaction_comment" : "reaction";
        const groupId = String(original.groupId ?? "");
        const workId = String(original.workId || (original.storyKey ? `preset_${String(original.storyKey)}` : ""));
        const targetIndex = Math.max(0, Number(original.paragraphIndex ?? 0));
        const sessionId = String(original.sessionId || readingSessionIdRef.current || "");
        transaction.set(archiveRef, {
          archiveId: archiveRef.id,
          targetType: deletionTargetType,
          targetId: reactionId,
          groupId,
          workId,
          originalAuthorId,
          deletedBy: authUser.uid,
          deletedAt,
          deletionKind: kind,
          actorType: isAdminAction ? "administrator" : "author",
          originalData: original,
        });
        if (kind === "comment") {
          transaction.update(reactionRef, {
            comment: "",
            commentDeleted: true,
            commentDeletedAt: deletedAt,
            commentDeletedBy: authUser.uid,
            commentDeletionArchiveId: archiveRef.id,
            commentDeletionActorType: isAdminAction ? "administrator" : "author",
          });
        } else {
          transaction.update(reactionRef, {
            emoji: "",
            comment: "",
            commentDeleted: true,
            isDeleted: true,
            deletedAt,
            deletedBy: authUser.uid,
            deletionKind: "reaction",
            deletionActorType: isAdminAction ? "administrator" : "author",
            moderationArchiveId: archiveRef.id,
          });
        }
        transaction.set(eventRef, {
          sessionId,
          userId: authUser.uid,
          type: "moderation_delete",
          createdAt: deletedAt,
          paragraphIndex: targetIndex,
          percent: getDisplayPercent(targetIndex, readingUnitsLengthRef.current),
          layoutMode: layoutModeRef.current,
          groupId,
          workId,
          workTitle: String(original.workTitle ?? currentWork?.title ?? ""),
          readerMode: readerModeRef.current,
          targetParagraphIndex: targetIndex,
          reactionId,
          deletionTargetType,
          deletionTargetId: reactionId,
          deletionActorId: authUser.uid,
          deletionActorName: usernameRef.current || "名前なし",
          originalAuthorId,
          deletionKind: kind,
          isAdminAction,
          featureVersion: "reaction-moderation-v1",
        });
      });
      showReadingProgressNotice(kind === "comment" ? "コメント本文を削除しました。" : "リアクションを削除しました。");
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "削除できませんでした。権限と通信状態を確認してください。");
    }
  };

  const handleReactionReplyActivity = useCallback(async (activity: ReactionReplyActivity) => {
    return saveReadingEvent(activity.type, {
      ...reactionReplyEventDetails(activity),
    }, {
      sessionId: activity.sessionId,
      groupId: activity.groupId,
      paragraphIndex: currentParagraphIndexRef.current,
      createdAt: activity.createdAt,
      eventDocumentId: reactionReplyEventDocumentId(activity.type, activity.replyId),
    });
  }, [saveReadingEvent]);

  const fetchWikiMeaning = async (word: string) => {
    const trimmedWord = word.trim();

    if (!trimmedWord) return;

    setWikiMeaning("");

    if (dictionary[trimmedWord]) return;

    setIsSearchingMeaning(true);

    try {
      const response = await fetch(
        `https://ja.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(
          trimmedWord,
        )}`,
      );

      if (!response.ok) {
        setWikiMeaning("");
        return;
      }

      const data = await response.json();
      setWikiMeaning(data.extract || "");
    } catch (error) {
      console.error("Wikipedia検索失敗", error);
      setWikiMeaning("");
    } finally {
      setIsSearchingMeaning(false);
    }
  };

  const handleSelectWord = (word: string) => {
    const trimmedWord = word.trim();

    if (!trimmedWord) return;

    const position = currentParagraphIndexRef.current;
    const now = Date.now();
    const recentAction = lastDictionaryActionRef.current;
    const isDuplicateAction = recentAction !== null
      && recentAction.word === trimmedWord
      && recentAction.position === position
      && now - recentAction.time < 450;

    setSelectedWord(trimmedWord);
    setSearchWord(trimmedWord);
    if (isDuplicateAction) return;

    lastDictionaryActionRef.current = { word: trimmedWord, position, time: now };
    const sessionId = readingSessionIdRef.current;
    const unitsLength = readingUnitsLengthRef.current;
    const sessionContext = sessionId && unitsLength > 0
      ? {
          sessionId,
          paragraphIndex: position,
          percent: getDisplayPercent(position, unitsLength),
          layoutMode: layoutModeRef.current,
          groupId: currentGroup?.id ?? "",
          createdAt: now,
        }
      : undefined;
    const lookupAction = dictionary[trimmedWord] ? "local_dictionary" : "wikipedia_lookup";

    void fetchWikiMeaning(trimmedWord).finally(() => {
      if (!sessionContext) return;
      const endedAt = Date.now();
      void saveReadingEvent("dictionary_lookup", {
        action: lookupAction,
        lookupStartedAt: now,
        lookupEndedAt: endedAt,
        durationMs: Math.max(0, endedAt - now),
      }, sessionContext).catch((error) => {
        console.error("辞書利用ログ保存失敗", error);
      });
    });
  };

    const changeReaderMode = (mode: ReaderMode) => {
    if (mode === "shared" && !currentGroup) return;
    if (mode === readerMode) return;

      const fromMode = readerModeRef.current;
      const position = currentParagraphIndexRef.current;

    readerModeRef.current = mode;
    setReaderMode(mode);
    updateLocalParticipant(currentParagraphIndexRef.current);

    if (!readingSessionIdRef.current) return;

    void saveReadingEvent(
      mode === "shared"
        ? "reader_mode_shared"
        : "reader_mode_solo",
      {
        action: "reading_mode_change",
        workId: currentWorkRef.current.workId,
        fromMode: fromMode === "shared" ? "shared" : "solo",
        toMode: mode === "shared" ? "shared" : "solo",
        fromParagraphIndex: position,
        toParagraphIndex: position,
      },
      { paragraphIndex: position },
    ).catch((error) => {
      console.error("読書モード変更ログ保存失敗", error);
    });
  };
  



  const handleReaderKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;

    const isTyping =
      target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.isContentEditable;

    if (isTyping) return;

    const key = event.key.toLowerCase();

    if (key === "arrowleft") {
      event.preventDefault();

      if (layoutMode === "normal") {
        moveToNormalParagraph(activeParagraphIndex + 1, layoutMode, { action: "keyboard_arrowleft" });
      } else if (layoutMode === "horizontal") {
        moveToNormalParagraph(activeParagraphIndex + 1, "horizontal", { action: "keyboard_arrowleft" });
      } else {
        moveToParagraph(currentParagraphIndexRef.current + 1, layoutMode, { action: "keyboard_arrowleft" });
      }
    }

    if (key === "arrowright") {
      event.preventDefault();

      if (layoutMode === "normal") {
        moveToNormalParagraph(activeParagraphIndex - 1, layoutMode, {
          rememberReturnPoint: true,
          action: "keyboard_arrowright",
        });
      } else if (layoutMode === "horizontal") {
        moveToNormalParagraph(activeParagraphIndex - 1, "horizontal", {
          rememberReturnPoint: true,
          action: "keyboard_arrowright",
        });
      } else {
        moveToParagraph(currentParagraphIndexRef.current - 1, layoutMode, {
          rememberReturnPoint: true,
          action: "keyboard_arrowright",
        });
      }
    }

    if (key === "arrowdown" && layoutMode === "horizontal") {
      event.preventDefault();
      moveToNormalParagraph(activeParagraphIndex + 1, "horizontal", { action: "keyboard_arrowdown" });
    }

    if (key === "arrowup" && layoutMode === "horizontal") {
      event.preventDefault();
      moveToNormalParagraph(activeParagraphIndex - 1, "horizontal", {
        rememberReturnPoint: true,
        action: "keyboard_arrowup",
      });
    }

    if (key === "s") {
  event.preventDefault();
  changeReaderMode("shared");
}

    if (key === "r") {
  event.preventDefault();
  changeReaderMode("reading");
}

    if (key === "a") {
  event.preventDefault();
  changeAutoScroll(!isAutoScroll);
}

    if (key === "b") {
      event.preventDefault();
      handleMarkReturnPoint();
    }

    if (key === "v") {
      event.preventDefault();
      handleReturnToSavedIndex();
    }
  };

  const handleMarkReturnPoint = () => {
    if (readingUnits.length <= 0) return;

    setReturnIndex(currentParagraphIndexRef.current);
    showReadingProgressNotice("ここに戻る位置を保存しました");
  };

  const handleReturnToSavedIndex = () => {
    if (returnIndex === null) return;

    const targetIndex = Math.max(
      0,
      Math.min(returnIndex, readingUnits.length - 1),
    );

    moveToParagraph(targetIndex, layoutModeRef.current, { action: "return_to_position" });
    setReturnIndex(null);
    showReadingProgressNotice("元の位置へ戻りました");
  };

  const saveBookmarksToFirestore = (
    nextBookmarks: (number | null)[],
  ) => {
    if (!authUser) return;
    if (!hasSelectedWorkRef.current) return;

    const activeWork =
      currentWorkRef.current ??
      getFallbackCurrentWork(selectedStoryRef.current);

    if (!activeWork?.workId) return;

    if (isTextWorkSaveBlocked(activeWork.workId)) return;
    const progressDocId = `${authUser.uid}_${activeWork.workId}`;

    void setDoc(
      doc(db, "readingProgress", progressDocId),
      {
        userId: authUser.uid,
        username: usernameRef.current || "名前なし",
        workId: activeWork.workId,
        workType: activeWork.type,
        title: activeWork.title,
        author: activeWork.author,
        sourceUrl: activeWork.sourceUrl,
        storyKey:
          activeWork.type === "preset"
            ? selectedStoryRef.current
            : "",
        bookmarks: nextBookmarks,
        updatedAt: Date.now(),
      },
      { merge: true },
    ).catch((error) => {
      console.error("Firestoreへの読書位置保存失敗", error);
    });
  };

  const handleSaveBookmark = (slotIndex: number) => {
    if (readingUnits.length <= 0) return;
    if (slotIndex < 0 || slotIndex >= 4) return;

    const safeIndex = Math.max(
      0,
      Math.min(
        currentParagraphIndexRef.current,
        readingUnits.length - 1,
      ),
    );

    const nextBookmarks = [...bookmarksRef.current];
    nextBookmarks[slotIndex] = safeIndex;

    bookmarksRef.current = nextBookmarks;
    setBookmarks(nextBookmarks);
    saveBookmarksToFirestore(nextBookmarks);
    void saveReadingEvent("bookmark_add", {
      action: "bookmark_add",
      bookmarkSlot: slotIndex + 1,
      targetParagraphIndex: safeIndex,
    }).catch((error) => console.error("しおり追加ログ保存失敗", error));

    showReadingProgressNotice(
      `読書位置${slotIndex + 1}を保存しました`,
    );
  };

  const handleMoveToBookmark = (slotIndex: number) => {
    if (slotIndex < 0 || slotIndex >= 4) return;

    const savedIndex = bookmarksRef.current[slotIndex];

    if (savedIndex === null || savedIndex === undefined) return;
    if (readingUnits.length <= 0) return;

    const targetIndex = Math.max(
      0,
      Math.min(savedIndex, readingUnits.length - 1),
    );

    const fromPosition = currentParagraphIndexRef.current;
    void saveReadingEvent("bookmark_jump", {
      action: "bookmark_jump",
      bookmarkSlot: slotIndex + 1,
      targetParagraphIndex: targetIndex,
      fromParagraphIndex: fromPosition,
      toParagraphIndex: targetIndex,
      movementDistance: Math.abs(targetIndex - fromPosition),
    }, { paragraphIndex: targetIndex }).catch((error) => {
      console.error("しおり移動ログ保存失敗", error);
    });

    moveToParagraph(targetIndex, layoutModeRef.current);

    showReadingProgressNotice(
      `読書位置${slotIndex + 1}へ移動しました`,
    );
  };

  const handleDeleteBookmark = (slotIndex: number) => {
    if (slotIndex < 0 || slotIndex >= 4) return;

    const targetIndex = bookmarksRef.current[slotIndex];
    const nextBookmarks = [...bookmarksRef.current];
    nextBookmarks[slotIndex] = null;

    bookmarksRef.current = nextBookmarks;
    setBookmarks(nextBookmarks);
    saveBookmarksToFirestore(nextBookmarks);
    if (targetIndex !== null && targetIndex !== undefined) {
      void saveReadingEvent("bookmark_delete", {
        action: "bookmark_delete",
        bookmarkSlot: slotIndex + 1,
        targetParagraphIndex: targetIndex,
      }).catch((error) => console.error("しおり削除ログ保存失敗", error));
    }

    showReadingProgressNotice(
      `読書位置${slotIndex + 1}を削除しました`,
    );
  };

  const handleParagraphClick = (index: number) => {
    moveToParagraph(index, layoutMode, { action: "paragraph_click" });
  };

  const readingPercent = getPercent(currentParagraphIndex, readingUnits.length);

  const wordSelectHandlers = {
    onMouseUp: (event: React.MouseEvent<HTMLElement>) => {
      const selection = window.getSelection();
      const selectedText = selection?.toString().trim();

      if (!selection || !selectedText) return;

      const target = event.currentTarget;

      if (!selection.anchorNode || !target.contains(selection.anchorNode)) {
        return;
      }

      handleSelectWord(selectedText);
      selection.removeAllRanges();
    },

    onClick: (event: React.MouseEvent<HTMLElement>) => {
      const target = event.target as HTMLElement;
      const word = target.dataset.word;

      if (word) {
        handleSelectWord(word);
      }
    },
  };

  if (showSplash) {
    return (
      <main className="reta-splash reta-book-splash">
        <div className="reta-book-stage">
          <div className="reta-book">
            <div className="reta-book-back">
              <div className="reta-book-final">
                <span className="reta-book-final-mark">ReTA</span>
                <span className="reta-book-final-sub">
                  Reading Together, Apart
                </span>
              </div>
            </div>

            <div className="reta-flip-paper reta-flip-paper-1" />
            <div className="reta-flip-paper reta-flip-paper-2" />
            <div className="reta-flip-paper reta-flip-paper-3" />
            <div className="reta-flip-paper reta-flip-paper-4" />
            <div className="reta-flip-paper reta-flip-paper-5" />
            <div className="reta-flip-paper reta-flip-paper-6" />
            <div className="reta-flip-paper reta-flip-paper-7" />
            <div className="reta-flip-paper reta-flip-paper-8" />
            <div className="reta-flip-paper reta-flip-paper-9" />
            <div className="reta-flip-paper reta-flip-paper-10" />
            <div className="reta-flip-paper reta-flip-paper-11" />
            <div className="reta-flip-paper reta-flip-paper-12" />
            <div className="reta-flip-paper reta-flip-paper-13" />
            <div className="reta-flip-paper reta-flip-paper-14" />
            <div className="reta-flip-paper reta-flip-paper-15" />
            <div className="reta-flip-paper reta-flip-paper-16" />
            <div className="reta-flip-paper reta-flip-paper-17" />
            <div className="reta-flip-paper reta-flip-paper-18" />
            <div className="reta-flip-paper reta-flip-paper-19" />
            <div className="reta-flip-paper reta-flip-paper-20" />
            <div className="reta-flip-paper reta-flip-paper-21" />
            <div className="reta-flip-paper reta-flip-paper-22" />
            <div className="reta-flip-paper reta-flip-paper-23" />
            <div className="reta-flip-paper reta-flip-paper-24" />

            <div className="reta-book-cover">
              <img
                src="./reta-logo.png"
                alt="ReTA - Reading Together, Apart"
              />
            </div>
          </div>

          <div className="reta-book-shadow" />
        </div>
      </main>
    );
  }

  if (!authChecked) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#f5f1e8]">
        <p className="text-sm font-bold text-gray-500">読み込み中...</p>
      </main>
    );
  }

  if (authUser && !sessionChecked) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#f5f1e8]">
        <p className="text-sm font-bold text-gray-500">
          ログイン状態を確認しています...
        </p>
      </main>
    );
  }

  if (!authUser) {
    return (
      <main className="reta-entry reta-login flex min-h-screen items-center justify-center px-4 py-8">
        <div className="reta-entry-card w-full max-w-md p-8">
          <img src="./reta-logo.png" alt="" width={88} height={88} className="reta-entry-logo" />
          <div className="mb-2 text-center">
            <p
              className="font-serif text-5xl font-semibold tracking-[-0.04em] text-[#334e68]"
              aria-label="ReTA"
            >
              ReTA
            </p>
          </div>

          <h1 className="reta-entry-greeting">{authMode === "login" ? "おかえりなさい" : "はじめまして"}</h1>
          <p className="reta-entry-tagline">それぞれのペースで、いっしょに。</p>

          <p className="mt-2 text-sm leading-relaxed text-gray-500">
            利用者名とパスワードを入力してください。
          </p>

          <div className="mt-6 grid gap-4">
            <input
              value={loginName}
              onChange={(event) => {
                setLoginName(event.target.value);
                setAuthError("");
              }}
              aria-label="利用者名"
              autoComplete="username"
              placeholder="利用者名"
              className="rounded-2xl border border-gray-200 px-4 py-3 text-sm outline-none focus:border-[#c79a53]"
            />

            <input
              type="password"
              value={loginPassword}
              onChange={(event) => {
                setLoginPassword(event.target.value);
                setAuthError("");
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  if (authMode === "login") {
                    handleLogin();
                  } else {
                    handleRegister();
                  }
                }
              }}
              aria-label="パスワード"
              autoComplete={authMode === "login" ? "current-password" : "new-password"}
              placeholder="パスワード（6文字以上）"
              className="rounded-2xl border border-gray-200 px-4 py-3 text-sm outline-none focus:border-[#c79a53]"
            />

            {authError && (
              <p className="rounded-xl bg-red-50 px-3 py-2 text-xs font-bold text-red-500">
                {authError}
              </p>
            )}

            <button
              type="button"
              onClick={authMode === "login" ? handleLogin : handleRegister}
              disabled={isAuthLoading}
              className="rounded-2xl bg-gray-900 px-4 py-3 text-sm font-bold text-white disabled:opacity-50"
            >
              {isAuthLoading
                ? "処理中..."
                : authMode === "login"
                  ? "ログイン"
                  : "新規登録"}
            </button>

            <button
              type="button"
              onClick={() => {
                setAuthMode(authMode === "login" ? "register" : "login");
                setAuthError("");
              }}
              className="rounded-2xl bg-[#fffaf0] px-4 py-3 text-sm font-bold text-[#b98234]"
            >
              {authMode === "login"
                ? "初めて使う場合は新規登録"
                : "登録済みの場合はログイン"}
            </button>
          </div>
        </div>
      </main>
    );
  }

  const returnToGroupSelection = () => {
    saveReadingProgress();
    setSoloLibraryOpen(false);
    setMobilePanel(null);
  };

  if (!currentGroup && !soloLibraryOpen) {
    return (
      <main className="reta-workspace reta-entry reta-group-entry flex min-h-screen items-center justify-center px-4 py-8">
        <div className="reta-entry-card w-full max-w-2xl p-6 sm:p-8">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-3">
                <img
                  src="./reta-logo.png"
                  alt="ReTAロゴ"
                  width={64}
                  height={64}
                  className="h-11 w-11 shrink-0 object-contain lg:h-16 lg:w-16"
                />
              </div>
              <h1 className="mt-3 text-3xl font-bold text-gray-950">
                いっしょに読む準備
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-gray-500">
                新しいグループを作るか、6桁の参加コードを入力してください。
                1つのグループには最大3人まで参加できます。
              </p>
            </div>

            <button
              type="button"
              onClick={handleLogout}
              className="rounded-2xl border border-gray-200 bg-white px-4 py-2 text-xs font-bold text-gray-500 transition hover:border-gray-300 hover:text-gray-900"
            >
              ログアウト
            </button>
          </div>

          <div className="mt-4 flex justify-end"><FriendsPanel key={authUser.uid} uid={authUser.uid} username={username} /></div>

          <div className="mt-8 grid gap-6 md:grid-cols-2">
            <section className="rounded-3xl border border-[#eee3df] bg-[#fff8f7] p-5">
              <p className="text-xs font-bold tracking-[0.18em] text-[#a6445a]">
                CREATE GROUP
              </p>
              <h2 className="mt-2 text-xl font-bold text-gray-900">
                新しいグループを作る
              </h2>

              <input
                value={groupName}
                onChange={(event) => {
                  setGroupName(event.target.value);
                  setGroupError("");
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void handleCreateGroup();
                  }
                }}
                aria-label="グループ名"
                placeholder="グループ名"
                className="mt-5 w-full rounded-2xl border border-gray-200 bg-white px-4 py-3 text-sm outline-none focus:border-[#bf596f]"
              />

              <button
                type="button"
                onClick={() => void handleCreateGroup()}
                className="mt-3 w-full rounded-2xl bg-gray-900 px-4 py-3 text-sm font-bold text-white"
              >
                グループを作成
              </button>
            </section>

            <section className="rounded-3xl border border-gray-200 bg-white p-5">
              <p className="text-xs font-bold tracking-[0.18em] text-gray-400">
                JOIN GROUP
              </p>
              <h2 className="mt-2 text-xl font-bold text-gray-900">
                参加コードで入る
              </h2>

              <input
                value={groupCode}
                onChange={(event) => {
                  setGroupCode(event.target.value.toUpperCase());
                  setGroupError("");
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void handleJoinGroup();
                  }
                }}
                maxLength={6}
                aria-label="参加コード"
                autoCapitalize="characters"
                autoCorrect="off"
                placeholder="6桁の参加コード"
                className="mt-5 w-full rounded-2xl border border-gray-200 px-4 py-3 text-center text-lg font-bold tracking-[0.3em] uppercase outline-none focus:border-[#bf596f]"
              />

              <button
                type="button"
                onClick={() => void handleJoinGroup()}
                className="mt-3 w-full rounded-2xl bg-[#bf596f] px-4 py-3 text-sm font-bold text-white"
              >
                グループに参加
              </button>
            </section>
          </div>

          <section className="mt-7 rounded-3xl border border-[#e9e4dd] bg-[#fffefa] p-5">
            <div>
              <p className="text-[11px] font-bold tracking-[0.18em] text-[#a6445a]">
                RECENT GROUPS
              </p>
              <h2 className="mt-1 text-lg font-bold text-gray-900">参加したグループ</h2>
              <p className="mt-1 text-sm leading-relaxed text-gray-500">
                以前参加したグループにもう一度参加できます。
              </p>
            </div>

            {groupHistoryError && (
              <p role="status" className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-600">
                {groupHistoryError}
              </p>
            )}

            {groupHistory.length === 0 ? (
              <p className="mt-4 rounded-2xl border border-dashed border-[#e8dfd8] bg-white px-4 py-5 text-center text-sm text-gray-500">
                まだ参加したグループはありません
              </p>
            ) : (
              <ul className="mt-4 max-h-72 space-y-3 overflow-y-auto pr-1">
                {groupHistory.map(entry => (
                  <li key={entry.groupId}>
                    <div className="flex flex-col gap-3 rounded-2xl border border-[#eee3df] bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
                      <button
                        type="button"
                        onClick={() => void handleRejoinGroupHistory(entry)}
                        disabled={Boolean(groupHistoryBusyId)}
                        className="min-w-0 flex-1 text-left disabled:cursor-wait"
                        aria-label={`${entry.name}に再参加`}
                      >
                        <span className="block truncate text-base font-bold text-gray-900">{entry.name}</span>
                        <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-500">
                          <span>参加コード <strong className="font-bold tracking-[0.18em] text-[#a6445a]">{entry.code}</strong></span>
                          <span>最終参加：{entry.lastJoinedAt === null
                            ? "日時不明"
                            : new Date(entry.lastJoinedAt).toLocaleString("ja-JP", {
                              year: "numeric", month: "numeric", day: "numeric",
                              hour: "2-digit", minute: "2-digit",
                            })}</span>
                        </span>
                      </button>
                      <div className="flex shrink-0 items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleRejoinGroupHistory(entry)}
                          disabled={Boolean(groupHistoryBusyId)}
                          className="min-h-10 rounded-xl bg-[#bf596f] px-4 py-2 text-sm font-bold text-white transition hover:bg-[#aa465d] disabled:opacity-50"
                        >
                          {groupHistoryBusyId === entry.groupId ? "参加中…" : "再参加"}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteGroupHistory(entry)}
                          disabled={Boolean(groupHistoryBusyId)}
                          className="min-h-10 rounded-xl border border-gray-200 px-3 py-2 text-xs font-semibold text-gray-500 transition hover:border-gray-300 hover:text-gray-800 disabled:opacity-50"
                        >
                          履歴から削除
                        </button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {groupError && (
            <p className="mt-5 rounded-2xl bg-red-50 px-4 py-3 text-sm font-bold text-red-500">
              {groupError}
            </p>
          )}

          <div className="mt-6 rounded-2xl bg-gray-50 px-4 py-3 text-xs leading-relaxed text-gray-500">
            {username || "利用者"}でログイン中
          </div>
        </div>
      </main>
    );
  }

  return (
    <main
      tabIndex={0}
      onKeyDown={handleReaderKeyDown}
      className={`reta-workspace min-h-screen bg-[#faf7f3] px-2 pb-24 pt-2 outline-none sm:px-4 sm:pb-24 sm:pt-4 lg:py-6 ${isImmersive ? "is-immersive" : ""} ${isImmersive && layoutMode === "horizontal" ? "is-horizontal-immersive" : ""}`}
    >
      <div className="mx-auto max-w-7xl">
        <div className="reta-workspace-top-actions mb-3 flex justify-end"><FriendsPanel key={authUser.uid} uid={authUser.uid} username={username} /></div>
        {!currentGroup && <button type="button" onClick={returnToGroupSelection} className="reta-return-group mb-3 rounded-xl border border-[#eed5d8] bg-white px-4 py-2 text-sm text-[#a6445a]">グループ選択へ戻る</button>}
        {currentGroup && <div className="reta-workspace-sharing"><GroupWorkSharingPanel
          key={`${authUser.uid}:${currentGroup.id}`}
          uid={authUser.uid} username={username} groupId={currentGroup.id}
          hasSelectedWork={hasSelectedWork}
          ownedWorkId={hasSelectedWork && currentWork.type === "text" ? ownedTextWorkId : null}
          onOpen={async work => {
            if (deletingTextWorkIdRef.current === work.workId) throw new Error("一覧から外す処理が終わってから、もう一度開いてください。");
            // 自分の履歴から外しても、共有中の元作品は明示的に開き直せる。
            deletedTextWorkIdsRef.current.delete(work.workId);
            saveReadingProgress();
            await handleSelectRegisteredWork(`text:${work.workId}`, work);
            setMobilePanel(null);
          }}
          onGroupMembersChanged={memberIds => {
            setCurrentGroup(group => {
              if (!group || group.id !== currentGroup.id ||
                (group.memberIds.length === memberIds.length && group.memberIds.every((id, index) => id === memberIds[index]))) return group;
              return { ...group, memberIds };
            });
          }}
          onMembershipLost={() => {
            window.localStorage.removeItem(`retaCurrentGroup_${authUser.uid}`);
            setCurrentGroup(null);
            setSoloLibraryOpen(false);
            setMobilePanel(null);
            setParticipants([]);
            setReactions([]);
          }}
        /></div>}
        <header className="reta-reader-header mb-3 rounded-2xl border border-[#eee3df] bg-white px-4 py-3 shadow-[0_10px_28px_rgba(30,41,59,0.06)] lg:hidden">
          <div className="flex items-start justify-between gap-3">
            <img
              src="./reta-logo.png"
              alt="ReTAロゴ"
              width={44}
              height={44}
              className="h-11 w-11 shrink-0 object-contain"
            />
            <div className="min-w-0 flex-1">
              <div className="mt-1 flex min-w-0 items-baseline gap-2">
                <h1 className="truncate font-serif text-xl font-bold text-gray-950">
                  {hasSelectedWork
                    ? customTitle || stories[selectedStory].title
                    : "作品を選択してください"}
                </h1>
                <span className="shrink-0 text-[0.68rem] font-bold text-gray-400">
                  {hasSelectedWork
                    ? customAuthor || stories[selectedStory].author
                    : ""}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={() =>
                setMobilePanel((current) =>
                  current === "more" ? null : "more",
                )
              }
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#fcf0f1] text-lg font-black text-[#a6445a]"
              aria-label="その他のメニュー"
            >
              ⋯
            </button>
          </div>

          <div className="mt-3 flex items-center gap-2 overflow-x-auto whitespace-nowrap pb-0.5 text-[0.67rem] font-bold">
            <span className="rounded-full bg-[#fcf0f1] px-2.5 py-1.5 text-[#a6445a]">
              👥 {admittedParticipants.length}/{MAX_PARTICIPANTS}
            </span>
            <span className="rounded-full bg-[#fcf0f1] px-2.5 py-1.5 text-[#a6445a]">
              {currentGroup?.name ?? "ひとりで読む"}
            </span>
            <span className="rounded-full border border-[#eed5d8] bg-white px-2.5 py-1.5 text-[#a6445a]">
              {currentGroup?.code ?? "—"}
            </span>
          </div>
        </header>

        <header className="reta-reader-header mb-5 hidden rounded-[1.75rem] border border-[#eee3df] bg-white px-7 py-5 shadow-[0_12px_32px_rgba(30,41,59,0.06)] lg:block">
          <div className="flex flex-col gap-3 sm:gap-5 lg:flex-row lg:items-end lg:justify-between">
            <div className="min-w-0">
              <div className="mb-3 flex items-center gap-3">
                <img
                  src="./reta-logo.png"
                  alt="ReTAロゴ"
                  width={64}
                  height={64}
                  className="h-16 w-16 shrink-0 object-contain"
                />
              </div>

              <div className="flex flex-wrap items-end gap-x-4 gap-y-1">
                <h1 className="font-serif text-2xl font-bold tracking-[-0.035em] text-gray-950 sm:text-3xl lg:text-4xl">
                  {hasSelectedWork
                    ? customTitle || stories[selectedStory].title
                    : "作品を選択してください"}
                </h1>
                <p className="pb-1 text-sm font-semibold text-gray-500 sm:text-base">
                  {hasSelectedWork
                    ? customAuthor || stories[selectedStory].author
                    : ""}
                </p>
              </div>
            </div>

            <div className="min-w-0 text-xs lg:max-w-[34rem]">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 font-semibold leading-relaxed text-[#a6445a]">
                <span>👥 {admittedParticipants.length}/{MAX_PARTICIPANTS}人参加</span>
                <span aria-hidden="true" className="text-[#d5b8bd]">·</span>
                <span className="break-words">グループ {currentGroup?.name ?? "ひとりで読む"}</span>
                <span aria-hidden="true" className="text-[#d5b8bd]">·</span>
                <span className="break-all">参加コード {currentGroup?.code ?? "—"}</span>
              </div>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-[#eee3df] pt-2">
                <span className="min-w-0 break-words text-gray-500">
                  {username || "利用者"}でログイン中
                </span>
                <div className="flex shrink-0 items-center gap-3">
                  <button
                    type="button"
                    onClick={() => currentGroup ? void handleLeaveGroup() : returnToGroupSelection()}
                    aria-label={currentGroup ? "グループを退会" : "グループ選択へ戻る"}
                    className="rounded-md px-1 py-2 font-medium text-[#a6445a] transition hover:bg-[#fff3f5]"
                  >
                    {currentGroup ? "退会" : "グループ選択"}
                  </button>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="rounded-md px-1 py-2 font-medium text-gray-500 transition hover:bg-[#f5f0ed]"
                  >
                    ログアウト
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div className="mt-5 border-t border-gray-100 pt-4">
            <div className="mb-3 flex items-center justify-between gap-3">
              <div>
                <p className="text-[0.65rem] font-bold tracking-[0.28em] text-[#a6445a]">
                  READING HISTORY
                </p>
                <h2 className="mt-1 text-base font-bold text-gray-900">
                  最近読んだ作品
                </h2>
              </div>
              <span className="text-xs font-bold text-gray-400">
                {userReadingProgresses.length}件
              </span>
            </div>

            {userReadingProgresses.length === 0 ? (
              <p className="rounded-xl bg-gray-50 px-4 py-3 text-sm font-bold text-gray-400">
                まだ読書履歴はありません。
              </p>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {userReadingProgresses.slice(0, 4).map((progress) => (
                  <button
                    key={progress.workId}
                    type="button"
                    onClick={() => handleOpenReadingProgress(progress)}
                    className="reta-history-card group min-w-0 rounded-2xl border border-[#eee3df] bg-[#fffcfa] p-3 text-left transition hover:-translate-y-0.5 hover:border-[#dfa4af] hover:shadow-[0_8px_20px_rgba(30,41,59,0.07)]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-black text-gray-950">
                          {progress.title}
                        </p>
                        <p className="mt-0.5 truncate text-[0.7rem] font-semibold text-gray-500">
                          {progress.author}
                        </p>
                      </div>
                      <span className="shrink-0 text-[0.65rem] font-black text-[#a6445a]">
                        {progress.percent}%
                      </span>
                    </div>
                    <div className="reta-progress-track mt-3 h-1.5 overflow-hidden rounded-full bg-white">
                      <div
                        className="h-full rounded-full bg-[#c85b72]"
                        style={{
                          width: `${Math.max(0, Math.min(progress.percent, 100))}%`,
                        }}
                      />
                    </div>
                    <p className="mt-2 text-[0.65rem] font-semibold text-gray-400">
                      {formatUpdatedAt(progress.updatedAt)}
                    </p>
                  </button>
                ))}
              </div>
            )}

            
            <details className="group mt-3 rounded-2xl border border-[#eee3df] bg-[#fff8f7]">
              <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3 text-sm font-bold text-gray-700">
                <span>＋ 別の作品を開く</span>
                <span className="text-xs text-gray-400 transition group-open:rotate-180">
                  ⌄
                </span>
              </summary>

              <div className="border-t border-[#eee3df] p-4">
                <div className="mb-4 grid grid-cols-2 gap-1 rounded-xl bg-[#f5eceb] p-1">
                  {[
                    ["preset", "マイライブラリ"],
                    ["url", "青空文庫URL"],
                    ["text", "TXT追加"],
                  ].map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => {
                        setLoadMode(mode as LoadMode);
                        setAozoraLoadError("");
                      }}
                      className={`rounded-lg px-3 py-2 text-xs font-bold transition ${
                        loadMode === mode
                          ? "bg-white text-gray-950 shadow-sm"
                          : "text-gray-500"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {loadMode === "preset" && registeredWorkPicker}

                {loadMode === "text" && (
                  <div className="grid gap-3">
                    <label className="grid gap-2">
                      <span className="text-xs font-bold text-gray-600">
                        TXTファイル
                      </span>

                      <input
                        type="file"
                        accept=".txt,text/plain"
                        onChange={(event) => {
                          void handleTextFileChange(
                            event.target.files?.[0] ?? null,
                          );
                        }}
                        className="w-full rounded-xl border border-gray-200 bg-white px-3 py-3 text-sm"
                      />
                    </label>

                    {textUploadFileName && (
                      <p className="text-xs font-semibold text-gray-500">
                        選択中：{textUploadFileName}
                      </p>
                    )}

                    <label className="grid gap-2">
                      <span className="text-xs font-bold text-gray-600">
                        作品名
                      </span>

                      <input
                        type="text"
                        value={textUploadTitle}
                        onChange={(event) =>
                          setTextUploadTitle(event.target.value)
                        }
                        placeholder="作品名"
                        className="w-full rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm outline-none focus:border-[#bf596f]"
                      />
                    </label>

                    <label className="grid gap-2">
                      <span className="text-xs font-bold text-gray-600">
                        著者名
                      </span>

                      <input
                        type="text"
                        value={textUploadAuthor}
                        onChange={(event) =>
                          setTextUploadAuthor(event.target.value)
                        }
                        placeholder="著者名"
                        className="w-full rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm outline-none focus:border-[#bf596f]"
                      />
                    </label>

                    <label className="grid gap-2">
                      <span className="text-xs font-bold text-gray-600">TXTの読み込み方式</span>
                      <select
                        value={textReadingFormat}
                        onChange={(event) => setTextReadingFormat(resolveTextReadingFormat(event.target.value))}
                        disabled={isSavingTextWork}
                        className="rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm"
                      >
                        <option value="legacy">従来の整形（OCR・青空文庫）</option>
                        <option value="proofread-v1">校正済みTXT（段落・空白を保持）</option>
                      </select>
                      {textReadingFormat === "proofread-v1" && (
                        <span className="text-xs text-gray-600">
                          先頭2行は作品名・著者名です。空行で段落を区切り、英文の空白やルビを保持します。
                          登録後もこの方式で開きます。
                        </span>
                      )}
                    </label>

                    {textUploadError && (
                      <p className="text-xs font-bold text-red-500">
                        {textUploadError}
                      </p>
                    )}

                    <button
                      type="button"
                      disabled={
                        isSavingTextWork ||
                        !textUploadContent.trim() ||
                        !textUploadTitle.trim() ||
                        !textUploadAuthor.trim()
                      }
                      onClick={() => {
                        void handleSaveTextWork();
                      }}
                      className="rounded-xl bg-gray-950 px-4 py-3 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {isSavingTextWork
                        ? "追加中..."
                        : "マイライブラリに追加"}
                    </button>
                  </div>
                )}

                {loadMode === "url" && (
                  <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
                    <input
                      type="url"
                      value={aozoraUrl}
                      onChange={(event) => {
                        setAozoraUrl(event.target.value);
                        setAozoraLoadError("");
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          handleLoadAozoraUrl();
                        }
                      }}
                      placeholder="青空文庫の図書カードURL"
                      className="w-full rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm outline-none focus:border-[#bf596f]"
                    />
                    <button
                      type="button"
                      onClick={handleLoadAozoraUrl}
                      disabled={isLoadingAozora}
                      className="rounded-xl bg-gray-900 px-5 py-3 text-sm font-bold text-white disabled:opacity-50"
                    >
                      {isLoadingAozora ? "読み込み中" : "この本を読む"}
                    </button>
                  </div>
                )}

                {aozoraLoadError && (
                  <p className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-xs font-bold text-red-500">
                    {aozoraLoadError}
                  </p>
                )}
              </div>
            </details>
          </div>
        </header>

        <div className="reta-reader-grid grid gap-3 sm:gap-5 lg:grid-cols-[minmax(0,1fr)_260px] lg:items-start">
          <section className={`reta-reader-card overflow-hidden rounded-2xl border border-[#eee3df] bg-[#fffdfa] shadow-[0_14px_34px_rgba(30,41,59,0.07)] sm:rounded-[1.75rem] ${layoutMode === "horizontal" ? "is-horizontal" : ""} ${!isImmersive && layoutMode === "horizontal" && !useReactionPortal && selectedReactionIndexes !== null ? "is-reaction-card-open" : ""}`}>
            <div className="reta-reader-card-heading border-b border-gray-100 px-5 py-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-bold text-gray-700">
                    {layoutMode === "normal"
                      ? readerMode === "reading"
                        ? "標準モード"
                        : "ReTAモード（標準）"
                      : layoutMode === "grouped"
                        ? readerMode === "reading"
                          ? "2文グループモード"
                          : "ReTAモード（2文グループ）"
                        : readerMode === "reading"
                          ? "横書きモード"
                          : "ReTAモード（横書き）"}
                  </p>
                </div>

                <div className="flex items-center gap-2 text-sm text-gray-500">
                  <span>
                    {hasSelectedWork
                      ? `${currentParagraphIndex + 1}区切り目 ／ ${readingPercent}%`
                      : "未選択"}
                  </span>
                  {!isImmersive && <button
                    type="button"
                    onClick={() => changeImmersiveMode(true)}
                    className="rounded-full border border-[#eed5d8] bg-white px-3 py-2 text-xs font-bold text-[#a6445a] transition hover:bg-[#fff4f6]"
                  >全画面</button>}
                  <ReadingSettingsPanel
                    settings={readerSettings}
                    onChange={handleReaderSettingsChange}
                    onReset={() => handleReaderSettingsChange(DEFAULT_READER_SETTINGS)}
                  />
                </div>
              </div>
            </div>

            <div
              ref={readingAreaRef}
              onScroll={updateActiveUnitByCenter}
              onClickCapture={event => {
                if (!isImmersive) return;
                const target = event.target;
                if (target instanceof Element && target.closest("button, a, input, textarea, select, [role='button']")) return;
                event.preventDefault();
                event.stopPropagation();
                changeImmersiveMode(false);
              }}
              style={readerContentStyle}
              className={`reta-reader-body reader-theme-${readerSettings.background} relative h-[calc(100dvh-11rem)] min-h-[420px] px-4 py-6 sm:h-[72vh] sm:px-8 sm:py-8 md:h-[74vh] md:px-10 lg:h-[78vh] lg:px-14 lg:py-10 ${
                layoutMode === "horizontal"
                  ? "overflow-y-auto overflow-x-hidden"
                  : "overflow-x-auto overflow-y-hidden"
              }`}
            >
              {!hasSelectedWork ? (
                <div className="reta-reader-empty flex h-full w-full items-center justify-center">
                  <div className="relative text-center">
                    <svg aria-hidden="true" viewBox="0 0 120 90" className="mx-auto mb-6 h-20 w-28 text-[#d8899a]" fill="none">
                      <path d="M60 25C45 15 28 15 16 20L12 67C29 61 44 65 60 74C76 65 91 61 108 67L104 20C92 15 75 15 60 25Z" fill="currentColor" opacity="0.14" />
                      <path d="M60 25C45 15 28 15 16 20L12 67C29 61 44 65 60 74C76 65 91 61 108 67L104 20C92 15 75 15 60 25ZM60 25V74M25 32C35 30 43 32 51 36M24 43C34 41 42 44 51 48M69 36C77 32 85 30 95 32M69 48C78 44 86 41 96 43" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    <p className="font-serif text-2xl font-medium tracking-[0.06em] text-gray-800 sm:text-3xl">
                      作品を選択してください
                    </p>
                    <p className="mt-4 text-sm leading-relaxed text-gray-500">
                      メニューから読みたい作品を選択すると、読書を開始できます。
                    </p>
                    <p className="mt-5 text-[0.65rem] tracking-[0.3em] text-[#a6445a]">
                      Reading Together, Apart
                    </p>
                  </div>
                </div>
              ) : layoutMode === "horizontal" ? (
                <div className="horizontal-reading-content font-serif text-[1.3rem] leading-[2.2] tracking-[0.03em] text-gray-900">
                  {paragraphs.map((paragraph, index) => {
                    const paragraphUnits =
                      readingUnitsByParagraph.get(index) ?? [];

                    const isParagraphActive =
                      currentReadingUnit?.paragraphIndex === index;

                    const readersInParagraph = visibleParticipants.filter(
                      (participant) => {
                        const readerUnit =
                          readingUnits[participant.paragraphIndex];
                        return readerUnit?.paragraphIndex === index;
                      },
                    );

                    return (
                      <div
                        key={`${selectedStory}-horizontal-${index}`}
                        ref={(element) => {
                          paragraphUnits.forEach((unit) => {
                            paragraphRefs.current[unit.unitIndex] =
                              element as HTMLDivElement | null;
                          });
                        }}
                        onClick={(event) => {
                          wordSelectHandlers.onClick(event);

                          const firstUnit = paragraphUnits[0];
                          if (firstUnit) {
                            handleParagraphClick(firstUnit.unitIndex);
                          }
                        }}
                        className={`horizontal-reading-unit ${
                          isParagraphActive ? "is-active" : ""
                        } ${paragraph.isHeading ? "reading-heading-unit" : ""}`}
                        onMouseUp={wordSelectHandlers.onMouseUp}
                      >
                        <span
                          className="horizontal-reading-unit-inner"
                          style={paragraph.preserveWhitespace ? { whiteSpace: "pre-wrap" } : undefined}
                          dangerouslySetInnerHTML={{
                            __html: decorateText(paragraph.text),
                          }}
                        />

                        {readerMode === "shared" &&
                          readersInParagraph.length > 0 && (
                            <div className="reader-follow-badges marker-reader-badges horizontal-marker-reader-badges">
                              {readersInParagraph.map((reader) => (
                                <span
                                  key={reader.id}
                                  data-reader-id={reader.id}
                                  data-reader-paragraph-index={reader.paragraphIndex}
                                  style={participantBadgeStyle(reader.id)}
                                  className={`reader-follow-badge ${
                                    reader.id === participantId ? "is-me" : ""
                                  }`}
                                >
                                  {getDisplayName(reader.name)}
                                </span>
                              ))}
                            </div>
                          )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div
                  className={`h-full font-serif text-[1.3rem] text-gray-900 ${
                    layoutMode === "normal"
                      ? "leading-[2.1] tracking-[0.03em]"
                      : "leading-[2.1] tracking-[0.03em]"
                  }`}
                  style={{
                    writingMode: "vertical-rl",
                    textOrientation: "mixed",
                  }}
                >
                  {paragraphs.map((paragraph, index) => {
                    const paragraphUnits =
                      readingUnitsByParagraph.get(index) ?? [];

                    const isParagraphActive =
                      currentReadingUnit?.paragraphIndex === index;

                    const readersInParagraph = visibleParticipants.filter(
                      (participant) => {
                        const readerUnit =
                          readingUnits[participant.paragraphIndex];
                        return readerUnit?.paragraphIndex === index;
                      },
                    );

                    return (
                      <div
                        key={`${selectedStory}-${index}`}
                        onClick={() => {
                          const firstUnit = paragraphUnits[0];
                          if (firstUnit) {
                            handleParagraphClick(firstUnit.unitIndex);
                          }
                        }}
                        className={`relative transition ${
                          layoutMode === "normal"
                            ? `normal-reading-unit ml-8 py-4 ${
                                isParagraphActive ? "is-active" : ""
                              }`
                            : "grouped-paragraph-shell ml-8 py-4"
                        }`}
                      >
                        {layoutMode === "normal" ? (
                          <>
                            <p
                              ref={(element) => {
                                paragraphUnits.forEach((unit) => {
                                  paragraphRefs.current[unit.unitIndex] =
                                    element as HTMLDivElement | null;
                                });
                              }}
                              className={`leading-[2.1] ${
                                paragraph.isHeading
                                  ? "reading-heading-unit"
                                  : ""
                              }`}
                              {...wordSelectHandlers}
                              style={paragraph.preserveWhitespace ? { whiteSpace: "pre-wrap" } : undefined}
                              dangerouslySetInnerHTML={{
                                __html: decorateText(paragraph.text, true),
                              }}
                            />

                            {readerMode === "shared" &&
                              readersInParagraph.length > 0 && (
                                <ReaderNameBadges className="reader-follow-badges marker-reader-badges normal-marker-reader-badges">
                                  {readersInParagraph.map((reader) => (
                                    <span
                                      key={reader.id}
                                      data-reader-id={reader.id}
                                      data-reader-paragraph-index={reader.paragraphIndex}
                                      style={participantBadgeStyle(reader.id)}
                                      className={`reader-follow-badge ${
                                        reader.id === participantId
                                          ? "is-me"
                                          : ""
                                      }`}
                                    >
                                      {getDisplayName(reader.name)}
                                    </span>
                                  ))}
                                </ReaderNameBadges>
                              )}
                          </>
                        ) : (
                          <div
                            className="two-sentence-layout"
                            {...wordSelectHandlers}
                          >
                            {paragraphUnits.map((unit) => {
                              const isUnitActive =
                                currentParagraphIndex === unit.unitIndex;

                              const readersHere = visibleParticipants.filter(
                                (participant) =>
                                  participant.paragraphIndex === unit.unitIndex,
                              );

                              return (
                                <div
                                  key={unit.unitIndex}
                                  role="button"
                                  tabIndex={0}
                                  ref={(element) => {
                                    paragraphRefs.current[unit.unitIndex] =
                                      element;
                                  }}
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    handleParagraphClick(unit.unitIndex);
                                  }}
                                  className={`reading-unit ${
                                    unit.isHeading ? "reading-heading-unit" : ""
                                  } ${isUnitActive ? "is-active" : ""}`}
                                >
                                  <span
                                    className="reading-unit-inner"
                                    style={paragraph.preserveWhitespace ? { whiteSpace: "pre-wrap" } : undefined}
                                    dangerouslySetInnerHTML={{
                                      __html: decorateText(unit.html, true),
                                    }}
                                  />

                                  {readerMode === "shared" &&
                                    readersHere.length > 0 && (
                                      <ReaderNameBadges className="reader-follow-badges marker-reader-badges grouped-marker-reader-badges">
                                        {readersHere.map((reader) => (
                                          <span
                                            key={reader.id}
                                            data-reader-id={reader.id}
                                            data-reader-paragraph-index={reader.paragraphIndex}
                                            style={participantBadgeStyle(reader.id)}
                                            className={`reader-follow-badge ${
                                              reader.id === participantId
                                                ? "is-me"
                                                : ""
                                            }`}
                                          >
                                            {getDisplayName(reader.name)}
                                          </span>
                                        ))}
                                      </ReaderNameBadges>
                                    )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div
              className={`reta-reading-map border-t border-gray-100 px-6 py-5 ${layoutMode === "horizontal" ? "reta-horizontal-readhead" : ""}`}
              style={isImmersive || layoutMode === "horizontal" ? {
                backgroundColor: readerSettings.background === "dark" ? "#222222"
                  : readerSettings.background === "sepia" ? "#F8F2E5"
                    : readerSettings.background === "white" ? "#ffffff" : "#fffdfa",
                color: readerSettings.background === "dark" ? "#ffffff" : "#59454b",
              } : undefined}
            >
              <div className="reta-readhead-toolbar">
                <div className="reta-readhead-status">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="font-semibold">Readhead</span>
                    <span className="reta-readhead-unit-count">{currentParagraphIndex + 1} / {readingUnits.length} 区切り</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    <span>{readingPercent}%</span>
                  </span>
                </div>
                {isImmersive && layoutMode !== "horizontal" && <button
                  type="button"
                  onClick={() => changeImmersiveMode(false)}
                  aria-label="全画面表示から戻る"
                  className="reta-immersive-toggle rounded-full border border-[#eed5d8] bg-white px-3 py-2 text-xs font-bold text-[#a6445a] transition hover:bg-[#fff4f6]"
                >戻る</button>}
                {isImmersive && layoutMode !== "horizontal" && <button
                  type="button"
                  onClick={() => changeAutoScroll(!isAutoScroll)}
                  aria-label={isAutoScroll ? "オートスクロールを一時停止" : "オートスクロールを開始"}
                  aria-pressed={isAutoScroll}
                  className="reta-immersive-control"
                >{isAutoScroll ? "Ⅱ" : "▶"}</button>}
                {isImmersive && layoutMode !== "horizontal" && <button
                  type="button"
                  onClick={() => setIsImmersiveAutoSettingsOpen(value => !value)}
                  aria-expanded={isImmersiveAutoSettingsOpen}
                  aria-controls="reta-immersive-auto-settings"
                  className="reta-immersive-control reta-immersive-speed-button"
                >速度 {autoSpeed}</button>}
              </div>
              {isImmersive && layoutMode !== "horizontal" && isImmersiveAutoSettingsOpen && <div id="reta-immersive-auto-settings" className="reta-immersive-auto-settings">
                <span className="text-[0.6rem]">オート速度 {autoSpeed} / 100</span>
                <input
                  aria-label="オートスクロール速度"
                  type="range"
                  min="1"
                  max="100"
                  step="1"
                  value={autoSpeed}
                  onChange={event => handleAutoSpeedChange(Number(event.target.value))}
                />
              </div>}
              <div id="reta-readhead-details" className="reta-readhead-details">
              <ReadingMapReactions
                key={`${authUser.uid}:${currentGroup?.id ?? ""}:${currentWork.workId}:${selectedStory}:${layoutMode}:${readerMode}`}
                vertical={layoutMode === "horizontal"}
                reactions={readerMode === "shared" ? visibleReactions : []}
                currentIndex={currentParagraphIndex}
                getPercent={index => getMapPercent(index, readingUnits.length)}
                onSelectionChange={readerMode === "shared" ? handleReactionSelectionChange : undefined}
                showInlineNote={!useReactionPortal}
                renderReactionActions={reaction => <>
                  <ReactionModerationMenu canDelete={reaction.participantId === authUser.uid || isResearcherAdmin} hasComment={!!reaction.comment.trim()} onDelete={kind => void handleDeleteReaction(reaction.id, kind)} />
                  {currentGroup && <ReactionReplies
                    key={`map-replies:${reaction.id}:${currentGroup.id}:${currentWork.workId}`}
                    db={db} groupId={currentGroup.id} sessionId={readingSessionIdRef.current ?? ""}
                    workId={currentWork.workId} scopeWorkId={reaction.workId || reaction.storyKey || currentWork.workId}
                    reactionId={reaction.id} paragraphIndex={reaction.paragraphIndex}
                    workTitle={reaction.workTitle || currentWork.title} readerMode="shared"
                    reactionAuthorName={reaction.participantName} reactionAuthorId={reaction.participantId}
                    reactionEmoji={reaction.emoji} reactionComment={reaction.comment} reactionSessionId={reaction.sessionId}
                    userId={authUser.uid} userName={username} isAdmin={isResearcherAdmin}
                    onActivity={handleReactionReplyActivity}
                  />}
                </>}
              >
                {visibleParticipants
                  .filter(
                    (participant) =>
                      participant.readerMode !== "reading" &&
                      participant.id !== participantId &&
                      participant.name !== (username || "asuma"),
                  )
                  .map((participant, participantIndex) => {
                    const percent = getMapPercent(
                      participant.paragraphIndex,
                      readingUnits.length,
                    );
                    const readheadEdge = percent <= 8 ? "start" : percent >= 92 ? "end" : "middle";
                    const participantColor = colorsForParticipant(participant.id);
                    const panelColor = readerSettings.background === "dark" ? "#222222"
                      : readerSettings.background === "sepia" ? "#F8F2E5"
                        : readerSettings.background === "white" ? "#ffffff" : "#fffdfa";

                    return (
                      <div
                        key={participant.id}
                        data-readhead-label-lane={participantIndex}
                        data-readhead-edge={readheadEdge}
                        className="reta-map-participant absolute flex flex-col items-center"
                        style={{
                          ...(layoutMode === "horizontal"
                            ? { top: `min(max(8px, ${percent}%), calc(100% - 8px))`, left: "-4px", transform: "translateY(-50%)" }
                            : { left: `min(max(8px, ${100 - percent}%), calc(100% - 8px))`, transform: "translateX(-50%)" }),
                        }}
                        title={`${participant.name}：${
                          participant.paragraphIndex + 1
                        }区切り目`}
                      >
                        <div className="reta-map-dot rounded-full" style={{ backgroundColor: colorsForParticipant(participant.id).dot }} />
                        <div
                          className="reta-map-name text-[0.6rem] text-gray-600"
                          style={layoutMode === "horizontal" ? {
                            backgroundColor: `color-mix(in srgb, ${participantColor.dot} 22%, ${panelColor})`,
                            borderColor: participantColor.dot,
                            color: readerSettings.background === "dark" ? "#FFFFFF" : participantColor.text,
                          } : undefined}
                        >
                          {participant.name.trim() || "名前なし"}
                        </div>
                      </div>
                    );
                  })}

                {readerMode === "shared" && participantId && readingUnits.length > 0 && (
                  <div
                    data-readhead-label-lane={visibleParticipants.filter(
                      participant => participant.readerMode !== "reading"
                        && participant.id !== participantId
                        && participant.name !== (username || "asuma"),
                    ).length}
                    data-readhead-edge={currentParagraphIndex <= 1 ? "start" : currentParagraphIndex >= readingUnits.length - 2 ? "end" : "middle"}
                    className="reta-map-participant reta-map-self absolute flex flex-col items-center"
                    style={{
                      ...(layoutMode === "horizontal" ? {
                        top: `min(max(8px, ${readingUnits.length <= 1 ? 0 : (currentParagraphIndex / (readingUnits.length - 1)) * 100}%), calc(100% - 8px))`,
                        left: "-4px", transform: "translateY(-50%)",
                      } : {
                        left: `min(max(8px, calc(100% - ${readingUnits.length <= 1 ? 0 : (currentParagraphIndex / (readingUnits.length - 1)) * 100}%)), calc(100% - 8px))`,
                        transform: "translateX(-50%)",
                      }),
                    }}
                    title={`自分：${currentParagraphIndex + 1}区切り目`}
                  >
                    <div className="reta-map-dot rounded-full bg-blue-400" />
                    <div
                      className="reta-map-name text-[0.6rem] text-gray-600"
                      style={layoutMode === "horizontal" ? {
                        backgroundColor: `color-mix(in srgb, #60a5fa 22%, ${readerSettings.background === "dark" ? "#222222" : readerSettings.background === "sepia" ? "#F8F2E5" : readerSettings.background === "white" ? "#ffffff" : "#fffdfa"})`,
                        borderColor: "#60a5fa",
                        color: readerSettings.background === "dark" ? "#FFFFFF" : "#713f12",
                      } : undefined}
                    >
                      {(username || "asuma").trim() || "名前なし"}
                    </div>
                  </div>
                )}

              </ReadingMapReactions>

              <div className="reta-map-legend mt-7 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-gray-500">
                <span className="inline-flex items-center gap-2">
                  <span aria-hidden="true" className="h-2 w-2 rounded-full bg-blue-400" />
                  参加者
                </span>
                <span className="inline-flex items-center gap-2">
                  <span aria-hidden="true" className="text-sm leading-none text-[#ce8298]">♥</span>
                  リアクション
                </span>
              </div>
              </div>
              {layoutMode === "horizontal" && (isImmersive ? <div className="reta-horizontal-readhead-actions">
                <button
                  type="button"
                  onClick={() => changeImmersiveMode(false)}
                  aria-label="全画面表示から戻る"
                  className="reta-horizontal-readhead-button"
                >戻る</button>
                <button
                  type="button"
                  onClick={() => changeAutoScroll(!isAutoScroll)}
                  aria-label={isAutoScroll ? "オートスクロールを一時停止" : "オートスクロールを開始"}
                  aria-pressed={isAutoScroll}
                  className="reta-horizontal-readhead-button"
                >{isAutoScroll ? "Ⅱ 停止" : "▶ 再生"}</button>
                <button
                  type="button"
                  onClick={() => setIsImmersiveAutoSettingsOpen(value => !value)}
                  aria-expanded={isImmersiveAutoSettingsOpen}
                  aria-controls="reta-immersive-auto-settings"
                  className="reta-horizontal-readhead-button"
                >速度 {autoSpeed}</button>
              </div> : null)}
              {isImmersive && layoutMode === "horizontal" && isImmersiveAutoSettingsOpen && <div id="reta-immersive-auto-settings" className="reta-horizontal-readhead-speed">
                <span>オート速度 {autoSpeed} / 100</span>
                <input
                  aria-label="オートスクロール速度"
                  type="range"
                  min="1"
                  max="100"
                  step="1"
                  value={autoSpeed}
                  onChange={event => handleAutoSpeedChange(Number(event.target.value))}
                />
              </div>}
            </div>
          </section>

          <aside className="reta-reader-controls hidden space-y-4 lg:sticky lg:top-4 lg:block lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto lg:pr-1">
            <div className="reta-reading-mode-panel rounded-[1.25rem] border border-[#eee3df] bg-white p-4 shadow-[0_6px_20px_rgba(30,41,59,0.04)]">
              <div className="mb-4 flex items-center justify-between gap-3">
                <div>
                  <p className="text-[0.65rem] font-bold tracking-[0.25em] text-[#a6445a]">
                    READING MODE
                  </p>
                  <h2 className="mt-1 text-sm font-semibold text-gray-900">
                    読書モード
                  </h2>
                </div>
                <span className="max-w-28 truncate rounded-full bg-gray-50 px-2 py-1 text-[0.62rem] font-medium text-gray-500">
                  {readingProgressNotice || "自動保存"}
                </span>
              </div>

              <div className="reta-mode-picker grid grid-cols-2 gap-1 rounded-xl bg-gray-50 p-1">
                <button
                  type="button"
                  onClick={() => changeReaderMode("reading")}
                  className={`rounded-lg px-2 py-2 text-sm font-semibold transition ${readerMode === "reading" ? "is-active bg-[#fff0f3] text-[#a6445a]" : "text-gray-500 hover:bg-white"}`}
                >
                  <span className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap"><svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4" fill="none"><circle cx="10" cy="6" r="3" stroke="currentColor" strokeWidth="1.6"/><path d="M4.5 17v-1.5a5.5 5.5 0 0 1 11 0V17z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"/></svg>ひとりで読む</span>
                </button>
                <button
                  type="button"
                  disabled={!currentGroup}
                  onClick={() => changeReaderMode("shared")}
                  className={`rounded-lg px-2 py-2 text-sm font-semibold transition ${readerMode === "shared" ? "is-active bg-[#fff0f3] text-[#a6445a]" : "text-gray-500 hover:bg-white"}`}
                >
                  <span className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap"><svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4" fill="none"><circle cx="7" cy="6" r="2.5" stroke="currentColor" strokeWidth="1.5"/><circle cx="14" cy="7" r="2" stroke="currentColor" strokeWidth="1.5"/><path d="M2.5 16v-1.2a4.5 4.5 0 0 1 9 0V16zM12 12.2a3.7 3.7 0 0 1 5.5 3V16h-4" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"/></svg>一緒に読む</span>
                </button>
              </div>

              <div className="mt-2.5">
                <button
                  type="button"
                  onClick={() => {
                    const action = readingSessionIdRef.current ? endReadingSession : startReadingSession;
                    void action().catch((error) => console.error("読書セッション操作失敗", error));
                  }}
                  disabled={!readingSessionIdRef.current && readingUnits.length === 0}
                  className="reta-reading-session-button rounded-lg bg-[#bf596f] px-3 py-2.5 text-xs font-semibold text-white transition hover:bg-[#a94d62] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {readingSessionIdRef.current ? "■ 読み終える" : "▶ 読みはじめる"}
                </button>
              </div>

              <div className="mt-3">
                <p className="mb-1.5 text-sm font-medium text-gray-500">本文の表示形式</p>
                <div className="reta-layout-picker grid grid-cols-3 gap-1 rounded-xl bg-gray-50 p-1">
                <button
                  type="button"
                  onClick={() => changeLayoutModeKeepingPosition("normal")}
                  className={`rounded-lg px-2 py-2 text-xs font-semibold whitespace-nowrap transition ${layoutMode === "normal" ? "is-active bg-white text-[#a6445a]" : "text-gray-500 hover:bg-white"}`}
                >
                  標準
                </button>
                <button
                  type="button"
                  onClick={() => changeLayoutModeKeepingPosition("grouped")}
                  className={`rounded-lg px-2 py-2 text-xs font-semibold whitespace-nowrap transition ${layoutMode === "grouped" ? "is-active bg-white text-[#a6445a]" : "text-gray-500 hover:bg-white"}`}
                >
                  2文
                </button>
                <button
                  type="button"
                  onClick={() => changeLayoutModeKeepingPosition("horizontal")}
                  className={`rounded-lg px-2 py-2 text-xs font-semibold whitespace-nowrap transition ${layoutMode === "horizontal" ? "is-active bg-white text-[#a6445a]" : "text-gray-500 hover:bg-white"}`}
                >
                  横書き
                </button>
                </div>
              </div>

              <details className="reta-auto-scroll-disclosure group mt-3 rounded-xl border border-gray-100 bg-[#fffefd]">
                <summary className="reta-auto-scroll-summary cursor-pointer list-none px-3 py-2.5 text-sm font-semibold text-gray-700">
                  <span className="reta-auto-scroll-summary-title">オートスクロール</span>
                  <span className={`reta-auto-scroll-summary-state ${isAutoScroll ? "is-playing" : ""}`}>
                    {`${autoSpeed} / 100 · ${isAutoScroll ? "再生中" : "停止中"}`}
                  </span>
                </summary>
                <div className="border-t border-gray-100 px-3 pb-3 pt-2.5">
                  <AutoScrollControls key={authUser?.uid ?? "guest"} speed={autoSpeed} presets={autoPresets} onPresetsChange={changeAutoPresets} syncMessage={autoSpeedSyncMessage} playing={isAutoScroll} onSpeedChange={handleAutoSpeedChange} onToggle={() => changeAutoScroll(!isAutoScroll)} />
                </div>
              </details>

              <div className="mt-4 border-t border-gray-100 pt-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-[0.68rem] font-bold text-gray-500">
                    しおり
                  </span>
                  <span className="text-[0.62rem] tabular-nums text-gray-400">
                    {bookmarks.filter(bookmark => bookmark !== null).length} / 4
                  </span>
                </div>

                <div className="grid grid-cols-4 gap-1.5">
                  {bookmarks.map((bookmark, slotIndex) => {
                    const hasBookmark = bookmark !== null;

                    const percent =
                      hasBookmark && readingUnits.length > 0
                        ? getDisplayPercent(
                            Math.max(
                              0,
                              Math.min(bookmark, readingUnits.length - 1),
                            ),
                            readingUnits.length,
                          )
                        : null;

                    return (
                      <div
                        key={`bookmark-desktop-${slotIndex}`}
                        className="relative"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (hasBookmark) {
                              handleMoveToBookmark(slotIndex);
                            } else {
                              handleSaveBookmark(slotIndex);
                            }
                          }}
                          className={`w-full rounded-xl px-1 py-2.5 text-center text-xs font-bold transition ${
                            hasBookmark
                              ? "bg-[#fff3d6] text-[#8b5d1e] hover:bg-[#fbe8b8]"
                              : "bg-gray-50 text-gray-400 hover:bg-[#fff0f3] hover:text-[#a6445a]"
                          }`}
                        >
                          {hasBookmark ? `${percent}%` : <span aria-label="しおりを追加" className="inline-flex items-center justify-center"><svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4" fill="none"><path d="M5 3.5h10v13l-5-3-5 3z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"/><path d="M10 6.5v5M7.5 9h5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></svg></span>}
                        </button>

                        {hasBookmark && (
                          <button
                            type="button"
                            aria-label={`しおり${slotIndex + 1}を削除`}
                            title={`しおり${slotIndex + 1}を削除`}
                            onClick={(event) => {
                              event.stopPropagation();
                              handleDeleteBookmark(slotIndex);
                            }}
                            className="absolute -right-1.5 -top-1.5 flex h-4 w-4 items-center justify-center rounded-full border border-gray-200 bg-white text-[0.55rem] font-bold text-gray-400 shadow-sm transition hover:text-gray-700"
                          >
                            ×
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="rounded-[1.5rem] border border-[#eadfce] bg-[#fff8f7] p-4 shadow-[0_10px_28px_rgba(30,41,59,0.05)]">
              <div className="mb-3 flex items-center gap-2">
                <span className="text-xl" aria-hidden="true">
                  ⌨️
                </span>
                <div>
                  <p className="text-[0.62rem] font-bold tracking-[0.22em] text-[#a6445a]">
                    KEYBOARD
                  </p>
                  <h2 className="text-sm font-bold text-gray-900">
                    キーボード操作
                  </h2>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-x-3 gap-y-2 text-[0.72rem] text-gray-600">
                <div className="flex items-center gap-2">
                  <kbd className="min-w-12 rounded-lg border border-[#dfd3c2] bg-white px-2 py-1 text-center font-bold text-gray-800 shadow-sm">
                    ← →
                  </kbd>
                  <span>前後へ移動</span>
                </div>
                <div className="flex items-center gap-2">
                  <kbd className="min-w-12 rounded-lg border border-[#dfd3c2] bg-white px-2 py-1 text-center font-bold text-gray-800 shadow-sm">
                    A
                  </kbd>
                  <span>オート切替</span>
                </div>
                <div className="flex items-center gap-2">
                  <kbd className="min-w-12 rounded-lg border border-[#dfd3c2] bg-white px-2 py-1 text-center font-bold text-gray-800 shadow-sm">
                    R / S
                  </kbd>
                  <span>一人・共有</span>
                </div>
                <div className="flex items-center gap-2">
                  <kbd className="min-w-12 rounded-lg border border-[#dfd3c2] bg-white px-2 py-1 text-center font-bold text-gray-800 shadow-sm">
                    B / V
                  </kbd>
                  <span>位置保存・復帰</span>
                </div>
              </div>
            </div>

            <div className="rounded-[1.5rem] border border-[#eee3df] bg-white p-5 shadow-[0_10px_28px_rgba(30,41,59,0.06)]">
              <h2 className="mb-3 text-lg font-bold">用語検索</h2>

              <input
                type="text"
                value={searchWord}
                onChange={(event) => {
                  const nextWord = event.target.value;
                  setSearchWord(nextWord);
                  setSelectedWord(nextWord);
                }}
                onBlur={() => {
                  fetchWikiMeaning(searchWord);
                }}
                placeholder="調べたい言葉を入力"
                className="mb-3 w-full rounded-xl border border-gray-200 px-3 py-2 text-sm outline-none"
              />

              {searchWord ? (
                <>
                  <div className="mb-2 font-bold">{selectedWord}</div>

                  {dictionary[searchWord] ? (
                    <p className="text-sm leading-loose text-gray-700">
                      {dictionary[searchWord]}
                    </p>
                  ) : isSearchingMeaning ? (
                    <p className="text-sm text-gray-500">
                      意味を調べています...
                    </p>
                  ) : wikiMeaning ? (
                    <p className="text-sm leading-loose text-gray-700">
                      {wikiMeaning}
                    </p>
                  ) : (
                    <p className="text-sm leading-loose text-gray-500">
                      自作辞書・Wikipediaでは見つかりませんでした。
                    </p>
                  )}

                  <div className="mt-4 grid gap-2">
                    <a
                      href={`https://kotobank.jp/word/${encodeURIComponent(
                        searchWord,
                      )}`}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-xl bg-gray-100 px-3 py-2 text-center text-sm font-bold"
                    >
                      コトバンクで詳しく見る
                    </a>

                    <a
                      href={`https://www.google.com/search?q=${encodeURIComponent(
                        searchWord + " 意味",
                      )}`}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-xl bg-gray-100 px-3 py-2 text-center text-sm font-bold"
                    >
                      Googleで調べる
                    </a>
                  </div>
                </>
              ) : (
                <p className="text-sm text-gray-500">
                  本文中の言葉をなぞるか、検索欄に入力してください
                </p>
              )}
            </div>

            {readerMode === "shared" && (
              <>
                <div className="reta-community-card rounded-3xl border border-[#eee3df] bg-[#fffdfa] p-5">
                  <h2 className="mb-4 text-base font-bold text-gray-900">ログイン中の利用者</h2>
                  <div className="flex min-w-0 items-center gap-3 rounded-2xl bg-[#fcf0f1] px-3 py-3 text-sm font-bold text-gray-800">
                    <svg aria-hidden="true" viewBox="0 0 32 32" className="h-9 w-9 shrink-0 rounded-full bg-[#f9dfe4] p-1.5 text-[#bf596f]" fill="currentColor">
                      <circle cx="16" cy="10" r="5" />
                      <path d="M6 28v-3a10 10 0 0 1 20 0v3Z" />
                    </svg>
                    <span className="min-w-0 flex-1 break-words">{username || "利用者"}</span>
                    <span className="shrink-0 rounded-full bg-white/70 px-2 py-1 text-[0.65rem] font-medium text-[#a6445a]">あなた</span>
                  </div>
                </div>

                <div className="reta-community-card rounded-3xl border border-[#eee3df] bg-[#fffdfa] p-5">
                  <h2 className="mb-4 text-base font-bold text-gray-900">参加者</h2>

                  <div className="space-y-3">
                    {visibleParticipants.map((participant) => (
                      <div
                        key={participant.id}
                        className="reta-participant-row rounded-2xl px-3 py-3 text-sm"
                      >
                        <div className="flex min-w-0 items-center gap-2 font-bold text-gray-800">
                          <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: colorsForParticipant(participant.id).dot }} />
                          <span className="min-w-0 break-words">{participant.name}</span>
                        </div>

                        <div className="mt-1 text-xs text-gray-500">
                          {participant.paragraphIndex + 1}区切り目 ／{" "}
                          {getPercent(
                            participant.paragraphIndex,
                            readingUnits.length,
                          )}
                          %
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="reta-community-card rounded-3xl border border-[#eee3df] bg-[#fffdfa] p-5">
                  <h2 className="mb-4 text-base font-bold text-gray-900">リアクション</h2>

                  <div className="mb-4">
                    <p className="mb-3 text-xs text-gray-500">
                      今の区切りにリアクション
                    </p>

                    <div className="mb-3 grid grid-cols-5 gap-1.5">
                      {["👍", "😮", "😢", "❤️", "🤔"].map((emoji) => (
                        <button
                          key={emoji}
                          type="button"
                          onClick={() => setReactionEmoji(emoji)}
                          className={`reta-reaction-choice flex min-w-0 items-center justify-center rounded-xl border py-2 text-lg transition ${
                            reactionEmoji === emoji
                              ? "border-[#d8899a] bg-[#fce7eb]"
                              : "border-[#eee3df] bg-white"
                          }`}
                        >
                          {emoji}
                        </button>
                      ))}
                    </div>

                    <textarea
                      value={reactionComment}
                      onChange={(event) =>
                        setReactionComment(event.target.value)
                      }
                      placeholder="コメントを書く"
                      className="h-20 w-full rounded-2xl border border-[#eee3df] bg-white px-3 py-3 text-sm outline-none focus:border-[#d8899a]"
                    />

                    <button
                      type="button"
                      onClick={handleAddReaction}
                      className="mt-3 w-full rounded-full bg-[#bf596f] px-4 py-3 text-sm font-bold text-white transition hover:bg-[#a6445a]"
                    >
                      追加する
                    </button>
                  </div>

                  <div className="space-y-2">
                    {reactionPanelItems.map((reaction, index) => (
                      <div
                        key={`${reaction.createdAt}-${index}`}
                        data-reaction-id={reaction.id}
                        data-reaction-sender-id={reaction.participantId}
                        data-reaction-paragraph-index={reaction.paragraphIndex}
                        className="relative rounded-2xl border border-[#f0e7e4] bg-[#fff8f7] px-3 py-3 pe-11 text-sm"
                      >
                        <ReactionModerationMenu canDelete={reaction.participantId === authUser?.uid || isResearcherAdmin} hasComment={!!reaction.comment.trim()} onDelete={kind => void handleDeleteReaction(reaction.id, kind)} />
                        <div>
                          {reaction.participantName}：{reaction.emoji}
                          <span className="ml-2 text-xs text-gray-400">
                            {reaction.paragraphIndex + 1}区切り目
                          </span>
                        </div>

                        {reaction.comment && (
                          <div className="mt-1 text-gray-600">
                            {reaction.comment}
                          </div>
                        )}
                        {readerMode === "shared" && currentGroup && authUser && <ReactionReplies key={`${reaction.id}:${currentGroup.id}:${currentWork.workId}:${readerMode}`} db={db} groupId={currentGroup.id} sessionId={readingSessionIdRef.current ?? ""} workId={currentWork.workId} scopeWorkId={reaction.workId || reaction.storyKey || currentWork.workId} reactionId={reaction.id} paragraphIndex={reaction.paragraphIndex} workTitle={reaction.workTitle || currentWork.title} readerMode={readerMode} reactionAuthorName={reaction.participantName} reactionAuthorId={reaction.participantId} reactionEmoji={reaction.emoji} reactionComment={reaction.comment} reactionSessionId={reaction.sessionId} userId={authUser.uid} userName={username} isAdmin={isResearcherAdmin} onActivity={handleReactionReplyActivity} />}
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </aside>
        </div>
      </div>

      {isImmersive && <div className="reta-immersive-actions" role="toolbar" aria-label="全画面表示の操作">
        <ReadingSettingsPanel
          settings={readerSettings}
          onChange={handleReaderSettingsChange}
          onReset={() => handleReaderSettingsChange(DEFAULT_READER_SETTINGS)}
        />
        {([
          ["controls", "⚙", "しおり・オートスクロールなどの操作"],
          ["reaction", "♡", "リアクション"],
          ["search", "⌕", "用語検索"],
          ["more", "•••", "その他の操作"],
        ] as const).map(([panel, icon, label]) => (
          <button
            key={panel}
            type="button"
            aria-label={label}
            aria-pressed={mobilePanel === panel}
            onClick={() => setMobilePanel(current => current === panel ? null : panel)}
            className="reta-immersive-action-button"
          >{icon}</button>
        ))}
      </div>}

      {useReactionPortal && readerMode === "shared" && selectedPortalReactions.length > 0 && typeof document !== "undefined" && createPortal(
        <div className={`reta-immersive-comment-notice ${layoutMode === "horizontal" ? "is-horizontal-readhead" : "is-bottom-readhead"}`} aria-label="共有読みのコメント">
          <section className="reta-immersive-comment-card" data-reta-external-reaction-card="true" style={{
            backgroundColor: readerSettings.background === "dark" ? "#2d2d2d"
              : readerSettings.background === "sepia" ? "#fbf2e3" : "#fffdfa",
            color: readerSettings.background === "dark" ? "#ffffff"
              : readerSettings.background === "sepia" ? "#59432d" : "#403638",
          }}>
            {selectedPortalReactions.map(reaction => {
              const color = colorsForParticipant(reaction.participantId);
              return <article key={reaction.id} className="reta-immersive-comment-item relative pe-10" style={{ borderInlineStartColor: color.dot }}>
                <ReactionModerationMenu canDelete={reaction.participantId === authUser?.uid || isResearcherAdmin} hasComment={!!reaction.comment.trim()} onDelete={kind => void handleDeleteReaction(reaction.id, kind)} />
                <div className="reta-immersive-comment-author" style={{ color: readerSettings.background === "dark" ? "#ffffff" : color.text }}>
                  <span className="reta-immersive-comment-dot" style={{ backgroundColor: color.dot }} aria-hidden="true" />
                  <span>{reaction.participantName || "利用者"}</span>
                  <span className="reta-immersive-comment-location">{reaction.paragraphIndex + 1}区切り目</span>
                  <span className="reta-immersive-comment-emoji" aria-hidden="true">{reaction.emoji}</span>
                </div>
                {reaction.comment.trim() && <p className="reta-immersive-comment-text">{reaction.comment}</p>}
                {currentGroup && authUser && <ReactionReplies key={`${reaction.id}:${currentGroup.id}:${currentWork.workId}:${readerMode}`} db={db} groupId={currentGroup.id} sessionId={readingSessionIdRef.current ?? ""} workId={currentWork.workId} scopeWorkId={reaction.workId || reaction.storyKey || currentWork.workId} reactionId={reaction.id} paragraphIndex={reaction.paragraphIndex} workTitle={reaction.workTitle || currentWork.title} readerMode={readerMode} reactionAuthorName={reaction.participantName} reactionAuthorId={reaction.participantId} reactionEmoji={reaction.emoji} reactionComment={reaction.comment} reactionSessionId={reaction.sessionId} userId={authUser.uid} userName={username} isAdmin={isResearcherAdmin} onActivity={handleReactionReplyActivity} />}
              </article>;
            })}
          </section>
        </div>,
        document.body,
      )}

      {mobilePanel && (
        <div className={`fixed inset-0 ${isImmersive ? "z-[80]" : "z-40 lg:hidden"}`}>
          <button
            type="button"
            aria-label="メニューを閉じる"
            onClick={() => setMobilePanel(null)}
            className="reta-mobile-panel-backdrop absolute inset-0 bg-black/10"
          />

          <div className="reta-mobile-panel absolute inset-x-0 bottom-[4.9rem] mx-auto max-h-[70dvh] w-[calc(100%-1rem)] max-w-xl overflow-y-auto rounded-[1.6rem] border border-[#eee3df] bg-[#fffdfa] p-4 shadow-[0_-16px_50px_rgba(15,23,42,0.18)]">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <p className="text-[0.6rem] font-black tracking-[0.22em] text-[#a6445a]">
                  {mobilePanel === "controls"
                    ? "READING MODE"
                    : mobilePanel === "reaction"
                      ? "REACTION"
                      : mobilePanel === "search"
                        ? "SEARCH"
                      : "MORE"}
                </p>
                <h2 className="mt-1 text-base font-semibold text-gray-950">
                  {mobilePanel === "controls"
                    ? "読書モード"
                    : mobilePanel === "reaction"
                      ? "リアクション"
                      : mobilePanel === "search"
                        ? "用語検索"
                      : "その他"}
                </h2>
              </div>

              <button
                type="button"
                onClick={() => setMobilePanel(null)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-gray-100 text-lg font-bold text-gray-500"
              >
                ×
              </button>
            </div>

            {mobilePanel === "controls" && (
              <div className="reta-reading-mode-panel space-y-3">
                <div>
                  <div>
                    {([readingSessionIdRef.current ? "end" : "start"] as const).map(action => (
                      <button
                        key={action}
                        type="button"
                        disabled={mobileSessionPending || (action === "start" && readingUnits.length === 0)}
                        onClick={async () => {
                          setMobileSessionPending(true);
                          setMobileSessionError(null);
                          try {
                            if (action === "start") await startReadingSession();
                            else await endReadingSession();
                          } catch (error) {
                            console.error("読書セッション操作失敗", error);
                            setMobileSessionError("記録できませんでした。通信状況を確認して、もう一度お試しください。");
                          } finally {
                            setMobileSessionPending(false);
                          }
                        }}
                        className="reta-reading-session-button rounded-lg border border-[#bf596f] bg-[#bf596f] px-3 py-2.5 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        {action === "start" ? "▶ 読みはじめる" : "■ 読み終える"}
                      </button>
                    ))}
                  </div>
                  {mobileSessionError && <p role="alert" className="mt-2 text-xs text-[#a6445a]">{mobileSessionError}</p>}
                </div>
                <div>
                  <p className="mb-1.5 text-sm font-medium text-gray-500">
                    読書モード
                  </p>
                  <div className="reta-mode-picker grid grid-cols-2 gap-1 rounded-xl bg-gray-50 p-1">
                    <button
                      type="button"
                      onClick={() => changeReaderMode("reading")}
                      className={`rounded-lg px-2 py-2.5 text-sm font-semibold ${
                        readerMode === "reading"
                          ? "is-active bg-[#fff0f3] text-[#a6445a]"
                          : "text-gray-500 hover:bg-white"
                      }`}
                    >
                      <span className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap"><svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4" fill="none"><circle cx="10" cy="6" r="3" stroke="currentColor" strokeWidth="1.6"/><path d="M4.5 17v-1.5a5.5 5.5 0 0 1 11 0V17z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"/></svg>ひとりで読む</span>
                    </button>
                    <button
                      type="button"
                      disabled={!currentGroup}
                  onClick={() => changeReaderMode("shared")}
                      className={`rounded-lg px-2 py-2.5 text-xs font-semibold ${
                        readerMode === "shared"
                          ? "is-active bg-[#fff0f3] text-[#a6445a]"
                          : "text-gray-500 hover:bg-white"
                      }`}
                    >
                      <span className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap"><svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4" fill="none"><circle cx="7" cy="6" r="2.5" stroke="currentColor" strokeWidth="1.5"/><circle cx="14" cy="7" r="2" stroke="currentColor" strokeWidth="1.5"/><path d="M2.5 16v-1.2a4.5 4.5 0 0 1 9 0V16zM12 12.2a3.7 3.7 0 0 1 5.5 3V16h-4" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"/></svg>一緒に読む</span>
                    </button>
                  </div>
                </div>

                <div>
                  <p className="mb-1.5 text-sm font-medium text-gray-500">
                    本文の表示形式
                  </p>
                  <div className="reta-layout-picker grid grid-cols-3 gap-1 rounded-xl bg-gray-50 p-1">
                    {[
                      ["normal", "標準"],
                      ["grouped", "2文グループ"],
                      ["horizontal", "横書き"],
                    ].map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() =>
                          changeLayoutModeKeepingPosition(mode as LayoutMode)
                        }
                        className={`rounded-lg px-2 py-2.5 text-sm font-semibold whitespace-nowrap ${
                          layoutMode === mode
                            ? "is-active bg-white text-[#a6445a]"
                            : "text-gray-500 hover:bg-white"
                        }`}
                      >
                        {mode === "grouped" ? "2文" : label}
                      </button>
                    ))}
                  </div>
                </div>

                <details className="reta-auto-scroll-disclosure rounded-xl border border-gray-100 bg-[#fffefd] p-3">
                  <summary className="reta-auto-scroll-summary cursor-pointer list-none text-sm font-semibold text-gray-700">
                    <span className="reta-auto-scroll-summary-title">オートスクロール</span>
                    <span className={`reta-auto-scroll-summary-state ${isAutoScroll ? "is-playing" : ""}`}>
                      {`${autoSpeed} / 100 · ${isAutoScroll ? "再生中" : "停止中"}`}
                    </span>
                  </summary>
                  <div className="mt-2 border-t border-gray-100 pt-2">
                    <AutoScrollControls key={authUser?.uid ?? "guest"} speed={autoSpeed} presets={autoPresets} onPresetsChange={changeAutoPresets} syncMessage={autoSpeedSyncMessage} playing={isAutoScroll} onSpeedChange={handleAutoSpeedChange} onToggle={() => changeAutoScroll(!isAutoScroll)} />
                  </div>
                </details>

                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-xs font-black text-gray-500">
                      しおり
                    </span>
                    <span className="text-[0.68rem] tabular-nums text-gray-400">
                      {bookmarks.filter(bookmark => bookmark !== null).length} / 4
                    </span>
                  </div>

                  <div className="grid grid-cols-4 gap-2">
                    {bookmarks.map((bookmark, slotIndex) => {
                      const hasBookmark = bookmark !== null;

                      const percent =
                        hasBookmark && readingUnits.length > 0
                          ? getDisplayPercent(
                              Math.max(
                                0,
                                Math.min(bookmark, readingUnits.length - 1),
                              ),
                              readingUnits.length,
                            )
                          : null;

                      return (
                        <div
                          key={`bookmark-mobile-${slotIndex}`}
                          className="relative"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              if (hasBookmark) {
                                handleMoveToBookmark(slotIndex);
                              } else {
                                handleSaveBookmark(slotIndex);
                              }
                            }}
                            className={`w-full rounded-xl px-1 py-3 text-sm font-black ${
                              hasBookmark
                              ? "bg-[#fff3d6] text-[#8b5d1e]"
                              : "bg-gray-50 text-gray-400 hover:bg-[#fff0f3] hover:text-[#a6445a]"
                            }`}
                          >
                            {hasBookmark ? `${percent}%` : <span aria-label="しおりを追加" className="inline-flex items-center justify-center"><svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4" fill="none"><path d="M5 3.5h10v13l-5-3-5 3z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"/><path d="M10 6.5v5M7.5 9h5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></svg></span>}
                          </button>

                          {hasBookmark && (
                            <button
                              type="button"
                              aria-label={`しおり${slotIndex + 1}を削除`}
                              onClick={(event) => {
                                event.stopPropagation();
                                handleDeleteBookmark(slotIndex);
                              }}
                              className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full border border-gray-200 bg-white text-[0.65rem] font-bold text-gray-400 shadow-sm"
                            >
                              ×
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {mobilePanel === "reaction" && (
              <div>
                {readerMode !== "shared" ? (
                  <div className="rounded-2xl bg-gray-50 px-4 py-5 text-center">
                    <p className="text-sm font-bold text-gray-600">
                      「一緒に読む」に切り替えると
                      <br />
                      リアクションを送れます。
                    </p>
                    <button
                      type="button"
                      disabled={!currentGroup}
                  onClick={() => changeReaderMode("shared")}
                      className="mt-4 rounded-xl bg-[#bf596f] px-5 py-3 text-sm font-black text-white"
                    >
                      一緒に読む
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="rounded-2xl bg-[#fff3f5] p-3">
                      <p className="mb-2 text-xs font-bold text-gray-500">
                        今の区切りにリアクション
                      </p>

                      <div className="mb-3 grid grid-cols-5 gap-2">
                        {["👍", "😮", "😢", "❤️", "🤔"].map((emoji) => (
                          <button
                            key={emoji}
                            type="button"
                            onClick={() => setReactionEmoji(emoji)}
                            className={`rounded-xl py-3 text-xl ${
                              reactionEmoji === emoji
                                ? "bg-[#f9e2e7] ring-1 ring-[#d99aaa]"
                                : "bg-white"
                            }`}
                          >
                            {emoji}
                          </button>
                        ))}
                      </div>

                      <textarea
                        value={reactionComment}
                        onChange={(event) =>
                          setReactionComment(event.target.value)
                        }
                        placeholder="コメントを書く"
                        className="h-20 w-full rounded-xl border border-[#eed5d8] bg-[#fffdfa] px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-[#bf596f]"
                      />

                      <button
                        type="button"
                        onClick={handleAddReaction}
                        className="mt-2 w-full rounded-xl bg-[#bf596f] px-4 py-3 text-sm font-black text-white"
                      >
                        追加する
                      </button>
                    </div>

                    <div className="mt-4 space-y-2">
                      {reactionPanelItems.length === 0 ? (
                        <p className="rounded-xl bg-gray-50 px-3 py-4 text-center text-xs font-bold text-gray-400">
                          まだリアクションはありません
                        </p>
                      ) : (
                        reactionPanelItems.map((reaction, index) => (
                          <div
                            key={`${reaction.createdAt}-${index}`}
                            data-reaction-id={reaction.id}
                            data-reaction-sender-id={reaction.participantId}
                            data-reaction-paragraph-index={reaction.paragraphIndex}
                            className="relative rounded-xl bg-gray-50 px-3 py-2 pe-11 text-sm"
                          >
                            <ReactionModerationMenu canDelete={reaction.participantId === authUser?.uid || isResearcherAdmin} hasComment={!!reaction.comment.trim()} onDelete={kind => void handleDeleteReaction(reaction.id, kind)} />
                            <div className="font-bold">
                              {reaction.participantName}：{reaction.emoji}
                              <span className="ml-2 text-xs font-normal text-gray-400">
                                {reaction.paragraphIndex + 1}区切り目
                              </span>
                            </div>
                            {reaction.comment && (
                              <div className="mt-1 text-gray-600">
                                {reaction.comment}
                              </div>
                            )}
                            {readerMode === "shared" && currentGroup && authUser && <ReactionReplies key={`${reaction.id}:${currentGroup.id}:${currentWork.workId}:${readerMode}`} db={db} groupId={currentGroup.id} sessionId={readingSessionIdRef.current ?? ""} workId={currentWork.workId} scopeWorkId={reaction.workId || reaction.storyKey || currentWork.workId} reactionId={reaction.id} paragraphIndex={reaction.paragraphIndex} workTitle={reaction.workTitle || currentWork.title} readerMode={readerMode} reactionAuthorName={reaction.participantName} reactionAuthorId={reaction.participantId} reactionEmoji={reaction.emoji} reactionComment={reaction.comment} reactionSessionId={reaction.sessionId} userId={authUser.uid} userName={username} isAdmin={isResearcherAdmin} onActivity={handleReactionReplyActivity} />}
                          </div>
                        ))
                      )}
                    </div>
                  </>
                )}
              </div>
            )}

            {mobilePanel === "search" && (
              <div className="space-y-3">
                <input
                  type="text"
                  autoFocus
                  value={searchWord}
                  onChange={event => {
                    const nextWord = event.target.value;
                    setSearchWord(nextWord);
                    setSelectedWord(nextWord);
                  }}
                  onBlur={() => fetchWikiMeaning(searchWord)}
                  placeholder="調べたい言葉を入力"
                  aria-label="調べたい言葉"
                  className="w-full rounded-xl border border-gray-200 bg-white px-3 py-3 text-sm outline-none focus:border-[#bf596f]"
                />
                {searchWord ? <div className="rounded-xl bg-gray-50 p-3">
                  <p className="font-bold text-gray-900">{selectedWord}</p>
                  <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-gray-600">
                    {dictionary[searchWord] || wikiMeaning || (isSearchingMeaning ? "意味を調べています..." : "意味が見つかりませんでした")}
                  </p>
                  <div className="mt-3 flex gap-2">
                    <a className="flex-1 rounded-lg bg-white px-2 py-2 text-center text-xs font-bold" href={`https://kotobank.jp/word/${encodeURIComponent(searchWord)}`} target="_blank" rel="noreferrer">コトバンク</a>
                    <a className="flex-1 rounded-lg bg-white px-2 py-2 text-center text-xs font-bold" href={`https://www.google.com/search?q=${encodeURIComponent(searchWord + " 意味")}`} target="_blank" rel="noreferrer">Google</a>
                  </div>
                </div> : <p className="text-xs text-gray-500">本文中の言葉をなぞるか、検索欄に入力してください。</p>}
              </div>
            )}

            {mobilePanel === "more" && (
              <div className="space-y-4">
                <details className="rounded-2xl border border-[#eed5d8] bg-[#fffdfa]" open>
                  <summary className="cursor-pointer px-4 py-3 text-sm font-bold text-[#a6445a]">
                    TXT作品の管理
                  </summary>
                  <div className="border-t border-[#eed5d8] px-3 pb-3 pt-2">
                    <p className="mb-3 text-xs leading-relaxed text-gray-500">
                      削除前に確認画面が表示されます。共有してもらった作品は自分の履歴から外し、共有元の本文は削除しません。
                    </p>
                    {registeredTextWorks.length === 0 ? (
                      <p className="py-3 text-sm text-gray-500">削除できるTXT作品はありません。</p>
                    ) : (
                      <ul className="space-y-2">
                        {registeredTextWorks.map(work => (
                          <li key={work.workId} className="flex items-center gap-3 rounded-xl border border-[#eee3df] bg-white p-3">
                            <div className="min-w-0 flex-1">
                              <p className="break-words text-sm font-bold text-gray-900">{work.title}</p>
                              <p className="mt-1 break-words text-xs text-gray-500">{work.author}</p>
                            </div>
                            <button
                              type="button"
                              aria-label={`『${work.title}』を削除`}
                              disabled={isDeletingTextWork}
                              onClick={() => void handleDeleteTextWork(work)}
                              className="min-h-11 shrink-0 rounded-xl border border-[#eed5d8] bg-[#fff3f5] px-4 text-sm font-bold text-[#a6445a] disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              {isDeletingTextWork && deletingTextWorkIdRef.current === work.workId ? "処理中…" : "削除"}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    {textDeleteError && <p role="alert" className="mt-3 rounded-xl bg-[#fff3f5] p-3 text-xs text-[#a6445a]">{textDeleteError}</p>}
                  </div>
                </details>
                <div className="rounded-2xl bg-[#fcf0f1] p-4">
                  <p className="text-xs font-black text-[#a6445a]">
                    GROUP
                  </p>
                  <p className="mt-1 font-black text-gray-900">
                    {currentGroup?.name ?? "ひとりで読む"}
                  </p>
                  <p className="mt-1 text-sm font-bold text-gray-500">
                    参加コード：{currentGroup?.code ?? "—"}
                  </p>
                  <p className="mt-1 text-sm text-gray-500">
                    {username || "利用者"}でログイン中
                  </p>
                </div>

                <div>
                  <h3 className="mb-2 text-sm font-black text-gray-900">
                    最近読んだ作品
                  </h3>

                  <div className="space-y-2">
                    {userReadingProgresses.slice(0, 4).map((progress) => (
                      <button
                        key={progress.workId}
                        type="button"
                        onClick={() => {
                          handleOpenReadingProgress(progress);
                          setMobilePanel(null);
                        }}
                        className="reta-history-card flex w-full items-center justify-between gap-3 rounded-xl border border-[#eee3df] bg-white px-3 py-3 text-left"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-black text-gray-900">
                            {progress.title}
                          </span>
                          <span className="block truncate text-xs font-bold text-gray-400">
                            {progress.author}
                          </span>
                          <span className="reta-progress-track mt-3 block h-1.5 overflow-hidden rounded-full">
                            <span className="block h-full rounded-full bg-[#c85b72]" style={{ width: `${Math.max(0, Math.min(progress.percent, 100))}%` }} />
                          </span>
                          <span className="mt-2 block text-[0.65rem] text-gray-500">
                            {formatUpdatedAt(progress.updatedAt)}
                          </span>
                        </span>
                        <span className="ml-3 shrink-0 text-xs font-black text-[#a6445a]">
                          {progress.percent}%
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                
                <details className="rounded-2xl border border-[#eee3df] bg-white">
                  <summary className="cursor-pointer list-none px-4 py-3 text-sm font-black text-gray-800">
                    ＋ 別の作品を開く
                  </summary>

                  <div className="border-t border-[#eee3df] p-4">
                    <div className="mb-3 grid grid-cols-2 gap-1 rounded-xl bg-gray-100 p-1">
                      <button
                        type="button"
                        onClick={() => {
                          setLoadMode("preset");
                          setAozoraLoadError("");
                        }}
                        className={`rounded-lg px-3 py-2.5 text-xs font-bold ${
                          loadMode === "preset"
                            ? "bg-white text-gray-950 shadow-sm"
                            : "text-gray-500"
                        }`}
                      >
                        登録済み
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setLoadMode("url");
                          setAozoraLoadError("");
                        }}
                        className={`rounded-lg px-3 py-2.5 text-xs font-bold ${
                          loadMode === "url"
                            ? "bg-white text-gray-950 shadow-sm"
                            : "text-gray-500"
                        }`}
                      >
                        青空文庫URL
                      </button>
                    </div>

                    {loadMode === "preset" && registeredWorkPicker}

                    {loadMode === "url" && (
                      <div className="space-y-2">
                        <input
                          type="url"
                          value={aozoraUrl}
                          onChange={(event) => {
                            setAozoraUrl(event.target.value);
                            setAozoraLoadError("");
                          }}
                          placeholder="青空文庫の図書カードURL"
                          className="w-full rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            handleLoadAozoraUrl();
                          }}
                          disabled={isLoadingAozora}
                          className="w-full rounded-xl bg-gray-900 px-5 py-3 text-sm font-bold text-white disabled:opacity-50"
                        >
                          {isLoadingAozora
                            ? "読み込み中"
                            : "この本を読む"}
                        </button>
                      </div>
                    )}

                    {aozoraLoadError && (
                      <p className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-xs font-bold text-red-500">
                        {aozoraLoadError}
                      </p>
                    )}
                  </div>
                </details>

                <div>
                  <h3 className="mb-2 text-sm font-black text-gray-900">
                    用語検索
                  </h3>
                  <input
                    type="text"
                    value={searchWord}
                    onChange={(event) => {
                      const nextWord = event.target.value;
                      setSearchWord(nextWord);
                      setSelectedWord(nextWord);
                    }}
                    onBlur={() => fetchWikiMeaning(searchWord)}
                    placeholder="調べたい言葉を入力"
                    className="w-full rounded-xl border border-gray-200 bg-white px-3 py-3 text-sm outline-none"
                  />

                  {searchWord && (
                    <div className="mt-2 rounded-xl bg-gray-50 p-3">
                      <p className="font-black text-gray-900">
                        {selectedWord}
                      </p>
                      <p className="mt-1 text-sm leading-relaxed text-gray-600">
                        {dictionary[searchWord] ||
                          wikiMeaning ||
                          (isSearchingMeaning
                            ? "意味を調べています..."
                            : "意味が見つかりませんでした")}
                      </p>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2 border-t border-gray-100 pt-4">
                  <button
                    type="button"
                    onClick={() => currentGroup ? void handleLeaveGroup() : returnToGroupSelection()}
                    className="rounded-xl border border-[#eed5d8] bg-white px-3 py-3 text-sm font-bold text-[#a6445a]"
                  >
                    {currentGroup ? "グループを退会" : "グループ選択"}
                  </button>

                  <button
                    type="button"
                    onClick={handleLogout}
                    className="rounded-xl border border-gray-200 bg-white px-3 py-3 text-sm font-bold text-gray-500"
                  >
                    ログアウト
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <nav className="reta-mobile-nav fixed inset-x-0 bottom-0 z-50 border-t border-[#e7dfd3] bg-white/95 px-2 pb-[max(env(safe-area-inset-bottom),0.4rem)] pt-2 shadow-[0_-8px_30px_rgba(15,23,42,0.08)] backdrop-blur lg:hidden">
        <div className="mx-auto grid max-w-xl grid-cols-4 gap-1">
          <button
            type="button"
            onClick={() => setMobilePanel(null)}
            className={`rounded-xl py-2 text-center ${
              mobilePanel === null
                ? "bg-[#fcf0f1] text-[#a6445a]"
                : "text-gray-400"
            }`}
          >
            <span className="block text-lg">📖</span>
            <span className="mt-0.5 block text-[0.62rem] font-black">
              読書
            </span>
          </button>

          <button
            type="button"
            onClick={() =>
              setMobilePanel((current) =>
                current === "controls" ? null : "controls",
              )
            }
            className={`rounded-xl py-2 text-center ${
              mobilePanel === "controls"
                ? "bg-[#fcf0f1] text-[#a6445a]"
                : "text-gray-400"
            }`}
          >
            <span className="block text-lg">⚙️</span>
            <span className="mt-0.5 block text-[0.62rem] font-black">
              操作
            </span>
          </button>

          <button
            type="button"
            onClick={() =>
              setMobilePanel((current) =>
                current === "reaction" ? null : "reaction",
              )
            }
            className={`rounded-xl py-2 text-center ${
              mobilePanel === "reaction"
                ? "bg-[#fcf0f1] text-[#a6445a]"
                : "text-gray-400"
            }`}
          >
            <span className="block text-lg">😊</span>
            <span className="mt-0.5 block text-[0.62rem] font-black">
              反応
            </span>
          </button>

          <button
            type="button"
            onClick={() =>
              setMobilePanel((current) =>
                current === "more" ? null : "more",
              )
            }
            className={`rounded-xl py-2 text-center ${
              mobilePanel === "more"
                ? "bg-[#fcf0f1] text-[#a6445a]"
                : "text-gray-400"
            }`}
          >
            <span className="block text-lg">•••</span>
            <span className="mt-0.5 block text-[0.62rem] font-black">
              その他
            </span>
          </button>
        </div>
      </nav>
    </main>
  );
}

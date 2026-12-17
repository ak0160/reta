"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  collection,
  doc,
  onSnapshot,
  runTransaction,
  setDoc,
  type Firestore,
} from "firebase/firestore";
import { normalizeReactionReply, reactionReplyCollectionPath, sortReactionReplies, type ReactionReply, type ReactionReplyActivity } from "./reaction-reply-model";
import ReactionModerationMenu from "./reaction-moderation-menu";

function formatReplyDate(timestamp: number) {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return "日時不明";
  return new Intl.DateTimeFormat("ja-JP", {
    year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
  }).format(new Date(timestamp));
}
const currentTimeMillis = () => Date.now();

type ReplySubscriber = { next: (items: ReactionReply[]) => void; error: () => void };
const threadSubscriptions = new Map<string, { subscribers: Set<ReplySubscriber>; stop: () => void }>();

function subscribeToReplyThread(db: Firestore, path: string, subscriber: ReplySubscriber) {
  let entry = threadSubscriptions.get(path);
  if (!entry) {
    const subscribers = new Set<ReplySubscriber>();
    entry = { subscribers, stop: () => undefined };
    threadSubscriptions.set(path, entry);
    entry.stop = onSnapshot(collection(db, path), snapshot => {
      const next = sortReactionReplies(snapshot.docs.map(item => normalizeReactionReply(item.id, item.data())).filter(item => !item.isDeleted));
      subscribers.forEach(listener => listener.next(next));
    }, () => subscribers.forEach(listener => listener.error()));
  }
  entry.subscribers.add(subscriber);
  return () => {
    const current = threadSubscriptions.get(path);
    if (!current) return;
    current.subscribers.delete(subscriber);
    if (current.subscribers.size === 0) {
      current.stop();
      threadSubscriptions.delete(path);
    }
  };
}

export default function ReactionReplies({
  db,
  groupId,
  sessionId,
  workId,
  scopeWorkId,
  reactionId,
  paragraphIndex,
  workTitle,
  readerMode,
  reactionAuthorName,
  reactionAuthorId,
  reactionEmoji,
  reactionComment,
  reactionSessionId,
  userId,
  userName,
  isAdmin,
  onActivity,
}: {
  db: Firestore;
  groupId: string;
  sessionId: string;
  workId: string;
  /** Legacy reactions without workId are scoped by their stable storyKey. */
  scopeWorkId: string;
  reactionId: string;
  paragraphIndex: number;
  workTitle: string;
  readerMode: "reading" | "shared";
  reactionAuthorName: string;
  reactionAuthorId: string;
  reactionEmoji: string;
  reactionComment: string;
  reactionSessionId?: string;
  userId: string;
  userName: string;
  isAdmin?: boolean;
  onActivity: (activity: ReactionReplyActivity) => Promise<boolean>;
}) {
  const [expanded, setExpanded] = useState(false);
  const [replies, setReplies] = useState<ReactionReply[]>([]);
  const [count, setCount] = useState<number | null>(null);
  const [draft, setDraft] = useState("");
  const [hasLoaded, setHasLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [logNotice, setLogNotice] = useState("");
  const [pendingActivity, setPendingActivity] = useState<ReactionReplyActivity | null>(null);
  const busyRef = useRef(false);

  const itemsPath = useMemo(() => reactionReplyCollectionPath(groupId, scopeWorkId, reactionId), [groupId, scopeWorkId, reactionId]);

  useEffect(() => {
    if (!expanded || !groupId || !scopeWorkId || !reactionId || !userId) return;
    const subscriber: ReplySubscriber = {
      next: next => {
      setReplies(next);
      setCount(next.length);
      setHasLoaded(true);
      },
      error: () => {
      // Quota/network failures are local to this thread; the reading screen stays usable.
      setError("返信を読み込めませんでした。通信状況を確認してください。");
      },
    };
    const unsubscribe = subscribeToReplyThread(db, itemsPath, subscriber);
    return unsubscribe;
  }, [expanded, groupId, workId, scopeWorkId, reactionId, userId, db, itemsPath]);

  const toggle = () => {
    setError("");
    setExpanded(value => !value);
  };

  const submit = async () => {
    const comment = draft.trim();
    if (!comment || !userId || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    setLogNotice("");
    const createdAt = Date.now();
    try {
      const replyRef = doc(collection(db, itemsPath));
      await setDoc(replyRef, {
        replyId: replyRef.id,
        reactionId,
        groupId,
        workId,
        scopeWorkId,
        userId,
        userName: userName.trim() || "名前なし",
        comment,
        createdAt,
        sessionId,
        featureVersion: "reaction-replies-v1",
      });
      setDraft("");
      const activity: ReactionReplyActivity = {
        type: "reaction_reply_post", replyId: replyRef.id, reactionId, paragraphIndex, comment, createdAt,
        workId, scopeWorkId, workTitle, groupId, sessionId, readerMode, replyAuthorName: userName.trim() || "名前なし",
        reactionAuthorName, reactionEmoji, reactionComment,
        reactionSessionId,
        actingUserId: userId,
        actingUserName: userName.trim() || "名前なし",
        originalAuthorId: reactionAuthorId,
        isAdminAction: false,
      };
      try {
        const recorded = await onActivity(activity);
        setPendingActivity(recorded || !activity.sessionId ? null : activity);
        setLogNotice(recorded
          ? "返信を実験ログに記録しました。"
          : "返信は保存されましたが、実験セッションがないため実験ログには記録されていません。");
      } catch {
        setPendingActivity(activity);
        setLogNotice("返信は保存されましたが、実験ログへの記録に失敗しました。下のボタンから記録を再試行できます。");
      }
    } catch {
      setError("返信を送信できませんでした。時間をおいて再度お試しください。");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const remove = async (reply: ReactionReply) => {
    if ((reply.userId !== userId && !isAdmin) || busyRef.current) return;
    if (!window.confirm("この返信を削除しますか？削除後も研究記録として保管され、一般参加者には表示されません。")) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    setLogNotice("");
    try {
      const replyRef = doc(collection(db, itemsPath), reply.id);
      const archiveRef = doc(collection(db, "moderationArchives"));
      let deletedAt = 0;
      const isAdminAction = isAdmin === true && reply.userId !== userId;
      await runTransaction(db, async transaction => {
        const snapshot = await transaction.get(replyRef);
        if (!snapshot.exists() || snapshot.data().isDeleted === true) throw new Error("この返信はすでに削除されています。");
        const original = snapshot.data();
        if (original.userId !== userId && !isAdmin) throw new Error("この返信を削除する権限がありません。");
        deletedAt = currentTimeMillis();
        transaction.set(archiveRef, {
          archiveId: archiveRef.id, targetType: "reply", targetId: reply.id, replyId: reply.id,
          reactionId, groupId, workId, scopeWorkId, originalAuthorId: reply.userId,
          deletedBy: userId, deletedAt, deletionKind: "reply",
          actorType: isAdminAction ? "administrator" : "author", originalData: original,
        });
        transaction.update(replyRef, {
          comment: "", isDeleted: true, deletedAt, deletedBy: userId,
          deletionKind: "reply",
          deletionActorType: isAdminAction ? "administrator" : "author",
          moderationArchiveId: archiveRef.id,
        });
      });
      const activity: ReactionReplyActivity = {
        type: "reaction_reply_delete", replyId: reply.id, reactionId, paragraphIndex, comment: "",
        createdAt: deletedAt, workId, scopeWorkId, workTitle, groupId, sessionId, readerMode, replyAuthorName: reply.userName,
        reactionAuthorName, reactionEmoji, reactionComment,
        reactionSessionId, actingUserId: userId, actingUserName: userName.trim() || "名前なし", originalAuthorId: reply.userId, isAdminAction,
        deletionKind: "reply",
      };
      try {
        const recorded = await onActivity(activity);
        setPendingActivity(recorded || !activity.sessionId ? null : activity);
        setLogNotice(recorded
          ? "返信削除を実験ログに記録しました。"
          : "返信は削除されましたが、実験セッションがないため実験ログには記録されていません。");
      } catch {
        setPendingActivity(activity);
        setLogNotice("返信は削除されましたが、実験ログへの記録に失敗しました。下のボタンから記録を再試行できます。");
      }
    } catch {
      setError("返信を削除できませんでした。時間をおいて再度お試しください。");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <div className="reta-reaction-replies" data-reta-reaction-replies="true">
      <button type="button" className="reta-reaction-replies-toggle" aria-expanded={expanded} onClick={toggle}>
        <span>{count === null ? "返信する" : count ? `返信 ${count}件` : "返信する"}</span>
        <span aria-hidden="true">{expanded ? "⌃" : "⌄"}</span>
      </button>
      {expanded && <div className="reta-reaction-replies-body">
        {!hasLoaded && !error && <p className="reta-reaction-replies-muted">返信を読み込み中…</p>}
        {(hasLoaded || count !== null) && replies.map(reply => <article className="reta-reaction-reply relative pe-9" key={reply.id}>
          <ReactionModerationMenu mode="reply" canDelete={reply.userId === userId || isAdmin === true} hasComment={false} onDelete={() => void remove(reply)} />
          <div className="reta-reaction-reply-meta">
            <strong>{reply.userName}</strong>
            <time dateTime={new Date(reply.createdAt).toISOString()}>{formatReplyDate(reply.createdAt)}</time>
          </div>
          <p>{reply.comment}</p>
        </article>)}
        {hasLoaded && replies.length === 0 && <p className="reta-reaction-replies-muted">返信はまだありません。</p>}
        <form className="reta-reaction-reply-form" onSubmit={event => { event.preventDefault(); void submit(); }}>
          <textarea value={draft} onChange={event => setDraft(event.target.value)} placeholder="返信を書く…" maxLength={1000} rows={2} disabled={busy} />
          <button type="submit" disabled={busy || !draft.trim()}>{busy ? "送信中…" : "送信"}</button>
        </form>
        {error && <p role="status" className="reta-reaction-replies-error">{error}</p>}
        {logNotice && <p role="status" className="reta-reaction-replies-muted">{logNotice}</p>}
        {pendingActivity && <button type="button" disabled={busy} className="reta-reaction-replies-toggle" onClick={() => {
          if (busyRef.current) return;
          busyRef.current = true;
          setBusy(true);
          void onActivity(pendingActivity).then(recorded => {
            if (recorded) {
              setPendingActivity(null);
              setLogNotice(pendingActivity.type === "reaction_reply_post" ? "返信を実験ログに記録しました。" : "返信削除を実験ログに記録しました。");
            } else {
              setLogNotice("実験セッションがないため、ログを記録できませんでした。");
            }
          }).catch(() => setLogNotice("実験ログへの記録に失敗しました。もう一度お試しください。")).finally(() => {
            busyRef.current = false;
            setBusy(false);
          });
        }}>実験ログへの記録を再試行</button>}
      </div>}
    </div>
  );
}

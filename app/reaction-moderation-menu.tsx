"use client";

import { useEffect, useRef, useState } from "react";

export type ReactionDeletionKind = "comment" | "reaction";

export default function ReactionModerationMenu({
  canDelete,
  hasComment,
  mode = "reaction",
  onDelete,
}: {
  canDelete: boolean;
  hasComment: boolean;
  mode?: "reaction" | "reply";
  onDelete: (kind: ReactionDeletionKind) => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  if (!canDelete) return null;
  const choose = (kind: ReactionDeletionKind) => {
    const message = mode === "reply"
      ? "この返信を削除します。削除後も研究記録として保管されます。続行しますか？"
      : kind === "comment"
      ? "コメント本文を削除します。絵文字リアクションは残ります。続行しますか？"
      : "リアクションと関連する返信を参加者の画面から非表示にします。続行しますか？";
    if (window.confirm(message)) onDelete(kind);
    setOpen(false);
  };

  return <div ref={root} className="reta-moderation-menu" onClick={event => event.stopPropagation()}>
    <button type="button" className="reta-moderation-menu-trigger" aria-label="投稿の管理" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(value => !value)}>⋯</button>
    {open && <div className="reta-moderation-menu-popover" role="menu">
      {mode === "reply"
        ? <button type="button" role="menuitem" className="is-danger" onClick={() => choose("reaction")}>返信を削除</button>
        : <>
          {hasComment && <button type="button" role="menuitem" onClick={() => choose("comment")}>コメント本文を削除</button>}
          <button type="button" role="menuitem" className="is-danger" onClick={() => choose("reaction")}>リアクションごと削除</button>
        </>}
    </div>}
  </div>;
}

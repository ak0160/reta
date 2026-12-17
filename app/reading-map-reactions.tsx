"use client";

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";

type MapReaction = {
  id: string;
  paragraphIndex: number;
  participantId: string;
  participantName: string;
  emoji: string;
  comment: string;
  createdAt: number;
  sessionId?: string;
  workId?: string;
  storyKey?: string;
  workTitle?: string;
};

export function groupMapReactions(reactions: MapReaction[], currentIndex: number) {
  const groups = new Map<number, MapReaction[]>();
  for (const reaction of reactions) {
    // 従来のマップと同じ条件。未到達の区切りの内容・件数を表示しない。
    if (reaction.paragraphIndex > currentIndex) continue;
    const group = groups.get(reaction.paragraphIndex) ?? [];
    group.push(reaction);
    groups.set(reaction.paragraphIndex, group);
  }
  return groups;
}

export type MapReactionCluster = {
  anchorIndex: number;
  paragraphIndexes: number[];
  items: MapReaction[];
  percent: number;
};

export function clusterMapReactionGroups(
  groups: Map<number, MapReaction[]>,
  getPercent: (index: number) => number,
  trackExtent: number,
  vertical: boolean,
  minGapPixels = 38,
): MapReactionCluster[] {
  const extent = Math.max(trackExtent, 1);
  const entries = [...groups].map(([index, items]) => {
    const progress = Math.min(100, Math.max(0, getPercent(index)));
    return {
      index,
      items,
      progress,
      position: vertical ? progress : 100 - progress,
    };
  }).sort((left, right) => left.position - right.position || left.index - right.index);

  const clusters: Array<MapReactionCluster & { position: number; firstPosition: number }> = [];
  for (const entry of entries) {
    const last = clusters[clusters.length - 1];
    const closeToClusterStart = last
      && Math.abs(entry.position - last.firstPosition) * extent / 100 <= minGapPixels;

    if (!last || !closeToClusterStart) {
      clusters.push({
        anchorIndex: entry.index,
        paragraphIndexes: [entry.index],
        items: [...entry.items],
        percent: entry.progress,
        position: entry.position,
        firstPosition: entry.position,
      });
      continue;
    }

    last.anchorIndex = Math.min(last.anchorIndex, entry.index);
    last.paragraphIndexes.push(entry.index);
    last.items.push(...entry.items);
    const previousCount = last.paragraphIndexes.length - 1;
    last.percent = (last.percent * previousCount + entry.progress) / last.paragraphIndexes.length;
    last.position = (last.position * previousCount + entry.position) / last.paragraphIndexes.length;
  }

  return clusters.map(cluster => ({
    anchorIndex: cluster.anchorIndex,
    paragraphIndexes: cluster.paragraphIndexes.sort((left, right) => left - right),
    items: [...cluster.items].sort((left, right) => right.createdAt - left.createdAt),
    percent: cluster.percent,
  }));
}

export function getSafeMarkerPercent(percent: number, trackExtent: number, markerHalfSize = 18) {
  const progress = Math.min(100, Math.max(0, percent));
  if (!Number.isFinite(trackExtent) || trackExtent <= markerHalfSize * 2) return 50;
  const edgePercent = markerHalfSize / trackExtent * 100;
  return Math.min(100 - edgePercent, Math.max(edgePercent, progress));
}

export function getReadheadScrollCorrection(
  targetTop: number,
  targetBottom: number,
  viewportTop: number,
  viewportBottom: number,
) {
  if (targetTop < viewportTop) return targetTop - viewportTop;
  if (targetBottom > viewportBottom) return targetBottom - viewportBottom;
  return 0;
}

export function shouldUseReactionPortal(isImmersive: boolean, isTabletPortrait: boolean) {
  return isImmersive || isTabletPortrait;
}

export default function ReadingMapReactions({ reactions, currentIndex, getPercent, children, vertical = false, onSelectionChange, showInlineNote = true, renderReactionActions }: {
  reactions: MapReaction[];
  vertical?: boolean;
  currentIndex: number;
  getPercent: (index: number) => number;
  children: ReactNode;
  onSelectionChange?: (selection: { anchorIndex: number; paragraphIndexes: number[] } | null) => void;
  showInlineNote?: boolean;
  renderReactionActions?: (reaction: MapReaction) => ReactNode;
}) {
  const [selected, setSelected] = useState<number | null>(null);
  const [trackExtent, setTrackExtent] = useState(0);
  const wrapper = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const id = useId();
  const groups = useMemo(() => groupMapReactions(reactions, currentIndex), [reactions, currentIndex]);
  const clusters = useMemo(
    () => clusterMapReactionGroups(groups, getPercent, trackExtent || 600, vertical),
    [groups, getPercent, trackExtent, vertical],
  );
  const active = selected === null ? undefined : clusters.find(cluster => cluster.anchorIndex === selected);
  const open = !!active?.items.length;
  const close = (returnFocus = false) => {
    setSelected(null);
    onSelectionChange?.(null);
    if (returnFocus) trigger.current?.focus({ preventScroll: true });
  };

  useEffect(() => {
    const element = track.current;
    if (!element) return;
    const measure = () => {
      const rect = element.getBoundingClientRect();
      const nextExtent = vertical ? rect.height : rect.width;
      if (nextExtent > 0) setTrackExtent(current => Math.abs(current - nextExtent) > 1 ? nextExtent : current);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [vertical]);

  useEffect(() => {
    if (!open) return;
    let revealFrame = 0;
    const revealCardInsideReadhead = () => {
      const note = card.current;
      const readhead = wrapper.current?.closest<HTMLElement>(".reta-reading-map");
      if (!note || !readhead) return;

      let ancestor = note.parentElement;
      while (ancestor && readhead.contains(ancestor)) {
        const overflowY = getComputedStyle(ancestor).overflowY;
        if (
          (overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay") &&
          ancestor.scrollHeight > ancestor.clientHeight + 1
        ) {
          const noteRect = note.getBoundingClientRect();
          const ancestorRect = ancestor.getBoundingClientRect();
          const correction = getReadheadScrollCorrection(
            noteRect.top,
            noteRect.bottom,
            ancestorRect.top,
            ancestorRect.bottom,
          );
          if (correction !== 0) ancestor.scrollTop += correction;
        }
        if (ancestor === readhead) break;
        ancestor = ancestor.parentElement;
      }
    };
    const scheduleReveal = () => {
      if (revealFrame) window.cancelAnimationFrame(revealFrame);
      revealFrame = window.requestAnimationFrame(() => {
        revealFrame = 0;
        revealCardInsideReadhead();
      });
    };
    // Keep focus on the heart so opening a note never scrolls the reading screen.
    const outside = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      const inCard = card.current?.contains(target)
        || document.querySelector<HTMLElement>("[data-reta-external-reaction-card]")?.contains(target);
      const inHeart = target instanceof Element && wrapper.current?.contains(target) && target.closest(".reta-map-heart");
      if (!inCard && !inHeart) {
        setSelected(null);
        onSelectionChange?.(null);
      }
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setSelected(null);
      onSelectionChange?.(null);
      trigger.current?.focus({ preventScroll: true });
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    if (showInlineNote) {
      window.addEventListener("resize", scheduleReveal);
      window.visualViewport?.addEventListener("resize", scheduleReveal);
      window.visualViewport?.addEventListener("scroll", scheduleReveal);
      scheduleReveal();
    }
    return () => {
      if (revealFrame) window.cancelAnimationFrame(revealFrame);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
      if (showInlineNote) {
        window.removeEventListener("resize", scheduleReveal);
        window.visualViewport?.removeEventListener("resize", scheduleReveal);
        window.visualViewport?.removeEventListener("scroll", scheduleReveal);
      }
    };
  }, [open, selected, onSelectionChange, showInlineNote]);

  return <div ref={wrapper} className={`reta-map-interactive${open ? " is-open" : ""}${vertical ? " is-vertical" : ""}`} onKeyDown={event => {
    // カード内のキー操作で本文の読書ショートカットを発火させない。
    event.stopPropagation();
    if (event.key === "Escape") { event.preventDefault(); close(true); }
  }}>
    <div ref={track} className="reta-map-track relative rounded-full">
      {children}
      {clusters.map(cluster => {
        const { anchorIndex, paragraphIndexes, items } = cluster;
        const selectedCluster = selected === anchorIndex;
        const position = vertical ? cluster.percent : 100 - cluster.percent;
        const safePosition = getSafeMarkerPercent(position, trackExtent || 600);
        return <button
        key={anchorIndex}
        type="button"
        className={`reta-map-heart${selectedCluster ? " is-selected" : ""}`}
        style={vertical
          ? { top: `${safePosition}%` }
          : { left: `${safePosition}%` }}
        aria-label={`${paragraphIndexes.length > 1 ? "近接する" : `${anchorIndex + 1}区切り目の`}リアクション ${items.length}件を表示`}
        aria-haspopup="dialog"
        aria-expanded={selectedCluster}
        aria-controls={selectedCluster ? id : undefined}
        onClick={event => {
          trigger.current = event.currentTarget;
          const next = selectedCluster ? null : anchorIndex;
          setSelected(next);
          onSelectionChange?.(next === null ? null : { anchorIndex, paragraphIndexes });
        }}
      ><span aria-hidden="true">♥</span>{items.length > 1 && <span className="reta-map-heart-count" aria-hidden="true">{items.length}</span>}</button>;
      })}
    </div>
    {showInlineNote && open && selected !== null && <section
      ref={card}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.key === "Escape") { event.preventDefault(); close(true); }
      }}
      id={id}
      role="dialog"
      aria-labelledby={`${id}-title`}
      className="reta-map-reaction-card reta-map-inline-note"
      style={vertical ? { top: `calc(${active.percent}% + 40px)` } : undefined}
    >
      <div className="reta-map-reaction-card-header">
        <h3 id={`${id}-title`}>{active.paragraphIndexes.length > 1 ? "近接するリアクション" : `${active.anchorIndex + 1}区切り目`} <span>· {active.items.length}件</span></h3>
        <button ref={closeButton} type="button" onClick={() => close(true)} aria-label="リアクションを閉じる">×</button>
      </div>
      <ul>{active.items.map((reaction, index) => <li
        key={reaction.id || `${reaction.createdAt}-${index}`}
        data-reaction-id={reaction.id}
        data-reaction-sender-id={reaction.participantId}
        data-reaction-paragraph-index={reaction.paragraphIndex}
        className="relative pe-10"
      >
        <div className="reta-map-reaction-author"><span className="reta-map-reaction-emoji">{reaction.emoji}</span><span>{reaction.participantName || "利用者"}</span></div>
        {active.paragraphIndexes.length > 1 && <p className="reta-map-reaction-location">{reaction.paragraphIndex + 1}区切り目</p>}
        {reaction.comment.trim() && <p>{reaction.comment}</p>}
        {renderReactionActions?.(reaction)}
      </li>)}</ul>
    </section>}
  </div>;
}

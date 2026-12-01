import React from 'react';

interface DashboardSkeletonProps {
  tab?: 'tasks' | 'questions' | 'meeting';
}

const TaskCardSkeleton: React.FC<{ hasSubtasks?: boolean }> = ({ hasSubtasks }) => (
  <div className="cdh-glass-card rounded-cdh-lg p-3.5 space-y-2.5 border border-[var(--cdh-border-hairline)]">
    <div className="flex items-center justify-between gap-2">
      <div className="cdh-skeleton h-4 w-20 rounded-full" />
      <div className="cdh-skeleton h-4 w-4 rounded-full" />
    </div>
    <div className="space-y-1.5">
      <div className="cdh-skeleton h-3.5 w-11/12 rounded-md" />
      <div className="cdh-skeleton h-3.5 w-2/3 rounded-md" />
    </div>
    {hasSubtasks && (
      <div className="pt-1 space-y-1.5">
        <div className="cdh-skeleton h-1.5 w-full rounded-full" />
      </div>
    )}
    <div className="flex items-center justify-between pt-1.5 border-t border-[var(--cdh-border-hairline)]">
      <div className="flex items-center gap-1.5">
        <div className="cdh-skeleton h-5 w-5 rounded-full" />
        <div className="cdh-skeleton h-3 w-14 rounded-md" />
      </div>
      <div className="cdh-skeleton h-4 w-12 rounded-full" />
    </div>
  </div>
);

export const DashboardSkeleton: React.FC<DashboardSkeletonProps> = ({ tab = 'tasks' }) => {
  if (tab === 'questions') {
    return (
      <div className="space-y-4" aria-busy="true" aria-label="Chargement des questions">
        <div className="cdh-glass-card rounded-cdh-xl p-3 flex items-center justify-between gap-3">
          <div className="cdh-skeleton h-9 w-56 rounded-cdh-md" />
          <div className="flex items-center gap-2">
            <div className="cdh-skeleton h-8 w-24 rounded-full" />
            <div className="cdh-skeleton h-8 w-28 rounded-full" />
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="cdh-glass-card rounded-cdh-xl p-4 space-y-3 border border-[var(--cdh-border-hairline)]"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="cdh-skeleton h-6 w-6 rounded-full" />
                  <div className="cdh-skeleton h-3.5 w-24 rounded-md" />
                </div>
                <div className="cdh-skeleton h-5 w-20 rounded-full" />
              </div>
              <div className="cdh-skeleton h-4 w-4/5 rounded-md" />
              <div className="cdh-skeleton h-14 w-full rounded-cdh-md" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3.5" aria-busy="true" aria-label="Chargement du tableau de bord">
      {/* Toolbar skeleton */}
      <div className="cdh-glass-card rounded-cdh-xl p-3 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2">
          <div className="cdh-skeleton h-8 w-44 rounded-cdh-md" />
          <div className="cdh-skeleton h-8 w-28 rounded-cdh-md hidden sm:block" />
        </div>
        <div className="flex items-center gap-2">
          <div className="cdh-skeleton h-8 w-24 rounded-cdh-md" />
          <div className="cdh-skeleton h-8 w-24 rounded-cdh-md hidden md:block" />
          <div className="cdh-skeleton h-8 w-28 rounded-full" />
        </div>
      </div>

      {/* Kanban columns skeleton */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        {[
          { count: 3, sub: [true, false, false] },
          { count: 2, sub: [true, true] },
          { count: 1, sub: [false] },
          { count: 2, sub: [false, true] },
        ].map((col, colIdx) => (
          <div
            key={colIdx}
            className="cdh-glass-column rounded-cdh-xl p-3 space-y-2.5 min-h-[260px]"
          >
            <div className="flex items-center justify-between px-1 pb-1">
              <div className="flex items-center gap-2">
                <div className="cdh-skeleton h-3.5 w-3.5 rounded-full" />
                <div className="cdh-skeleton h-4 w-20 rounded-md" />
              </div>
              <div className="cdh-skeleton h-5 w-7 rounded-full" />
            </div>
            {Array.from({ length: col.count }).map((_, cardIdx) => (
              <TaskCardSkeleton key={cardIdx} hasSubtasks={col.sub[cardIdx]} />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
};

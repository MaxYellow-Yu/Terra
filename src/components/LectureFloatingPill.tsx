import { Mic, Pause, Sparkles } from 'lucide-react';
import { formatLectureClock, useLectureListenState } from '@/services/lectureListenService';
import { useWorldStore } from '@/store/useWorldStore';

/**
 * 全局水课代听迷你悬浮胶囊：
 * 当水课代听正在进行（或暂停/导入/总结中）且居民抽屉关闭时，在界面顶部轻盈浮现，
 * 展示实时收音脉动、已代听时长与最新捕获重点数，点击立刻切回「水课代听」工作台。
 */
export function LectureFloatingPill() {
  const lecture = useLectureListenState();
  const drawerOpen = useWorldStore((s) => s.residentDialogueOpen);
  const openResidentDialogue = useWorldStore((s) => s.openResidentDialogue);

  const active =
    lecture.status === 'listening' ||
    lecture.status === 'paused' ||
    lecture.status === 'importing' ||
    lecture.status === 'summarizing';

  if (!active || drawerOpen) {
    return null;
  }

  const latestAlert = lecture.alerts[0] ?? null;

  return (
    <button
      type="button"
      onClick={() => openResidentDialogue({ citizenId: lecture.citizenId || null, action: 'listen' })}
      className="fixed left-1/2 top-3 z-[55] flex max-w-[92vw] -translate-x-1/2 items-center gap-2 rounded-full border border-amber-400/45 bg-[#0B1224]/92 px-3.5 py-1.5 text-xs text-[#F4EFE6] shadow-[0_10px_30px_rgba(0,0,0,0.65)] backdrop-blur-md transition hover:border-amber-300 hover:bg-[#101B36]"
    >
      <span className="relative flex h-2.5 w-2.5 shrink-0 items-center justify-center">
        {lecture.status === 'listening' ? (
          <>
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-400 opacity-75" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-rose-500" />
          </>
        ) : lecture.status === 'paused' ? (
          <Pause className="h-2.5 w-2.5 text-amber-300" />
        ) : (
          <Sparkles className="h-2.5 w-2.5 animate-pulse text-[#38BDF8]" />
        )}
      </span>

      <Mic className="h-3.5 w-3.5 shrink-0 text-amber-300" />

      <span className="max-w-[120px] truncate font-bold text-white sm:max-w-[180px]">
        {lecture.courseTitle || '水课代听'}
      </span>

      <span className="font-mono text-[11px] font-semibold text-amber-200">
        {lecture.status === 'importing'
          ? `导入 ${lecture.importProgress}%`
          : lecture.status === 'summarizing'
            ? '总结中...'
            : formatLectureClock(lecture.elapsedSec)}
      </span>

      {lecture.alerts.length > 0 && (
        <span className="rounded-full bg-rose-500/25 px-1.5 py-0.5 text-[10px] font-bold text-rose-200 ring-1 ring-rose-400/40">
          ⚡ {lecture.alerts.length}
        </span>
      )}

      {latestAlert && (
        <span className="hidden max-w-[160px] truncate text-[10.5px] text-[#CBD5E1] md:inline">
          {latestAlert.title}
        </span>
      )}
    </button>
  );
}

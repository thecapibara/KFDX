import React from "react";
import { ChevronRight } from "lucide-react";

interface MobileSwimlaneProps {
  title: string;
  onMore?: () => void;
  children: React.ReactNode;
}

export const MobileSwimlane: React.FC<MobileSwimlaneProps> = ({
  title,
  onMore,
  children,
}) => {
  return (
    <section className="space-y-2.5">
      <div className="flex items-center justify-between px-4 md:px-7">
        <h2 className="text-base font-extrabold text-white tracking-tight">{title}</h2>
        {onMore && (
          <button
            type="button"
            onClick={onMore}
            className="flex items-center gap-0.5 text-xs font-semibold text-rose-400 active:opacity-70 cursor-pointer"
          >
            <span>Більше</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
      <div className="flex gap-3 overflow-x-auto no-scrollbar px-4 md:px-7 scroll-px-4 md:scroll-px-7 pb-1 snap-x snap-proximity">
        {children}
      </div>
    </section>
  );
};

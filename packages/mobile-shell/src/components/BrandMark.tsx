import React from "react";

export const BrandMark: React.FC<{ brandShort: string; className?: string }> = ({
  brandShort,
  className = "w-7 h-7",
}) => {
  const isUdx = brandShort.toUpperCase().startsWith("U");
  if (isUdx) {
    return (
      <svg viewBox="0 0 32 32" className={`${className} shrink-0 select-none`} aria-hidden="true">
        <path
          d="M5 4h5.6v13.6c0 3.5 2.1 5.8 5.4 5.8s5.4-2.3 5.4-5.8V4H27v13.8C27 24.4 22.7 28.5 16 28.5S5 24.4 5 17.8V4Z"
          fill="#FFFFFF"
        />
        <path
          d="M13.2 10.6c0-.9 1-1.4 1.7-.9l6.3 4c.7.4.7 1.4 0 1.8l-6.3 4c-.7.5-1.7 0-1.7-.9v-8Z"
          fill="var(--accent-500, #f43f5e)"
        />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 32 32" className={`${className} shrink-0 select-none`} aria-hidden="true">
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M6 4h10.8C22.4 4 26 7.3 26 12.1c0 3.5-1.9 6.2-5 7.4L26.5 28H20l-4.7-7.7h-3.6V28H6V4Zm5.7 5.2v6.2h4.7c2.3 0 3.8-1.2 3.8-3.1s-1.5-3.1-3.8-3.1h-4.7Z"
        fill="#FFFFFF"
      />
      <circle cx="15.3" cy="12.3" r="2.2" fill="var(--accent-500, #f43f5e)" />
    </svg>
  );
};

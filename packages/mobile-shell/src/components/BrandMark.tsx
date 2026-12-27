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
        d="M5.8,4 H17.2 C22.6,4 26.2,7.1 26.2,12.1 C26.2,15.8 24.1,18.7 20.8,19.8 L26.4,28.5 H20.1 L14.8,20.4 H11.4 V28.5 H5.8 V4 Z M11.4,8.6 V15.8 C11.4,16.6 12.3,17.1 13.0,16.7 L19.6,13.0 C20.3,12.6 20.3,11.8 19.6,11.4 L13.0,7.7 C12.3,7.3 11.4,7.8 11.4,8.6 Z"
        fill="#FFFFFF"
      />
      <circle cx="14.2" cy="12.2" r="1.85" fill="var(--accent-500, #f43f5e)" />
    </svg>
  );
};

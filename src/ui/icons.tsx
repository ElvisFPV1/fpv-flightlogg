/** Small inline icons (stroke follows currentColor). */
export function WarnIcon({ size = 14 }: { size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <path d="M8 1.75 15 14.25H1L8 1.75Z" strokeLinejoin="round" />
      <path d="M8 6.25v3.5" strokeLinecap="round" />
      <circle cx="8" cy="11.9" r="0.6" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function CloseIcon({ size = 14 }: { size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
      <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
    </svg>
  );
}

export function SoundIcon({ enabled }: { enabled: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 9H7L12 4V20L7 15H3Z"/>
      <path d={enabled ? "M16 8Q20 12 16 16M19 5Q26 12 19 19" : "M16 9L22 15M22 9L16 15"}/>
    </svg>
  );
}

export function ApertureIcon() {
  return (
    <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="12" r="10"/>
      {Array.from({ length: 6 }, (_, index) => (
        <path key={index} d="M9.6 2.3L16 13.4" transform={`rotate(${index * 60} 12 12)`} />
      ))}
    </svg>
  );
}

export function icon(kind: 'medal' | 'flake' | 'mountain' | 'arrow' | 'pause' | 'lift'): string {
  const paths = {
    medal:
      '<path d="m7 2 5 8 5-8M5 2l4 8M19 2l-4 8"/><circle cx="12" cy="15" r="6"/><path d="m12 12 1 2 2 .3-1.5 1.5.3 2.2-1.8-1-1.8 1 .3-2.2L9 14.3l2-.3z"/>',
    flake:
      '<path d="M12 2v20M3.3 7l17.4 10M3.3 17 20.7 7M9 3l3 3 3-3M9 21l3-3 3 3M3 10l4-1-1-4M21 14l-4 1 1 4M6 19l1-4-4-1M18 5l-1 4 4 1"/>',
    mountain: '<path d="m2 20 8-15 5 9 3-5 4 11zM7 11l3 2 3-2"/>',
    arrow: '<path d="M3 12h17m-7-7 7 7-7 7"/>',
    lift: '<path d="M2 4h20M12 4v7m-5 0h10v7H7zM5 21h14M9 18v3m6-3v3"/>',
    pause: '<path d="M8 4v16M16 4v16"/>',
  };
  return `<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[kind]}</svg>`;
}

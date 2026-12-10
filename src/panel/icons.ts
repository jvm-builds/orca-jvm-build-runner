// SVG icons copied from the VS Code extension (resources/icons), so both look the same.
import type { Tool } from '../core/types'

export const ICONS = {
  play: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"> <path fill="#4EC9B0" d="M4 2v12l10-6L4 2z"/> </svg>',
  pause: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"> <rect x="2" y="2" width="4" height="12" rx="1" fill="#00D1D1"/> <rect x="10" y="2" width="4" height="12" rx="1" fill="#00D1D1"/> </svg>',
  stop: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"> <rect x="3" y="3" width="10" height="10" rx="1" fill="none" stroke="#F14C4C" stroke-width="1.5"/> </svg>',
  reload: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"> <path fill="none" stroke="#DCDCAA" stroke-width="2" stroke-linecap="round" d="M13 8A5 5 0 1 1 8 3"/> <path fill="#DCDCAA" d="M8 0l3 3-3 3V0z"/> </svg>',
  /** Lucide-style outline icons drawn in the theme colour (currentColor). */
  terminal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 17l6-6-6-6M12 19h8"/></svg>',
  star: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"/></svg>',
  chevron: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>',
  refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>',
  /** Tab icons, matching the VS Code views: list-tree, star, play-circle. */
  listTree: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12h-8M21 6H8M21 18h-8M3 6v4c0 1.1.9 2 2 2h3M3 10v6c0 1.1.9 2 2 2h3"/></svg>',
  playCircle: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M10 8l6 4-6 4z"/></svg>',
  /** A worktree: lucide's git-branch. */
  branch: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3v12"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="#4EC9B0" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12.5l5 5L20 6.5"/></svg>',
  cross: '<svg viewBox="0 0 24 24" fill="none" stroke="#F14C4C" stroke-width="3" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  /** Lucide's pencil, trash-2 and plus. */
  edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/></svg>',
  trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 12h14M12 5v14"/></svg>',
  close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>'
} as const

export type IconName = keyof typeof ICONS

export const PACKAGE_MANAGER_ICONS: Record<Tool, string> = {
  npm: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"> <rect x="2" y="2" width="20" height="20" rx="2" fill="#CB3837"/> <path d="M5 17V7h7v10h-2.5V9.5H7v7.5H5zm9.5 0V7H19v10h-2.5V9.5H15v7.5h-.5z" fill="white"/> </svg>',
  pnpm: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"> <path d="M12 2L2 7v10l10 5 10-5V7L12 2z" fill="#F9AD00"/> <path d="M12 2L2 7l10 5 10-5-10-5z" fill="#F9AD00"/> <path d="M12 12v10l10-5V7l-10 5z" fill="#C28000"/> <path d="M2 7l10 5v10L2 17V7z" fill="#E09500"/> </svg>',
  yarn: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"> <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2z" fill="#2C8EBB"/> <path d="M12 6c-3.31 0-6 2.69-6 6s2.69 6 6 6 6-2.69 6-6-2.69-6-6-6zm0 10c-2.21 0-4-1.79-4-4s1.79-4 4-4 4 1.79 4 4-1.79 4-4 4z" fill="white"/> <circle cx="12" cy="12" r="2" fill="white"/> </svg>',
  bun: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"> <rect x="2" y="2" width="20" height="20" rx="4" fill="#FBF0DF"/> <path d="M6 8h4v8H6V8zm8 0h4v8h-4V8z" fill="#14151A"/> <path d="M10 10h4v4h-4v-4z" fill="#14151A"/> </svg>',
  /** Gradle's own logo, from its documentation, in the theme's text colour. */
  gradle: '<svg viewBox="0 -11.97 90 90" fill="currentColor"><path d="M85.11,4.18a14.27,14.27,0,0,0-19.83-.34,1.38,1.38,0,0,0,0,2L67,7.6a1.36,1.36,0,0,0,1.78.12A8.18,8.18,0,0,1,79.5,20.06C68.17,31.38,53.05-.36,18.73,16a4.65,4.65,0,0,0-2,6.54l5.89,10.17a4.64,4.64,0,0,0,6.3,1.73l.14-.08-.11.08L31.53,33a60.29,60.29,0,0,0,8.22-6.13,1.44,1.44,0,0,1,1.87-.06h0a1.34,1.34,0,0,1,.06,2A61.61,61.61,0,0,1,33,35.34l-.09,0-2.61,1.46a7.34,7.34,0,0,1-3.61.94,7.45,7.45,0,0,1-6.47-3.71l-5.57-9.61C4,32-2.54,46.56,1,65a1.36,1.36,0,0,0,1.33,1.11H8.61A1.36,1.36,0,0,0,10,64.87a9.29,9.29,0,0,1,18.42,0,1.35,1.35,0,0,0,1.34,1.19H35.9a1.36,1.36,0,0,0,1.34-1.19,9.29,9.29,0,0,1,18.42,0A1.36,1.36,0,0,0,57,66.06H63.1a1.36,1.36,0,0,0,1.36-1.34c.14-8.6,2.46-18.48,9.07-23.43C96.43,24.16,90.41,9.48,85.11,4.18ZM61.76,30.05l-4.37-2.19h0a2.74,2.74,0,1,1,4.37,2.2Z"/></svg>'
}

// The setting "General: Palette": which colours the panel takes. Pure; main.ts puts it on <html>.

export type Palette = 'orca' | 'idea'

/** The palette a setting's value names; anything else is Orca's, the default. */
export const paletteOf = (value: unknown): Palette => (value === 'idea' ? 'idea' : 'orca')

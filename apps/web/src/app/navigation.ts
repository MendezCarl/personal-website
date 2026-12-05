export const PAGES = ['Home', 'Work', 'Experiences', 'Photos', 'Entries'] as const
export type Page = typeof PAGES[number]

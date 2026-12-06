import { createContext } from 'react'

/** Where PageBar renders the current screen's title and actions (the shell's top bar). */
export const TopBarSlot = createContext<HTMLElement | null>(null)

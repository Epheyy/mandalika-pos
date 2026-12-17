interface NavigatorLike {
  platform?: string
  userAgentData?: { platform?: string }
}

/** How the menu-search shortcut reads on this computer: the Mac symbol on a Mac, "Ctrl K" everywhere else. */
export function searchShortcutLabel(nav: NavigatorLike = navigator as NavigatorLike): string {
  const platform = nav.userAgentData?.platform || nav.platform || ''
  return /mac/i.test(platform) ? '⌘ K' : 'Ctrl K'
}

'use client'

import * as React from 'react'

/**
 * Where pop-ups (dialogs, menus, selects, popovers) render. By default the document body; the phone app sets its
 * phone screen here so everything stays inside the device frame.
 */
export const PortalContainerContext = React.createContext<HTMLElement | null>(null)
export const usePortalContainer = () => React.useContext(PortalContainerContext) ?? undefined

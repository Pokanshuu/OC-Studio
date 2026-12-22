'use client'

import { Menu } from '@base-ui/react/menu'

// 子菜单通过 Portal 渲染，不是父菜单的 DOM 后代。沿 aria-labelledby
// 找到打开它的菜单项，避免把返回上级或转向另一棵菜单也当成进入子菜单。
function movingWithinBranch(event: FocusEvent) {
  // 跨过父层边框时焦点会先退回入口所在的菜单，而不是直接落到子项。
  if (event.target instanceof Element && event.target.matches('[aria-haspopup="menu"][aria-expanded="true"]')
    && event.relatedTarget === event.target.closest('[role="menu"]')) return true

  const from = event.target instanceof Element ? event.target.closest('[role="menu"]') : null
  let to = event.relatedTarget instanceof Element ? event.relatedTarget.closest('[role="menu"]') : null
  while (from && to?.hasAttribute('data-nested')) {
    const trigger = to.ownerDocument.getElementById(to.getAttribute('aria-labelledby') ?? '')
    if (!trigger || trigger.getAttribute('aria-controls') !== to.id) return false
    to = trigger.closest('[role="menu"]')
    if (to === from) return true
  }
  return false
}

function keepOpenOnLeave(onOpenChange: Menu.Root.Props['onOpenChange']): NonNullable<Menu.Root.Props['onOpenChange']> {
  return (open, details) => {
    const focusEnteringMenu = details.reason === 'focus-out' && movingWithinBranch(details.event as FocusEvent)
    if (!open && (details.reason === 'trigger-hover' || focusEnteringMenu)) {
      details.cancel()
      return
    }
    onOpenChange?.(open, details)
  }
}

export function MenuRoot({ onOpenChange, ...props }: Menu.Root.Props) {
  return <Menu.Root {...props} onOpenChange={keepOpenOnLeave(onOpenChange)} />
}

export function SubmenuRoot({ onOpenChange, ...props }: Menu.SubmenuRoot.Props) {
  return <Menu.SubmenuRoot {...props} onOpenChange={keepOpenOnLeave(onOpenChange)} />
}

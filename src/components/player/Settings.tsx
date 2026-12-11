import { useEffect, useRef, useState } from "react"
import { CaretLeftIcon, CaretRightIcon, CheckIcon } from "@phosphor-icons/react"
import { cn } from "../../lib/utils"

export type SettingsOption = { key: string; label: string; detail?: string; selected: boolean; disabled?: boolean; onSelect: () => void }
export type SettingsPage = { id: string; label: string; summary: string; options: SettingsOption[] }
export type SettingsToggle = { id: string; label: string; on: boolean; onChange: (on: boolean) => void }

type Props = { pages: SettingsPage[]; toggles: SettingsToggle[]; onClose: () => void }

/** Two-level settings panel: a list of settings with their current value, each opening its choices. */
export function Settings({ pages, toggles, onClose }: Props) {
  const [open, setOpen] = useState<string | null>(null)
  const panel = useRef<HTMLDivElement>(null)
  const page = pages.find((item) => item.id === open)

  useEffect(() => {
    panel.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true })
  }, [open])

  return <div className="vp-settings" ref={panel} role="dialog" aria-label={page ? page.label : "Settings"}
    onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); if (page) setOpen(null); else onClose() } }}>
    {page
      ? <>
        <button type="button" className="vp-settings-back" onClick={() => setOpen(null)}><CaretLeftIcon weight="bold" />{page.label}</button>
        <div className="vp-settings-list" role="menu">
          {page.options.map((option) => <button type="button" key={option.key} role="menuitemradio" aria-checked={option.selected} disabled={option.disabled}
            className={cn("vp-settings-option", option.selected && "on")} onClick={() => { option.onSelect(); setOpen(null) }}>
            <span className="vp-check">{option.selected && <CheckIcon weight="bold" />}</span>
            <span>{option.label}</span>
            {option.detail && <small>{option.detail}</small>}
          </button>)}
        </div>
      </>
      : <div className="vp-settings-list">
        {pages.filter((item) => item.options.length > 1).map((item) => <button type="button" key={item.id} className="vp-settings-row" onClick={() => setOpen(item.id)}>
          <span>{item.label}</span><small>{item.summary}</small><CaretRightIcon weight="bold" />
        </button>)}
        {toggles.map((toggle) => <button type="button" key={toggle.id} className="vp-settings-row" role="switch" aria-checked={toggle.on} onClick={() => toggle.onChange(!toggle.on)}>
          <span>{toggle.label}</span><span className={cn("vp-switch", toggle.on && "on")} aria-hidden="true" />
        </button>)}
      </div>}
  </div>
}

import { Button as ButtonPrimitive } from "@base-ui/react/button"

import { btn, ICON_BUTTON, type ButtonKind } from "@/lib/button-style"
import { cn } from "@/lib/utils"

type Props = Omit<ButtonPrimitive.Props, "className"> & {
  /** 단추 모양 — lib/button-style.ts. `icon` 은 닫기처럼 그림만 있는 단추. */
  kind?: ButtonKind | "icon"
  /** 저장(✓)·취소(✕)처럼 그림만 든 네모 단추 — 색은 kind 를 따른다. */
  square?: boolean
  className?: string
}

function Button({ className, kind = "main", square = false, ...props }: Props) {
  return (
    <ButtonPrimitive
      data-slot="button"
      className={kind === "icon"
        ? cn(ICON_BUTTON, className)
        : btn(kind, cn(square && "size-12 min-h-0 p-0 shrink-0", className))}
      {...props}
    />
  )
}

export { Button }
